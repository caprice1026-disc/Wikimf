"""Root-owned host updater. Only the fetcher needs the shared systemd credential."""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.request import ProxyHandler, build_opener

ROOT = Path("/opt/wikimf")
OPS = ROOT / "ops"
WWW = Path("/var/www/wikimf")
RUN = Path("/run/wikimf")
ENV_FILE = Path("/etc/wikimf/production.env")
TAG = re.compile(r"web-v(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}")
CHILD_ENV = {"HOME": str(RUN), "PATH": "/usr/bin:/bin"}
WAIT = ["--wait", "--wait-timeout", "180", "--no-build"]


def require(test, message):
    if not test:
        raise RuntimeError(message)


def compose(release, *args):
    project = "wikimf-" + release.name.replace(".", "-")
    return ["/usr/bin/docker", "compose", "-p", project, "--env-file", str(ENV_FILE),
            "-f", str(release / "compose.prod.yaml"), *args]


def run(release, *args):
    # Do not pass systemd's credential directory to Compose or log expanded configuration.
    subprocess.run(compose(release, *args), check=True, timeout=600, env=CHILD_ENV,
                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def stage(candidate, old):
    meta = json.loads((candidate / "release.json").read_bytes())
    tag, image = meta["tag"], meta["image"]
    require(TAG.fullmatch(tag) and re.fullmatch(
        "ghcr[.]io/caprice1026-disc/wikimf-backend@sha256:[0-9a-f]{64}", image), "Unexpected candidate")
    # Never let a downloaded Compose document or init script choose host mounts or privileges.
    template = (OPS / "compose.prod.yaml").read_text()
    pinned = template.replace("${WIKIMF_BACKEND_IMAGE:?Specify the tested backend image}", image)
    require(pinned != template and pinned == (candidate / "compose.prod.yaml").read_text(),
            "Compose changes need host review")
    for name in ("init-app.sql", "wikimf.nginx.conf"):
        require((OPS / "deploy" / name).read_text() == (candidate / "deploy" / name).read_text(),
                "Host template changed; review before upgrading")
    subnet = "172.30.64"
    if old and (old / "subnet").read_text() == subnet:
        subnet = "172.30.65"
    dest = ROOT / "releases" / tag
    require(not dest.exists(), "An earlier attempt needs review")
    # Use a new DB volume, even if the previous update was interrupted.
    volumes = subprocess.check_output(["/usr/bin/docker", "volume", "ls", "--format", "{{.Name}}"],
                                      env=CHILD_ENV, timeout=30, text=True)
    require("wikimf-" + tag.replace(".", "-") + "_postgres_data" not in volumes.splitlines(),
            "Candidate DB already exists")
    shutil.copytree(candidate, dest)
    (dest / "subnet").write_text(subnet)
    (dest / "compose.prod.yaml").write_text(pinned.replace("${WIKIMF_NET_PREFIX:-172.30.64}", subnet))
    # Only public files go in the Nginx directory.
    web = WWW / "releases" / tag
    shutil.copytree(dest / "dashboard", web)
    for path in (web, web / "assets"):
        path.chmod(0o755)
    return dest


def transfer(old, new):
    # Old volume remains untouched. Never write a plaintext dump to disk.
    args = ("exec", "-T", "db")
    flags = ("-U", "wikimf", "-d", "wikimf", "--no-owner", "--no-acl")
    with subprocess.Popen(compose(old, *args, "pg_dump", "-Fc", *flags), env=CHILD_ENV,
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as dump:
        try:
            subprocess.run(compose(new, *args, "pg_restore", "--exit-on-error", "--single-transaction", *flags),
                           stdin=dump.stdout, env=CHILD_ENV, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           check=True, timeout=1200)
            require(dump.wait(timeout=30) == 0, "Could not copy previous DB")
        finally:
            dump.stdout.close()
            if dump.poll() is None:
                dump.kill()


def link(path, dest):
    if dest is None:
        if path.is_symlink():
            path.unlink()
        return
    staged = path.with_name(".next")
    staged.symlink_to(dest, target_is_directory=True)
    staged.replace(path)


def health():
    opener = build_opener(ProxyHandler({}))
    for path, key, expected in (("/health", "status", "ok"),
                                ("/api/v1/config", "dashboard_url", "https://wikimf.yurufuwasystem.dev")):
        with opener.open("http://127.0.0.1:18080" + path, timeout=8) as response:
            require(json.load(response)[key] == expected, "Unexpected API response")


def activate(new, old):
    marker = WWW / "maintenance"
    run(new, "config", "--quiet")
    run(new, "run", "--rm", "--no-deps", "-T", "backend", "python", "-c", "import wikimf.main")
    marker.touch(exist_ok=False)
    paused = False
    try:
        run(new, "up", "-d", *WAIT, "db")
        if old:
            paused = True
            run(old, "stop", "backend")
            transfer(old, new)
        for command in (("upgrade", "head"), ("check",)):
            run(new, "run", "--rm", "--no-deps", "-T", "backend", "python", "-m", "alembic",
                "-c", "apps/backend/alembic.ini", *command)
        run(new, "up", "-d", *WAIT)
        health()
        link(WWW / "current", WWW / "releases" / new.name)
        link(ROOT / "current", new)
        marker.unlink()
    except Exception:
        # Do not drop either DB volume. A failed rollback keeps maintenance active.
        run(new, "down")
        if paused:
            run(old, "up", "-d", *WAIT)
            health()
        link(WWW / "current", WWW / "releases" / old.name if old else None)
        link(ROOT / "current", old)
        marker.unlink()
        raise
    if old:
        run(old, "down")
    print("Activated", new.name, flush=True)


def main(check):
    current = ROOT / "current"
    old = current.resolve(strict=True) if current.is_symlink() else None
    require(not current.exists() or (old and old.parent == ROOT / "releases" and TAG.fullmatch(old.name)),
            "Unexpected current release")
    require(not (WWW / "maintenance").exists(), "Review interrupted update before continuing")
    require(not (WWW / "current").exists() if not old else
            (WWW / "current").resolve(strict=True) == WWW / "releases" / old.name, "Dashboard and backend disagree")
    with tempfile.TemporaryDirectory(dir=RUN) as work:
        command = [sys.executable, "-I", "-B", str(OPS / "fetch_release.py"), work]
        if old:
            command += ["--current", old.name]
        if check:
            command.append("--check")
        subprocess.run(command, check=True, timeout=1200)
        candidate = Path(work) / "candidate"
        if not check and candidate.is_dir():
            new = stage(candidate, old)
            print("Starting", new.name, flush=True)
            activate(new, old)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    try:
        main(parser.parse_args().check)
    except Exception as error:
        # Avoid API payloads, access tokens and database information in the journal.
        reason = str(error) if type(error) is RuntimeError else type(error).__name__
        raise SystemExit("Wikimf update stopped: " + reason) from None
