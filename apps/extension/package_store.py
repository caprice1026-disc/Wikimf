"""Build or independently check the exact Chrome Web Store upload ZIP."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
ORIGIN = "https://wikimf.yurufuwasystem.dev"
WIKIS = ["https://ja.wikipedia.org", "https://en.wikipedia.org"]
FILES = {"config.js", "manifest.json", "worker.js", "outbox.js", "sync-state.js", "popup.html",
         "popup.css", "popup.js", "content.js", "wiki-tracker.js", "tracker-module.js"}
CONFIG = (f'export const API_ORIGIN="{ORIGIN}";\nexport const DASHBOARD_ORIGIN="{ORIGIN}";\n'
          f"export const CLIENT_VERSION='{VERSION}';\n")


def check(path):
    with ZipFile(path) as archive:
        if sorted(archive.namelist()) != sorted(FILES):
            raise ValueError("Unexpected, duplicate or missing ZIP entries")
        for name in FILES:
            text = archive.read(name).decode("utf-8")
            if re.search(r"localhost|\bLAN\b|WIKIMF_LAN|http://|\[::1\]|\b(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+", text, re.I):
                raise ValueError(f"Local or LAN configuration in {name}")
            for url in re.findall(r'https://[^\s"\'/<]+', text):
                if url not in [ORIGIN, *WIKIS]:
                    raise ValueError(f"Unexpected origin in {name}")
        if archive.read("config.js").decode() != CONFIG:
            raise ValueError("Unexpected API, dashboard or client version")
        manifest = json.loads(archive.read("manifest.json"))
        expected = {
            "manifest_version": 3, "version": VERSION, "name": "wikimf", "minimum_chrome_version": "114",
            "incognito": "not_allowed", "permissions": ["storage", "alarms"],
            "host_permissions": [host + "/*" for host in [*WIKIS, ORIGIN]],
            "background": {"service_worker": "worker.js", "type": "module"},
            "action": {"default_popup": "popup.html", "default_title": "wikimf"},
            "content_scripts": [{
                "matches": [host + path for host in WIKIS for path in ["/wiki/*", "/w/index.php*"]],
                "js": ["wiki-tracker.js", "content.js"], "all_frames": False, "run_at": "document_idle",
            }],
            "content_security_policy": {"extension_pages": "script-src 'self'; object-src 'none'"},
        }
        if not manifest.pop("description", None) or manifest != expected:
            raise ValueError("Unexpected manifest or permissions")


def build(output=ROOT / "dist-store"):
    env = os.environ.copy()
    if env.get("WIKIMF_LAN_TEST_MODE", "") not in ("", "0") or env.get("WIKIMF_EXTENSION_OUTPUT"):
        raise ValueError("Unset LAN mode and custom extension output for the store build")
    for key in ("WIKIMF_API_ORIGIN", "WIKIMF_DASHBOARD_ORIGIN"):
        if env.get(key, ORIGIN) != ORIGIN:
            raise ValueError(f"Unexpected {key} for store build")
        env[key] = ORIGIN
    target = output / f"wikimf-chrome-{VERSION}.zip"
    target.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as tmp:
        root = Path(tmp)
        env["WIKIMF_EXTENSION_OUTPUT"] = (root / "extension").as_uri() + "/"
        subprocess.run(["node", "build.js"], cwd=ROOT, env=env, check=True)
        candidate = root / target.name
        with ZipFile(candidate, "w", ZIP_DEFLATED) as archive:
            for item in sorted((root / "extension").iterdir()):
                archive.write(item, item.name)
        check(candidate)
        candidate.replace(target)
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", type=Path, help="Validate an existing ZIP without building")
    args = parser.parse_args()
    if args.check:
        check(args.check)
    print("Verified Chrome Web Store ZIP", args.check or build())
