"""Exercise secret delivery with local SSH/AWS stand-ins; no cloud access."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


MOCK_COMMAND = r'''
import json
import os
from pathlib import Path
import subprocess
import sys

root = Path(os.environ["MOCK_ROOT"])
name = Path(sys.argv[0]).name
args = sys.argv[1:]
with (root / "calls").open("a") as log:
    log.write(json.dumps([name, *args]) + "\n")
if name == "aws":
    if args[:2] == ["sts", "get-caller-identity"]:
        print("123456789012")
    elif args[:2] == ["ecr", "get-login-password"]:
        print("fake-ecr-token")
    else:
        sys.exit("Unexpected AWS API call")
elif name == "ssh":
    command = args[-1].replace("/opt/ink2tex", str(root / "host"))
    if "app.env.next" in command and os.environ.get("FAIL_UPLOAD"):
        (root / "host/app.env.next").write_text("partial upload")
        sys.stdin.read()
        sys.exit(1)
    sys.exit(subprocess.run(["bash", "-c", command]).returncode)
elif name == "docker":
    if args[:1] != ["login"] or sys.stdin.read().strip() != "fake-ecr-token":
        sys.exit("Unexpected Docker call")
elif name != "scp":
    sys.exit("Unexpected command")
'''


class DeployRemoteTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="ink2tex-deploy-test-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.repo = self.root / "repo"
        self.host = self.root / "host"
        self.caller = self.root / "caller"
        for path in [self.repo / "scripts", self.host, self.caller, self.root / "bin"]:
            path.mkdir(parents=True)
        source = Path(__file__).resolve().parents[1] / "scripts/deploy-remote.sh"
        self.script = self.repo / "scripts/deploy-remote.sh"
        shutil.copy2(source, self.script)
        (self.host / ".bootstrap-done").touch()
        self.original = "GEMINI_API_KEY=previous-key\n"
        (self.host / "app.env").write_text(self.original)
        (self.host / "host.env").write_text("SITE_ADDRESS=old-address.sslip.io\n")
        (self.host / "deploy.sh").write_text(
            '#!/usr/bin/env bash\ntouch "$MOCK_ROOT/deployed"\n'
        )
        for name in ["aws", "ssh", "scp", "docker"]:
            target = self.root / "bin" / name
            target.write_text(f"#!{sys.executable}\n" + MOCK_COMMAND)
            target.chmod(0o755)
        self.env = os.environ.copy()
        for key in ["APP_ENV", "APP_ENV_FILE", "GEMINI_API_KEY", "ECR_REGISTRY", "SITE_ADDRESS", "STATUS_ADDRESS", "FAIL_UPLOAD"]:
            self.env.pop(key, None)
        self.env.update(
            MOCK_ROOT=str(self.root),
            PATH=f"{self.root / 'bin'}:{os.environ['PATH']}",
        )

    def deploy(self, **settings):
        return subprocess.run(
            ["bash", str(self.script), "example.test", "test-tag"],
            cwd=self.caller,
            env={**self.env, **settings},
            text=True,
            capture_output=True,
            timeout=15,
        )

    def assert_rejected_before_contact(self, **settings):
        result = self.deploy(**settings)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "calls").exists())
        self.assertEqual((self.host / "app.env").read_text(), self.original)

    def assert_delivered(self, result, expected):
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.host / "app.env").read_text(), expected)
        self.assertEqual((self.host / "app.env").stat().st_mode & 0o777, 0o600)
        self.assertFalse((self.host / "app.env.next").exists())
        self.assertTrue((self.root / "deployed").exists())
        calls = [json.loads(line) for line in (self.root / "calls").read_text().splitlines()]
        self.assertEqual(
            [call[1:3] for call in calls if call[0] == "aws"],
            [["sts", "get-caller-identity"], ["ecr", "get-login-password"]],
        )
        self.assertNotIn(expected.strip(), result.stdout + result.stderr)
        self.assertNotIn(expected.strip(), (self.root / "calls").read_text())

    def test_github_secret_is_delivered_literally(self):
        marker = self.root / "must-not-execute"
        settings = f"GEMINI_API_KEY=dummy$(touch {marker})`echo literal`\nRATE_LIMIT_RECOGNIZE_PER_DAY=100\n"
        self.assert_delivered(self.deploy(APP_ENV=settings), settings + "\n")
        self.assertFalse(marker.exists())

    def test_default_file_is_read_from_repo_root(self):
        settings = "GEMINI_API_KEY=dummy-file-key\n"
        (self.repo / ".env.production").write_text(settings)
        self.assert_delivered(self.deploy(), settings)

    def test_standalone_gemini_secret_is_delivered(self):
        self.assert_delivered(
            self.deploy(GEMINI_API_KEY="dummy-gemini-key"),
            "GEMINI_API_KEY=dummy-gemini-key\n",
        )

    def test_app_env_takes_precedence_over_standalone_gemini_secret(self):
        settings = "GEMINI_API_KEY=preferred-key\nRATE_LIMIT_RECOGNIZE_PER_DAY=100"
        self.assert_delivered(
            self.deploy(APP_ENV=settings, GEMINI_API_KEY="unused-key"),
            settings + "\n",
        )

    def test_explicit_file_takes_precedence_over_standalone_gemini_secret(self):
        settings = "GEMINI_API_KEY=preferred-file-key\n"
        (self.caller / "settings.env").write_text(settings)
        self.assert_delivered(
            self.deploy(APP_ENV_FILE="settings.env", GEMINI_API_KEY="unused-key"),
            settings,
        )

    def test_explicit_file_is_relative_to_caller(self):
        settings = "GEMINI_API_KEY=dummy-custom-key\n"
        (self.caller / "settings with spaces.env").write_text(settings)
        self.assert_delivered(
            self.deploy(APP_ENV_FILE="settings with spaces.env"), settings
        )

    def test_missing_settings_stop_before_contact(self):
        self.assert_rejected_before_contact(APP_ENV="")

    def test_missing_explicit_file_does_not_fall_back(self):
        (self.repo / ".env.production").write_text("GEMINI_API_KEY=unused\n")
        self.assert_rejected_before_contact(APP_ENV_FILE="missing.env")

    def test_empty_file_stops_before_contact(self):
        (self.repo / ".env.production").touch()
        self.assert_rejected_before_contact()

    def test_whitespace_comments_and_json_are_rejected(self):
        for settings in [" \n\t", "# no settings\n", '{"GEMINI_API_KEY":"dummy"}']:
            with self.subTest(settings=settings):
                self.assert_rejected_before_contact(APP_ENV=settings)

    def test_ambiguous_sources_are_rejected(self):
        self.assert_rejected_before_contact(
            APP_ENV="GEMINI_API_KEY=dummy", APP_ENV_FILE="settings.env"
        )

    def test_failed_upload_preserves_existing_secret_and_stops_deploy(self):
        result = self.deploy(APP_ENV="GEMINI_API_KEY=new-dummy-key", FAIL_UPLOAD="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.host / "app.env").read_text(), self.original)
        self.assertFalse((self.root / "deployed").exists())

    def test_host_settings_follow_the_current_deploy_target(self):
        result = self.deploy(GEMINI_API_KEY="dummy-gemini-key")
        self.assertEqual(result.returncode, 0, result.stderr)
        settings = (self.host / "host.env").read_text()
        self.assertIn("SITE_ADDRESS=example.test.sslip.io\n", settings)
        self.assertIn("STATUS_ADDRESS=status.example.test.sslip.io\n", settings)
        self.assertIn("ECR_REGISTRY=123456789012.dkr.ecr.us-east-1.amazonaws.com\n", settings)
        self.assertNotIn("old-address", settings)
        self.assertEqual((self.host / "host.env").stat().st_mode & 0o777, 0o600)

    def test_terraform_registry_output_avoids_an_extra_identity_lookup(self):
        result = self.deploy(
            GEMINI_API_KEY="dummy-key",
            ECR_REGISTRY="123456789012.dkr.ecr.us-east-1.amazonaws.com",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = [json.loads(line) for line in (self.root / "calls").read_text().splitlines()]
        self.assertEqual(
            [call[1:3] for call in calls if call[0] == "aws"],
            [["ecr", "get-login-password"]],
        )

    def test_host_settings_are_safe_to_source(self):
        marker = self.root / "must-not-execute"
        address = f"$(touch {marker}).example.test"
        result = self.deploy(GEMINI_API_KEY="dummy-key", SITE_ADDRESS=address)
        self.assertEqual(result.returncode, 0, result.stderr)
        result = subprocess.run(
            ["bash", "-c", 'source "$1"; printf "%s" "$SITE_ADDRESS"', "bash", str(self.host / "host.env")],
            text=True,
            capture_output=True,
            check=True,
        )
        self.assertEqual(result.stdout, address)
        self.assertFalse(marker.exists())


if __name__ == "__main__":
    unittest.main()
