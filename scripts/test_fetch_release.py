"""Offline contract between the Web release workflow and the host fetcher."""

import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fetch = load(ROOT / "deploy/fetch_release.py")
build = load(ROOT / "scripts/release_web.py")
TAG, SHA, DIGEST = "web-v1.10.0", "a" * 40, "sha256:" + "b" * 64
FAKE = "synthetic_token_for_testing"
IMAGE = fetch.IMAGE + "@" + DIGEST


def asset(index, body):
    return {"id": index, "name": None, "state": "uploaded", "size": len(body),
            "digest": "sha256:" + hashlib.sha256(body).hexdigest()}


class TestFetch(unittest.TestCase):
    def mock(self, obj, name, **kwargs):
        context = patch.object(obj, name, **kwargs)
        self.addCleanup(context.stop)
        return context.start()

    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.work = root = Path(work.name)
        self.candidate = root / "candidate"
        (root / "yurufuwa-auth-ghcr").write_text(FAKE)
        env = patch.dict(os.environ, CREDENTIALS_DIRECTORY=str(root))
        env.start()
        self.addCleanup(env.stop)
        # Use the actual bundle builder, with no access to a real build or environment file.
        for name in fetch.FILES - {"release.json"} | fetch.SITEMAP_FILES | {"dashboard/assets/main-X01.js"}:
            path = (root / name.replace("dashboard/", "apps/dashboard/dist/"))
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((ROOT / name).read_bytes() if name == "compose.prod.yaml" else b"test")
        with patch.object(build, "ROOT", root):
            bundle = build.bundle(TAG, SHA, DIGEST, root)
        self.bodies = {1: bundle.read_bytes(), 2: Path(str(bundle) + ".sha256").read_bytes()}
        archive, checksum = [asset(i, data) for i, data in self.bodies.items()]
        archive["name"], checksum["name"] = bundle.name, bundle.name + ".sha256"
        self.release = dict(tag_name=TAG, draft=False, prerelease=False, author={"id": 41898282},
                            assets=[archive, checksum])
        owner = {"id": fetch.OWNER_ID}
        repo = dict(id=fetch.REPO_ID, full_name=fetch.REPO, owner=owner, default_branch="main")
        self.responses = {"/user": owner, "": repo, "/releases": [self.release],
                          "/git/ref/heads/main": {"object": {"type": "commit", "sha": SHA}},
                          "/git/ref/tags/" + TAG: {"object": {"type": "commit", "sha": SHA}}}
        self.runs = {}
        for filename, ref in [("ci.yml", "main"), ("web-release.yml", TAG)]:
            run = dict(id=35, run_attempt=2, path=".github/workflows/" + filename, head_sha=SHA,
                       head_branch=ref, actor=owner, triggering_actor=owner, repository=repo, head_repository=repo,
                       event="push", status="completed", conclusion="success")
            self.runs[ref] = run
            self.responses["/actions/workflows/" + filename + "/runs"] = {"workflow_runs": [run]}
        self.artifact = dict(name="verified-2-" + archive["digest"][7:], expired=False)
        self.responses["/actions/runs/35/artifacts"] = {"artifacts": [self.artifact]}
        self.scopes = "repo, read:packages"
        self.cdn = "release-assets.githubusercontent.com"
        self.mock(fetch, "HTTPSConnection", side_effect=self.connect)
        self.fs = self.mock(fetch.subprocess, "check_output", return_value=b"tmpfs\n")
        self.docker = self.mock(fetch.subprocess, "run", side_effect=self.pull)

    def connect(self, host, timeout):
        connection, response = Mock(), Mock()
        connection.getresponse.return_value = response

        def request(method, path, headers):
            self.assertEqual(method, "GET")
            response.status = 200
            if host == "api.github.com" and "/releases/assets/" in path:
                self.assertNotIn("Authorization", headers)
                response.status = 302
                response.getheader.return_value = f"https://{self.cdn}/{path.split('/')[-1]}?temporary=1"
            elif host == "release-assets.githubusercontent.com":
                self.assertNotIn("Authorization", headers)
                response.read.return_value = self.bodies[int(path[1])]
            else:
                self.assertEqual(host, "api.github.com")
                self.assertEqual(headers["Authorization"], "Bearer " + FAKE)
                route = path.removeprefix(fetch.API).split("?")[0]
                response.read.return_value = json.dumps(self.responses[route]).encode()
                response.getheader.return_value = self.scopes
        connection.request.side_effect = request
        return connection

    def pull(self, cmd, **kwargs):
        self.assertEqual(cmd[:2], ["/usr/bin/docker", "--config"])
        self.assertEqual(cmd[3:], ["pull", "--platform", "linux/amd64", IMAGE])
        self.assertNotIn(FAKE, repr((cmd, kwargs)))
        self.assertEqual(list(json.loads((Path(cmd[2]) / "config.json").read_text())["auths"]), ["ghcr.io"])

    def rejected(self):
        with self.assertRaises(fetch.Rejected):
            fetch.fetch(self.work)
        self.assertFalse(self.candidate.exists())

    def test_annotated_tag_and_version_order(self):
        self.responses["/git/tags/" + "e" * 40] = self.responses["/git/ref/tags/" + TAG] | {"tag": TAG}
        self.responses["/git/ref/tags/" + TAG] = {"object": {"type": "tag", "sha": "e" * 40}}
        self.responses["/releases"].append(self.release | {"tag_name": "web-v1.9.20"})
        fetch.fetch(self.work, "web-v1.9.0")
        self.assertTrue((self.candidate / "dashboard/privacy.html").is_file())
        self.assertTrue((self.candidate / "dashboard/sitemap.xml").is_file())
        self.assertTrue((self.candidate / "dashboard/robots.txt").is_file())
        self.assertIn(IMAGE, (self.candidate / "compose.prod.yaml").read_text())
        self.docker.assert_called_once()
        self.assertFalse(Path(self.docker.call_args.args[0][2]).exists())

    def test_check_only_and_nothing_eligible(self):
        fetch.fetch(self.work, check=True)
        fetch.fetch(self.work, TAG)
        fetch.fetch(self.work, "web-v1.11.0")
        self.responses["/releases"] = [self.release | {"draft": True}, self.release | {"prerelease": True}]
        self.responses["/releases"].extend({"tag_name": tag, "draft": False, "prerelease": False}
                                          for tag in ["v1.1.1-lan.1", "web-v01.2.3", "chrome-v9.0.0"])
        fetch.fetch(self.work)
        self.responses["/releases"] = []
        fetch.fetch(self.work, check=True)
        self.assertFalse(self.candidate.exists())
        self.docker.assert_not_called()

    def test_wrong_approval_or_ci(self):
        for obj, changes in [(self.runs[TAG], {"triggering_actor": {"id": 1}}),
                             (self.runs[TAG], {"head_sha": "d" * 40}), (self.runs[TAG], {"event": "pull_request"}),
                             (self.runs[TAG], {"run_attempt": 3}), (self.runs["main"], {"conclusion": "failure"}),
                             (self.responses["/git/ref/heads/main"]["object"], {"sha": "e" * 40}),
                             (self.responses["/user"], {"id": 0}), (self.artifact, {"expired": True})]:
            with self.subTest(changes=changes), patch.dict(obj, changes):
                self.rejected()
        self.scopes = "repo, write:packages"
        self.rejected()
        self.docker.assert_not_called()

    def test_corruption_and_redirects(self):
        with patch.object(self, "cdn", "release-assets.githubusercontent.com.invalid"):
            self.rejected()
        with patch.dict(self.bodies, {1: b"corrupt"}):
            self.rejected()
        with patch.dict(self.bodies, {2: b"mismatched checksum"}):
            self.rejected()
        self.fs.return_value = b"ext4"
        self.rejected()
        self.docker.assert_not_called()

    def test_legacy_archive_or_complete_sitemap_pair(self):
        for omit in ({"robots.txt"}, {"sitemap.xml"}, {"robots.txt", "sitemap.xml"}):
            buffer = io.BytesIO()
            with tarfile.open(fileobj=io.BytesIO(self.bodies[1]), mode="r:gz") as src, \
                    tarfile.open(fileobj=buffer, mode="w:gz") as dest:
                for entry in src:
                    if Path(entry.name).name not in omit:
                        dest.addfile(entry, src.extractfile(entry))
            with self.subTest(omit=omit), tempfile.TemporaryDirectory(dir=self.work) as stage:
                if len(omit) == 2:
                    self.assertEqual(fetch.unpack(buffer.getvalue(), Path(stage), TAG, SHA), IMAGE)
                else:
                    with self.assertRaisesRegex(fetch.Rejected, "Incomplete sitemap files"):
                        fetch.unpack(buffer.getvalue(), Path(stage), TAG, SHA)

    def test_archive_rejects_traversal_links_extras_and_duplicates(self):
        for name, kind in [("../escape", tarfile.REGTYPE), ("dashboard/index.html", tarfile.SYMTYPE),
                           ("dashboard/extra.xml", tarfile.REGTYPE), ("dashboard/extra.txt", tarfile.REGTYPE),
                           ("dashboard/assets/extra.sh", tarfile.REGTYPE), ("release.json", tarfile.REGTYPE)]:
            with self.subTest(name=name):
                buffer = io.BytesIO()
                with tarfile.open(fileobj=buffer, mode="w:gz") as output:
                    entry = tarfile.TarInfo(f"wikimf-{TAG}/{name}")
                    entry.type, entry.size = kind, 1
                    output.addfile(entry, io.BytesIO(b"a"))
                    if name == "release.json":
                        output.addfile(entry, io.BytesIO(b"a"))
                with self.assertRaisesRegex(fetch.Rejected, "Unexpected archive entry"):
                    fetch.unpack(buffer.getvalue(), self.work / "stage", TAG, SHA)
        self.assertFalse((self.work / "escape").exists())

    def test_pulled_image_must_match_release(self):
        with patch.object(fetch, "IMAGE", "ghcr.io/elsewhere/other"):
            self.rejected()
        self.docker.assert_not_called()

    def test_tag_changes_are_not_staged(self):
        def moved(*args, **kwargs):
            self.responses["/git/ref/tags/" + TAG]["object"]["sha"] = "0" * 40
        self.docker.side_effect = moved
        self.rejected()
        self.docker.assert_called_once()
        self.assertFalse(Path(self.docker.call_args.args[0][2]).exists())


if __name__ == "__main__":
    unittest.main()
