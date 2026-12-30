"""Offline switch and rollback checks using real symlinks in a disposable directory."""

import importlib.util
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("update", ROOT / "deploy/update.py")
update = importlib.util.module_from_spec(spec)
spec.loader.exec_module(update)

OLD, NEW = "web-v1.0.0", "web-v1.1.0"
IMAGE = "ghcr.io/caprice1026-disc/wikimf-backend@sha256:" + "e" * 64


class WebUpdate(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        base = Path(work.name)
        self.root, self.www, self.bundle = base / "app", base / "www", base / "bundle"
        self.marker = self.www / "maintenance"
        self.old, self.new = (self.root / "releases" / tag for tag in (OLD, NEW))
        self.process = MagicMock()
        self.process.run.side_effect = self.command
        self.process.check_output.return_value = "wikimf-web-v1-0-0_postgres_data\n"
        self.dump = self.process.Popen.return_value.__enter__.return_value
        self.dump.wait.return_value = self.dump.poll.return_value = 0
        self.events, self.failures = [], set()
        overrides = patch.multiple(
            update, ROOT=self.root, OPS=self.root / "ops", WWW=self.www, RUN=base / "run",
            ENV_FILE=base / "production.env", CHILD_ENV={"HOME": str(base / "run"), "PATH": "/bin"},
            subprocess=self.process, health=MagicMock(side_effect=self.health),
        )
        overrides.start()
        self.addCleanup(overrides.stop)
        for path in (self.www, update.RUN, update.OPS / "deploy", self.bundle / "deploy",
                     self.bundle / "dashboard/assets"):
            path.mkdir(parents=True)
        for name in ("deploy/init-app.sql", "deploy/wikimf.nginx.conf"):
            shutil.copyfile(ROOT / name, update.OPS / name)
            shutil.copyfile(ROOT / name, self.bundle / name)
        template = (ROOT / "compose.prod.yaml").read_text()
        (update.OPS / "compose.prod.yaml").write_text(template)
        pinned = template.replace("${WIKIMF_BACKEND_IMAGE:?Specify the tested backend image}", IMAGE)
        (self.bundle / "compose.prod.yaml").write_text(pinned)
        (self.bundle / "release.json").write_text(json.dumps(dict(tag=NEW, image=IMAGE)))
        (self.bundle / "dashboard/index.html").write_text("new dashboard")

    def install_old(self):
        for base in (self.root, self.www):
            folder = base / "releases" / OLD
            folder.mkdir(parents=True)
            (base / "current").symlink_to(folder, target_is_directory=True)
        (self.old / "subnet").write_text("172.30.64")

    def assert_live(self, tag, maintenance=False):
        self.assertEqual(self.marker.exists(), maintenance)
        for base in (self.root, self.www):
            current = base / "current"
            self.assertTrue(current.is_symlink())
            self.assertEqual(current.resolve(strict=True), base / "releases" / tag)

    def record(self, event):
        self.events.append(event)
        if event in self.failures:
            raise RuntimeError(event)

    def health(self):
        self.assertTrue(self.marker.exists())
        self.record("health")

    def command(self, argv, **options):
        self.assertTrue(options["check"])
        if argv[0] == sys.executable:
            self.assertEqual(argv[1:4], ["-I", "-B", str(update.OPS / "fetch_release.py")])
            self.assertEqual(Path(argv[4]).parent, update.RUN)
            if self.bundle:
                shutil.copytree(self.bundle, Path(argv[4]) / "candidate")
            return
        self.assertEqual(options["env"], update.CHILD_ENV)
        release = Path(argv[argv.index("-f") + 1]).parent
        self.assertIn(release, (self.old, self.new))
        args = argv[argv.index("-f") + 2:]
        action = args[0]
        if "pg_restore" in args:
            self.assertIs(options["stdin"], self.dump.stdout)
            self.assertIn("--single-transaction", args)
            self.assertIn("--exit-on-error", args)
            action = "restore"
        elif action == "run":
            action = "migrate" if "upgrade" in args else "check" if "check" in args else "preflight"
        elif action == "up" and args[-1] == "db":
            action = "db"
        elif action == "down":
            self.assertEqual(args, ["down"], "Rollback needs the original volumes")
            if release == self.old:
                self.assert_live(NEW)
        if action not in ("config", "preflight", "down"):
            self.assertTrue(self.marker.exists())
        self.record(("new:" if release == self.new else "old:") + action)

    def test_first_install(self):
        update.main(False)
        self.assert_live(NEW)
        self.process.Popen.assert_not_called()
        self.assertEqual(self.events, ["new:config", "new:preflight", "new:db", "new:migrate",
                                       "new:check", "new:up", "health"])
        web = self.www / "current"
        self.assertEqual((web / "index.html").read_text(), "new dashboard")
        self.assertEqual({p.name for p in web.iterdir()}, {"index.html", "assets"})
        self.assertEqual((self.new / "subnet").read_text(), "172.30.64")

    def test_upgrade_preserves_previous_database(self):
        self.install_old()
        update.main(False)
        self.assert_live(NEW)
        self.assertEqual(self.process.run.call_args_list[0].args[0][5:], ["--current", OLD])
        self.assertEqual(self.events, ["new:config", "new:preflight", "new:db", "old:stop", "new:restore",
                                       "new:migrate", "new:check", "new:up", "health", "old:down"])
        dump = self.process.Popen.call_args.args[0]
        self.assertIn(str(self.old / "compose.prod.yaml"), dump)
        self.assertIn("pg_dump", dump)
        self.dump.stdout.close.assert_called_once()
        config = (self.new / "compose.prod.yaml").read_text()
        self.assertIn(IMAGE, config)
        self.assertIn("172.30.65.0/28", config)
        self.assertEqual((self.old / "subnet").read_text(), "172.30.64")

    def test_failed_dump_is_not_treated_as_a_successful_copy(self):
        self.install_old()
        self.dump.wait.return_value = 1
        with self.assertRaisesRegex(RuntimeError, "copy previous DB"):
            update.main(False)
        self.assertNotIn("new:migrate", self.events)
        self.assertEqual(self.events[-3:], ["new:down", "old:up", "health"])
        self.assert_live(OLD)

    def test_failed_restore_stops_producer_and_restores_old_service(self):
        self.install_old()
        self.dump.poll.return_value = None
        self.failures.add("new:restore")
        with self.assertRaisesRegex(RuntimeError, "new:restore"):
            update.main(False)
        self.dump.stdout.close.assert_called_once()
        self.dump.kill.assert_called_once()
        self.assertNotIn("new:migrate", self.events)
        self.assert_live(OLD)

    def test_failed_migration_does_not_start_new_backend(self):
        self.install_old()
        self.failures.add("new:migrate")
        with self.assertRaisesRegex(RuntimeError, "new:migrate"):
            update.main(False)
        self.assertNotIn("new:up", self.events)
        self.assertEqual(self.events[-3:], ["new:down", "old:up", "health"])
        self.assert_live(OLD)

    def test_failed_health_rechecks_old_service_before_resuming(self):
        self.install_old()

        def probe():
            self.assert_live(OLD, maintenance=True)
            if update.health.call_count == 1:
                raise RuntimeError("unhealthy")

        update.health.side_effect = probe
        with self.assertRaisesRegex(RuntimeError, "unhealthy"):
            update.main(False)
        self.assertEqual(update.health.call_count, 2)
        self.assertEqual(self.events[-2:], ["new:down", "old:up"])
        self.assert_live(OLD)

    def test_failed_rollback_leaves_maintenance_and_blocks_next_attempt(self):
        self.install_old()
        self.failures.add("health")
        with self.assertRaisesRegex(RuntimeError, "health"):
            update.main(False)
        self.assertEqual(self.events[-4:], ["health", "new:down", "old:up", "health"])
        self.assert_live(OLD, maintenance=True)
        self.process.run.reset_mock()
        with self.assertRaisesRegex(RuntimeError, "interrupted"):
            update.main(False)
        self.process.run.assert_not_called()

    def test_no_candidate_or_check_only(self):
        self.install_old()
        update.main(True)
        self.assertEqual(self.process.run.call_args.args[0][5:], ["--current", OLD, "--check"])
        self.bundle = None
        update.main(False)
        self.assertFalse(self.new.exists())
        self.process.check_output.assert_not_called()
        self.assertEqual(self.events, [])
        self.assert_live(OLD)

    def test_changed_templates_stop_before_maintenance(self):
        self.install_old()
        for name in ("compose.prod.yaml", "deploy/init-app.sql", "deploy/wikimf.nginx.conf"):
            with self.subTest(name=name):
                path = self.bundle / name
                original = path.read_text()
                path.write_text(original + "\n# unreviewed\n")
                with self.assertRaisesRegex(RuntimeError, "review"):
                    update.main(False)
                path.write_text(original)
                self.assertFalse(self.new.exists())
                self.assert_live(OLD)
        self.assertEqual(self.events, [])

    def test_leftover_database_or_release_is_not_reused(self):
        self.install_old()
        self.process.check_output.return_value += "wikimf-web-v1-1-0_postgres_data\n"
        with self.assertRaisesRegex(RuntimeError, "DB already exists"):
            update.main(False)
        self.assertFalse(self.new.exists())
        self.new.mkdir()
        with self.assertRaisesRegex(RuntimeError, "earlier attempt"):
            update.main(False)
        self.assertEqual(self.events, [])
        self.assert_live(OLD)


if __name__ == "__main__":
    unittest.main()
