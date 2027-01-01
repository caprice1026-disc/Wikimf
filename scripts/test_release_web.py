"""Offline checks for Web release gating and the public deployment archive."""
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import release_web as release

TAG = "web-v0.1.0"
SHA = "c" * 40
DIGEST = "sha256:" + "1" * 64
REPO = dict(full_name="caprice1026-disc/Wikimf", id=1403346093, default_branch="main")
EVENT = dict(ref="refs/tags/" + TAG, created=True, deleted=False, forced=False, repository=REPO,
             sender=dict(id=108645246))
RUN = dict(head_sha=SHA, head_branch="main", event="push", status="completed", conclusion="success")


class Gate(unittest.TestCase):
    def verify(self, event=EVENT, main=SHA, target=SHA, responses=([RUN],)):
        data = [json.dumps(dict(workflow_runs=runs)) for runs in responses]
        with patch.object(release, "output", side_effect=[main, target, *data]) as output, \
                patch.object(release.time, "sleep"):
            release.verify(event, TAG, SHA)
            self.assertEqual(output.call_args_list[1].args, ("git", "rev-parse", EVENT["ref"] + "^{commit}"))
            self.assertIn("ci.yml/runs?event=push&branch=main&head_sha=" + SHA, output.call_args.args[-1])

    def test_main_ci_passes_or_completes_later(self):
        self.verify()
        self.verify(responses=[[], [dict(RUN, status="in_progress", conclusion=None)], [RUN]])

    def test_wrong_versions(self):
        for name in ("v0.1.5-lan.1", "auth-v1.2.3", "web-v01.2.3", "web-v0.1.1-rc", "web-v1.0",
                     TAG + "\n", TAG + "5" * 128, "web-v３.1.0"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                release.check_version(name, SHA)

    def test_only_new_owner_tags(self):
        for update in [dict(created=False), dict(forced=True), dict(deleted=True), dict(ref="refs/heads/main"),
                       dict(sender={"id": 100}), dict(repository=dict(REPO, id=200)),
                       dict(repository=dict(REPO, default_branch="dev"))]:
            with self.subTest(update=update), self.assertRaises(ValueError):
                self.verify(event=dict(EVENT, **update))

    def test_target_must_match_main(self):
        for change in (dict(main="b" * 40), dict(target="d" * 40)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.verify(**change)

    def test_wrong_or_failed_ci(self):
        for change in (dict(conclusion="failure"), dict(conclusion="cancelled"), dict(event="pull_request"),
                       dict(head_branch="dev"), dict(head_sha="e" * 40)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.verify(responses=[[dict(RUN, **change), RUN]])

    def test_missing_ci_timeout(self):
        with self.assertRaises(TimeoutError):
            self.verify(responses=[[]] * 90)


class Bundle(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.dist = self.root / "apps/dashboard/dist"
        (self.root / "deploy").mkdir()
        (self.dist / "assets").mkdir(parents=True)
        for name in (".env.production.example", "deploy/init-app.sql", "deploy/wikimf.nginx.conf", "compose.prod.yaml"):
            shutil.copyfile(release.ROOT / name, self.root / name)
        (self.root / ".env").write_bytes(b"private")
        for name in ("index.html", "privacy.html", "sitemap.xml", "robots.txt", "assets/index-123.js"):
            (self.dist / name).write_bytes(b"static")
        source = patch.object(release, "ROOT", self.root)
        source.start()
        self.addCleanup(source.stop)

    def test_archive_and_digest(self):
        path = release.bundle(TAG, SHA, DIGEST, self.root)
        self.assertEqual(path.name, "wikimf-web-v0.1.0.tar.gz")
        checksum = hashlib.sha256(path.read_bytes()).hexdigest()
        self.assertEqual(Path(str(path) + ".sha256").read_bytes(), f"{checksum}  {path.name}\n".encode())
        prefix = "wikimf-" + TAG + "/"
        names = {"compose.prod.yaml", ".env.production.example", "release.json", "deploy/init-app.sql",
                 "deploy/wikimf.nginx.conf", "dashboard/index.html", "dashboard/privacy.html",
                 "dashboard/sitemap.xml", "dashboard/robots.txt", "dashboard/assets/index-123.js"}
        with tarfile.open(path) as tar:
            self.assertCountEqual(tar.getnames(), [prefix + name for name in names])
            self.assertTrue(all(member.isfile() and member.mode == 0o644 for member in tar))
            metadata = json.load(tar.extractfile(prefix + "release.json"))
            self.assertEqual(metadata, dict(tag=TAG, commit=SHA, image=release.IMAGE + "@" + DIGEST))
            compose = tar.extractfile(prefix + "compose.prod.yaml").read().decode()
            self.assertIn("image: " + metadata["image"], compose)
            self.assertNotIn("WIKIMF_BACKEND_IMAGE", compose)
        with self.assertRaises(FileExistsError):
            release.bundle(TAG, SHA, DIGEST, self.root)

    def test_bad_metadata_and_unexpected_files(self):
        for sha, digest in (("main", DIGEST), (SHA, "latest"), (SHA, "sha256:123")):
            with self.subTest(digest=digest), self.assertRaises(ValueError):
                release.bundle(TAG, sha, digest, self.root)
        for name in ("assets/.env", "extra.xml", "extra.txt"):
            path = self.dist / name
            path.write_bytes(b"not public")
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "Unexpected Dashboard output"):
                release.bundle(TAG, SHA, DIGEST, self.root)
            path.unlink()

    def test_missing_public_file(self):
        for name in ("privacy.html", "sitemap.xml", "robots.txt"):
            path = self.dist / name
            path.unlink()
            with self.subTest(name=name), self.assertRaises(ValueError):
                release.bundle(TAG, SHA, DIGEST, self.root)
            path.write_bytes(b"static")


if __name__ == "__main__":
    unittest.main(verbosity=2)
