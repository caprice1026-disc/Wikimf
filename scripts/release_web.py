"""Check the release tag against main, then bundle the exact tested Web build."""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import time

ROOT = Path(__file__).resolve().parents[1]
REPO = "caprice1026-disc/Wikimf"
IMAGE = "ghcr.io/caprice1026-disc/wikimf-backend"
VERSION = r"(?:0|[1-9][0-9]*)"
DASHBOARD_FILES = {"index.html", "privacy.html", "sitemap.xml", "robots.txt"}
ASSET = re.compile(r"[A-Za-z0-9_-]+\.(?:js|css|webp|svg|png|jpg|woff2)")


def check_version(tag, sha):
    if len(tag) > 128 or not re.fullmatch(rf"web-v{VERSION}\.{VERSION}\.{VERSION}", tag):
        raise ValueError("Expected web-vMAJOR.MINOR.PATCH without leading zeroes")
    if not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError("Invalid commit SHA")


def output(*command):
    return subprocess.check_output(command, cwd=ROOT, text=True, timeout=60).strip()


def verify(event, tag, sha):
    check_version(tag, sha)
    ref = "refs/tags/" + tag
    if (event["ref"] != ref or event["created"] is not True
            or event["deleted"] is not False or event["forced"] is not False):
        raise ValueError("Only a new Web tag is eligible")
    repo = event["repository"]
    if (repo["full_name"] != REPO or repo["id"] != 1403346093 or repo["default_branch"] != "main"
            or event["sender"]["id"] != 108645246):
        raise ValueError("Unexpected repository, branch or tag creator")
    # Checkout explicitly targets main, not the tag.
    if output("git", "rev-parse", "HEAD") != sha or output("git", "rev-parse", ref + "^{commit}") != sha:
        raise ValueError("Tag, event and main must have the same commit")
    # A tag pushed alongside main can arrive before the CI run exists.
    url = f"repos/{REPO}/actions/workflows/ci.yml/runs?event=push&branch=main&head_sha={sha}&per_page=1"
    for attempt in range(90):
        if attempt:
            time.sleep(30)
        runs = json.loads(output("gh", "api", url))["workflow_runs"]
        if not runs:
            continue
        run = runs[0]
        if run["event"] != "push" or run["head_branch"] != "main" or run["head_sha"] != sha:
            raise ValueError("Main CI belongs to another commit or event")
        if run["status"] == "completed":
            if run["conclusion"] != "success":
                raise ValueError("Main CI did not succeed")
            print(f"Verified {tag} at main {sha}")
            return
    raise TimeoutError("No completed main CI for this commit")


def bundle(tag, sha, digest, directory):
    check_version(tag, sha)
    if not re.fullmatch("sha256:[0-9a-f]{64}", digest):
        raise ValueError("Invalid GHCR digest")
    image = f"{IMAGE}@{digest}"
    template = (ROOT / "compose.prod.yaml").read_text(encoding="utf-8")
    marker = "${WIKIMF_BACKEND_IMAGE:?Specify the tested backend image}"
    if template.count(marker) != 1:
        raise ValueError("Cannot pin the backend image")
    data = {"compose.prod.yaml": template.replace(marker, image).encode(),
            "release.json": (json.dumps(dict(tag=tag, commit=sha, image=image), indent=2) + "\n").encode()}
    # The archive is public. Include only the templates and Vite outputs.
    for name in (".env.production.example", "deploy/init-app.sql", "deploy/wikimf.nginx.conf"):
        data[name] = (ROOT / name).read_bytes()
    dist = ROOT / "apps/dashboard/dist"
    for path in sorted(dist.rglob("*")):
        name = path.relative_to(dist).as_posix()
        if path.is_symlink():
            raise ValueError("Dashboard contains a symlink")
        if name == "assets" and path.is_dir():
            continue
        if name not in DASHBOARD_FILES and not (path.parent == dist / "assets" and ASSET.fullmatch(path.name)):
            raise ValueError("Unexpected Dashboard output")
        data["dashboard/" + name] = path.read_bytes()
    if any(not data.get("dashboard/" + name) for name in DASHBOARD_FILES) or not any(n.endswith(".js") for n in data):
        raise ValueError("Build the production Dashboard before packaging")
    prefix = "wikimf-" + tag
    archive = directory / (prefix + ".tar.gz")
    with archive.open("xb") as raw, gzip.GzipFile(fileobj=raw, filename="", mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as tar:
            for name, content in data.items():
                entry = tarfile.TarInfo(prefix + "/" + name)
                entry.size = len(content)
                entry.mode = 0o644
                tar.addfile(entry, io.BytesIO(content))
    checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
    with Path(str(archive) + ".sha256").open("x", encoding="ascii", newline="\n") as stream:
        stream.write(f"{checksum}  {archive.name}\n")
    return archive


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["verify", "bundle"])
    args = parser.parse_args()
    version, commit = os.environ["GITHUB_REF_NAME"], os.environ["GITHUB_SHA"]
    if args.command == "verify":
        verify(json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8")), version, commit)
    else:
        if output("git", "rev-parse", "HEAD") != commit:
            raise SystemExit("Checkout does not match the approved version")
        print(bundle(version, commit, os.environ["IMAGE_DIGEST"], Path(os.environ["RUNNER_TEMP"])))
