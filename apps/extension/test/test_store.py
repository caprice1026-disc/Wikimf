import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import package_store as store


class StoreBoundary(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        with patch.dict(os.environ):
            for key in ("WIKIMF_LAN_TEST_MODE", "WIKIMF_EXTENSION_OUTPUT", "WIKIMF_API_ORIGIN", "WIKIMF_DASHBOARD_ORIGIN"):
                os.environ.pop(key, None)
            with ZipFile(store.build(cls.root)) as archive:
                cls.files = {name: archive.read(name) for name in archive.namelist()}

    def test_store_origins_and_permissions(self):
        self.assertEqual(self.files["config.js"].decode().count('"https://wikimf.yurufuwasystem.dev"'), 2)
        manifest = json.loads(self.files["manifest.json"])
        self.assertEqual(manifest["permissions"], ["storage", "alarms"])
        self.assertEqual(manifest["host_permissions"][-1], "https://wikimf.yurufuwasystem.dev/*")
        self.assertEqual(manifest["incognito"], "not_allowed")

    def test_conflicting_environment_fails_before_packaging(self):
        for key, value in [
            ("WIKIMF_API_ORIGIN", "https://localhost:8000"),
            ("WIKIMF_DASHBOARD_ORIGIN", "http://192.168.1.20"),
            ("WIKIMF_DASHBOARD_ORIGIN", "https://other.example"),
            ("WIKIMF_LAN_TEST_MODE", "1"), ("WIKIMF_EXTENSION_OUTPUT", "./dist/"),
        ]:
            with self.subTest(key=key, value=value), patch.dict(os.environ, {key: value}):
                with self.assertRaises(ValueError):
                    store.build(self.root)

    def test_archive_rejects_contamination_and_permission_growth(self):
        manifest = json.loads(self.files["manifest.json"])
        for name, value in [
            ("config.js", self.files["config.js"].replace(store.ORIGIN.encode(), b"https://127.0.0.1")),
            ("worker.js", self.files["worker.js"] + b"\nconst server='https://192.168.1.2';"),
            ("manifest.json", json.dumps({**manifest, "permissions": ["storage", "alarms", "tabs"]})),
            ("manifest.json", json.dumps({**manifest, "optional_host_permissions": ["<all_urls>"]})),
            ("manifest.json", json.dumps({**manifest, "host_permissions": ["<all_urls>"]})),
            (".env", b"unwanted"),
        ]:
            with self.subTest(name=name):
                bad = self.root / "bad.zip"
                with ZipFile(bad, "w") as archive:
                    for file, data in {**self.files, name: value}.items():
                        archive.writestr(file, data)
                with self.assertRaises(ValueError):
                    store.check(bad)
