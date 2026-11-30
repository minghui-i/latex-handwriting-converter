"""Verify state migration uses the existing state and fails on denied access."""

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
import sys

root = Path(os.environ["MOCK_ROOT"])
name = Path(sys.argv[0]).name
args = sys.argv[1:]
with (root / "calls").open("a") as log:
    log.write(json.dumps([name, *args]) + "\n")
if name == "aws" and args[:2] == ["sts", "get-caller-identity"]:
    print("123456789012")
elif name == "aws" and args[:2] == ["s3api", "head-bucket"]:
    status = os.environ.get("BUCKET_STATUS", "exists")
    if status == "missing":
        sys.exit("An error occurred (404) when calling the HeadBucket operation: Not Found")
    if status == "denied":
        sys.exit("An error occurred (403) when calling the HeadBucket operation: Forbidden")
elif name == "terraform":
    if Path("terraform.tfstate").read_text() != "existing local state":
        sys.exit("The original state was lost")
    if os.environ.get("MIGRATION_FAIL"):
        sys.exit("migration failed")
'''


class SetupStateTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="ink2tex-state-test-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "bin").mkdir()
        (self.root / "infra").mkdir()
        source = Path(__file__).resolve().parents[1] / "infra/setup-state.sh"
        self.script = self.root / "infra/setup-state.sh"
        shutil.copy2(source, self.script)
        (self.root / "infra/terraform.tfstate").write_text("existing local state")
        for name in ["aws", "terraform"]:
            target = self.root / "bin" / name
            target.write_text(f"#!{sys.executable}\n" + MOCK_COMMAND)
            target.chmod(0o755)
        self.env = os.environ.copy()
        for name in ["TF_STATE_BUCKET", "BUCKET_STATUS", "MIGRATION_FAIL"]:
            self.env.pop(name, None)
        self.env.update(
            MOCK_ROOT=str(self.root), AWS_REGION="us-east-1",
            PATH=f"{self.root / 'bin'}:{os.environ['PATH']}",
        )

    def run_setup(self, **settings):
        result = subprocess.run(
            ["bash", str(self.script)], env={**self.env, **settings},
            text=True, capture_output=True, timeout=15,
        )
        calls = [json.loads(line) for line in (self.root / "calls").read_text().splitlines()]
        return result, calls

    def test_existing_bucket_migrates_local_state(self):
        result, calls = self.run_setup()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(any(call[1:3] == ["s3api", "create-bucket"] for call in calls))
        self.assertEqual(calls[-1], [
            "terraform", "init", "-migrate-state",
            "-backend-config=bucket=ink2tex-tfstate-123456789012-us-east-1",
            "-backend-config=region=us-east-1",
        ])

    def test_denied_bucket_does_not_create_or_migrate(self):
        result, calls = self.run_setup(BUCKET_STATUS="denied")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(len(calls), 2)
        self.assertIn("S3 permissions", result.stderr)

    def test_missing_bucket_in_us_east_1_uses_no_location_constraint(self):
        result, calls = self.run_setup(BUCKET_STATUS="missing")
        self.assertEqual(result.returncode, 0, result.stderr)
        create = next(call for call in calls if call[1:3] == ["s3api", "create-bucket"])
        self.assertNotIn("--create-bucket-configuration", create)

    def test_other_region_and_custom_bucket_are_used(self):
        result, calls = self.run_setup(
            BUCKET_STATUS="missing", AWS_REGION="us-west-2", TF_STATE_BUCKET="custom-state-bucket"
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        create = next(call for call in calls if call[1:3] == ["s3api", "create-bucket"])
        self.assertIn("LocationConstraint=us-west-2", create)
        self.assertIn("custom-state-bucket", create)
        self.assertIn("-backend-config=bucket=custom-state-bucket", calls[-1])

    def test_failed_migration_is_reported(self):
        result, _ = self.run_setup(MIGRATION_FAIL="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("GitHub Actions variables:", result.stdout)


if __name__ == "__main__":
    unittest.main()
