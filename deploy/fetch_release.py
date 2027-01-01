"""Stage a verified owner-approved Web release for the local switcher. Never run bundle code."""

import argparse
import base64
import gzip
import hashlib
from http.client import HTTPSConnection
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
from urllib.parse import urlsplit

OWNER = "caprice1026-disc"
OWNER_ID = 108645246
REPO = f"{OWNER}/Wikimf"
REPO_ID = 1403346093
API = f"/repos/{REPO}"
IMAGE = f"ghcr.io/{OWNER}/wikimf-backend"
TAG = re.compile(r"web-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
FILES = {"release.json", "compose.prod.yaml", ".env.production.example", "deploy/init-app.sql",
         "deploy/wikimf.nginx.conf", "dashboard/index.html", "dashboard/privacy.html"}
SITEMAP_FILES = {"dashboard/sitemap.xml", "dashboard/robots.txt"}
ASSET = re.compile(r"dashboard/assets/[A-Za-z0-9_-]+\.(js|css|webp|svg|png|jpg|woff2)")
MIB = 1024 * 1024


class Rejected(Exception):
    """Static, journal-safe explanation of a failed check."""


def require(condition, message):
    if not condition:
        raise Rejected(message)


def version(tag):
    match = TAG.fullmatch(tag)
    require(match and len(tag) <= 128, "Invalid Web version")
    return tuple(map(int, match.groups()))


def read(host, path, headers, limit):
    # HTTPSConnection does not follow redirects or consult proxy environment variables.
    conn = HTTPSConnection(host, timeout=30)
    try:
        conn.request("GET", path, headers={"User-Agent": "Wikimf-release", **headers})
        response = conn.getresponse()
        if response.status == 302:
            return None, response.getheader("Location")
        require(response.status == 200, f"GitHub HTTP {response.status}")
        if host == "api.github.com" and path == "/user":
            scopes = {part.strip() for part in response.getheader("X-OAuth-Scopes", "").split(",")}
            require(scopes in ({"read:packages"}, {"repo", "read:packages"}), "Unexpected GitHub token scopes")
        data = response.read(limit + 1)
        require(len(data) <= limit, "Oversized response")
        return data, None
    finally:
        conn.close()


def credential():
    token = (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "yurufuwa-auth-ghcr").read_text(encoding="ascii")
    require(re.fullmatch(r"[A-Za-z0-9_]{20,255}", token), "Invalid credential")
    return token


def api(path):
    headers = {"Authorization": "Bearer " + credential(), "Accept": "application/vnd.github+json"}
    data, _ = read("api.github.com", path, headers, 4 * MIB)
    require(data is not None, "Unexpected API redirect")
    return json.loads(data)


def download(asset, limit):
    # Public asset downloads are anonymous, including the first request.
    require(asset["state"] == "uploaded" and 0 < asset["size"] <= limit, "Invalid asset metadata")
    data, redirect = read("api.github.com", f"{API}/releases/assets/{int(asset['id'])}",
                          {"Accept": "application/octet-stream"}, limit)
    if data is None:
        dest = urlsplit(redirect)
        require(dest.scheme == "https" and dest.netloc == "release-assets.githubusercontent.com"
                and dest.path.startswith("/") and not dest.path.startswith("//"), "Invalid asset redirect")
        data, _ = read(dest.netloc, dest.path + "?" + dest.query, {}, limit)
    require(data is not None and len(data) == asset["size"]
            and asset["digest"] == "sha256:" + hashlib.sha256(data).hexdigest(), "Invalid asset digest")
    return data


def latest(current):
    account = api("/user")
    repo = api(API)
    require(account["id"] == OWNER_ID and repo["id"] == REPO_ID and repo["owner"]["id"] == OWNER_ID
            and repo["full_name"] == REPO and repo["default_branch"] == "main", "Unexpected GitHub identity or repository")
    best = None
    threshold = version(current) if current else ()
    for page in range(1, 21):
        releases = api(f"{API}/releases?per_page=100&page={page}")
        for release in releases:
            tag = release["tag_name"]
            if not (release["draft"] or release["prerelease"]) and TAG.fullmatch(tag) and version(tag) > threshold:
                best, threshold = release, version(tag)
        if len(releases) < 100:
            return best
    raise Rejected("Too many release pages")


def ref_sha(tag):
    ref = api(f"{API}/git/ref/tags/{tag}")["object"]
    if ref["type"] == "tag":
        require(re.fullmatch("[0-9a-f]{40}", ref["sha"]), "Invalid tag object")
        obj = api(f"{API}/git/tags/{ref['sha']}")
        require(obj["tag"] == tag, "Unexpected annotated tag")
        ref = obj["object"]
    sha = ref["sha"]
    require(ref["type"] == "commit" and re.fullmatch("[0-9a-f]{40}", sha)
            and api(API + "/git/ref/heads/main")["object"]["sha"] == sha, "Tag does not point to main HEAD")
    return sha


def workflow(filename, ref, sha):
    path = f"{API}/actions/workflows/{filename}/runs?event=push&branch={ref}&head_sha={sha}&per_page=1"
    runs = api(path)["workflow_runs"]
    require(len(runs) == 1, "Missing workflow run")
    run = runs[0]
    require(run["path"] == ".github/workflows/" + filename and run["head_sha"] == sha
            and run["head_branch"] == ref and run["event"] == "push"
            and run["repository"]["id"] == run["head_repository"]["id"] == REPO_ID
            and run["status"] == "completed" and run["conclusion"] == "success",
            "Workflow did not succeed on the expected ref")
    return run


def verify(release):
    tag = release["tag_name"]
    require(release["author"]["id"] == 41898282, "Release not created by GitHub Actions")
    sha = ref_sha(tag)
    workflow("ci.yml", "main", sha)
    run = workflow("web-release.yml", tag, sha)
    require(run["actor"]["id"] == run["triggering_actor"]["id"] == OWNER_ID, "Unapproved tag or rerun")
    name = f"wikimf-{tag}.tar.gz"
    assets = {a["name"]: a for a in release["assets"]}
    require(len(release["assets"]) == 2 and set(assets) == {name, name + ".sha256"}, "Wrong asset set")
    digest = assets[name]["digest"]
    require(re.fullmatch(r"sha256:[0-9a-f]{64}", digest), "Missing archive digest")
    checksum = digest[7:]
    expected = f"verified-{int(run['run_attempt'])}-{checksum}"
    artifacts = api(f"{API}/actions/runs/{int(run['id'])}/artifacts?name={expected}")["artifacts"]
    require(len(artifacts) == 1 and artifacts[0]["name"] == expected and not artifacts[0]["expired"],
            "Missing verified archive in the successful release run")
    return sha, assets, name, checksum


def unpack(data, folder, tag, sha):
    # Never use tar paths, modes, links or ownership for filesystem writes.
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
        raw = stream.read(32 * MIB + 1)
    require(len(raw) <= 32 * MIB, "Oversized bundle")
    seen = set()
    prefix = f"wikimf-{tag}/"
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as archive:
        for member in archive:
            name = member.name.removeprefix(prefix)
            require(member.name.startswith(prefix) and name not in seen and len(seen) < 512
                    and (name in FILES or name in SITEMAP_FILES or ASSET.fullmatch(name))
                    and member.type in (tarfile.REGTYPE, tarfile.AREGTYPE)
                    and not member.sparse and member.mode == 0o644 and member.size > 0, "Unexpected archive entry")
            seen.add(name)
            path = folder / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(archive.extractfile(member).read())
            path.chmod(0o644)
    require(FILES <= seen and any(n.endswith(".js") for n in seen), "Incomplete archive")
    # Older releases contain neither file. Never stage just one of the pair.
    require(not seen.intersection(SITEMAP_FILES) or SITEMAP_FILES <= seen, "Incomplete sitemap files")
    meta = json.loads((folder / "release.json").read_bytes())
    image = meta["image"]
    require(meta["tag"] == tag and meta["commit"] == sha
            and re.fullmatch(re.escape(IMAGE) + "@sha256:[0-9a-f]{64}", image), "Wrong release identity")
    require(f"    image: {image}" in (folder / "compose.prod.yaml").read_text().splitlines(),
            "Image not pinned in Compose")
    for directory in (folder, folder / "deploy", folder / "dashboard", folder / "dashboard/assets"):
        directory.chmod(0o755)
    return image


def pull(work, image):
    # Private tmpfs directory. No persistent Docker login, credential helper, or PAT in argv.
    fs = subprocess.check_output(["/usr/bin/findmnt", "-n", "-o", "FSTYPE", "-T", str(work)], timeout=5)
    require(fs.strip() == b"tmpfs", "Staging requires a tmpfs directory")
    auth = base64.b64encode(f"{OWNER}:{credential()}".encode()).decode()
    with tempfile.TemporaryDirectory(dir=work) as directory:
        config = Path(directory) / "config.json"
        config.write_text(json.dumps({"auths": {"ghcr.io": {"auth": auth}}}))
        config.chmod(0o600)
        subprocess.run(["/usr/bin/docker", "--config", directory, "pull", "--platform", "linux/amd64", image],
                       check=True, timeout=600, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, env={"PATH": "/usr/bin:/bin", "HOME": directory})


def fetch(work, current=None, check=False):
    candidate = work / "candidate"
    require(not os.path.lexists(candidate), "Use a fresh working directory")
    release = latest(current)
    if not release:
        print("GitHub access verified. No newer Web release.")
        return
    tag = release["tag_name"]
    sha, assets, name, checksum = verify(release)
    print("Verified Web release:", tag, sha, flush=True)
    if check:
        return
    require(download(assets[name + ".sha256"], 512) == f"{checksum}  {name}\n".encode(), "Checksum mismatch")
    with tempfile.TemporaryDirectory(dir=work) as tmp:
        stage = Path(tmp) / "stage"
        image = unpack(download(assets[name], 12 * MIB), stage, tag, sha)
        pull(work, image)
        require(ref_sha(tag) == sha, "Tag changed during download")
        stage.rename(candidate)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path)
    parser.add_argument("--current")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    try:
        fetch(args.work, args.current, args.check)
    except Rejected as error:
        raise SystemExit(str(error)) from None
    except Exception as error:
        # Do not log exception text from HTTP, headers, signed download URLs or Docker.
        raise SystemExit(f"Release fetch failed ({type(error).__name__})") from None
