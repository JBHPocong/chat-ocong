#!/usr/bin/env python3
"""Unit tests for apk/scripts/resolve-release-version.py."""

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parent / "resolve-release-version.py"
SPEC = importlib.util.spec_from_file_location("resolve_release_version", SCRIPT_PATH)
assert SPEC is not None and SPEC.loader is not None
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


class ResolveReleaseVersionTests(unittest.TestCase):
  def test_tag_v1_1_overrides_stale_gradle_1_0_and_repairs_buggy_release(self):
    releases = [
        {
            "tag_name": "v1.0",
            "draft": False,
            "prerelease": False,
            "target_commitish": "db6f932",
            "body": "Pembaruan Chat Ocong AI v1.0 (Build 1).\n- **versionCode**: 1\n- **versionName**: 1.0",
        },
        {
            "tag_name": "v1.1",
            "draft": False,
            "prerelease": False,
            "target_commitish": "b595b75",
            "body": "Pembaruan Chat Ocong AI v1.0 (Build 1).\n- **versionCode**: 1\n- **versionName**: 1.0",
        },
    ]
    res = MOD.resolve_version(
        event_name="push",
        github_ref="refs/tags/v1.1",
        github_ref_name="v1.1",
        github_sha="newsha999",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.0",
        gradle_version_code=1,
        releases=releases,
    )
    self.assertEqual(res["TARGET_VERSION_NAME"], "1.1")
    self.assertEqual(res["TARGET_VERSION_CODE"], "10100")
    self.assertEqual(res["TARGET_RELEASE_TAG"], "v1.1")
    self.assertEqual(res["IS_RELEASE_TAG"], "true")
    self.assertEqual(res["PREVIOUS_RELEASE_TAG"], "v1.0")
    self.assertEqual(res["TARGET_SHOULD_MARK_LATEST"], "true")
    self.assertEqual(res["RELEASE_TAG_OLDER_THAN_LATEST"], "false")

  def test_push_main_with_gradle_1_1_repairs_buggy_v1_1_release(self):
    releases = [
        {
            "tag_name": "v1.0",
            "draft": False,
            "prerelease": False,
            "body": "- **versionCode**: 1\n- **versionName**: 1.0",
        },
        {
            "tag_name": "v1.1",
            "draft": False,
            "prerelease": False,
            "body": "- **versionCode**: 1\n- **versionName**: 1.0",
        },
    ]
    res = MOD.resolve_version(
        event_name="push",
        github_ref="refs/heads/main",
        github_ref_name="main",
        github_sha="newmain123",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=releases,
    )
    self.assertEqual(res["TARGET_VERSION_NAME"], "1.1")
    self.assertEqual(res["TARGET_VERSION_CODE"], "10100")
    self.assertEqual(res["TARGET_RELEASE_TAG"], "v1.1")
    self.assertEqual(res["IS_RELEASE_TAG"], "false")
    self.assertEqual(res["TARGET_SHOULD_MARK_LATEST"], "true")
    self.assertEqual(res["LATEST_PUBLISHED_TAG"], "v1.1")
    self.assertEqual(res["PREVIOUS_RELEASE_TAG"], "v1.0")

  def test_push_main_updates_existing_valid_v1_1_on_new_commit_increments_version_code(self):
    releases = [
        {
            "tag_name": "v1.1",
            "draft": False,
            "prerelease": False,
            "target_commitish": "oldcommit111",
            "body": "- **versionCode**: 10100\n- **versionName**: 1.1",
        },
    ]
    res = MOD.resolve_version(
        event_name="push",
        github_ref="refs/heads/main",
        github_ref_name="main",
        github_sha="newcommit222",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=releases,
        tag_commits={"v1.1": "oldcommit111"},
    )
    self.assertEqual(res["TARGET_VERSION_CODE"], "10101")

  def test_rerun_same_commit_keeps_version_code_idempotent(self):
    releases = [
        {
            "tag_name": "v1.1",
            "draft": False,
            "prerelease": False,
            "body": "- **versionCode**: 10100\n- **versionName**: 1.1",
        },
    ]
    res = MOD.resolve_version(
        event_name="push",
        github_ref="refs/tags/v1.1",
        github_ref_name="v1.1",
        github_sha="samecommit123456",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=releases,
        tag_commits={"v1.1": "samecommit123456"},
    )
    self.assertEqual(res["TARGET_VERSION_CODE"], "10100")

  def test_tag_v1_2_and_v1_1_1_remain_strictly_monotonic(self):
    releases = [
        {
            "tag_name": "v1.1",
            "draft": False,
            "prerelease": False,
            "body": "- **versionCode**: 10101\n- **versionName**: 1.1",
        },
    ]
    patch_res = MOD.resolve_version(
        event_name="push",
        github_ref="refs/tags/v1.1.1",
        github_ref_name="v1.1.1",
        github_sha="patchsha",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=releases,
    )
    self.assertEqual(patch_res["TARGET_VERSION_NAME"], "1.1.1")
    self.assertEqual(patch_res["TARGET_VERSION_CODE"], "10102")

    minor_res = MOD.resolve_version(
        event_name="push",
        github_ref="refs/tags/v1.2",
        github_ref_name="v1.2",
        github_sha="minorsha",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=releases,
    )
    self.assertEqual(minor_res["TARGET_VERSION_NAME"], "1.2")
    self.assertEqual(minor_res["TARGET_VERSION_CODE"], "10200")
    self.assertEqual(minor_res["PREVIOUS_RELEASE_TAG"], "v1.1")

  def test_push_main_older_than_latest_tag_does_not_mark_latest(self):
    releases = [
        {
            "tag_name": "v1.2",
            "draft": False,
            "prerelease": False,
            "body": "- **versionCode**: 10200\n- **versionName**: 1.2",
        },
    ]
    res = MOD.resolve_version(
        event_name="push",
        github_ref="refs/heads/main",
        github_ref_name="main",
        github_sha="mainsha",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=releases,
    )
    self.assertEqual(res["RELEASE_TAG_OLDER_THAN_LATEST"], "true")
    self.assertEqual(res["TARGET_SHOULD_MARK_LATEST"], "false")
    self.assertEqual(res["LATEST_PUBLISHED_TAG"], "v1.2")

  def test_prerelease_tag_and_non_version_tag(self):
    pre = MOD.resolve_version(
        event_name="push",
        github_ref="refs/tags/v1.3.0-beta.1",
        github_ref_name="v1.3.0-beta.1",
        github_sha="betasha",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=[],
    )
    self.assertEqual(pre["TARGET_VERSION_NAME"], "1.3.0-beta.1")
    self.assertEqual(pre["TARGET_VERSION_CODE"], "10300")
    self.assertEqual(pre["TARGET_IS_PRERELEASE"], "true")
    self.assertEqual(pre["TARGET_SHOULD_MARK_LATEST"], "false")
    self.assertEqual(pre["IS_RELEASE_TAG"], "true")

    non_ver = MOD.resolve_version(
        event_name="push",
        github_ref="refs/tags/verify-check",
        github_ref_name="verify-check",
        github_sha="x",
        input_version_name="",
        input_version_code="",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=[],
    )
    self.assertEqual(non_ver["IS_RELEASE_TAG"], "false")
    self.assertEqual(non_ver["VERSION_SOURCE"], "build_gradle")

  def test_workflow_dispatch_override_and_validation(self):
    res = MOD.resolve_version(
        event_name="workflow_dispatch",
        github_ref="refs/heads/main",
        github_ref_name="main",
        github_sha="dispatchsha",
        input_version_name="v2.0.1",
        input_version_code="25000",
        gradle_version_name="1.1",
        gradle_version_code=10100,
        releases=[],
    )
    self.assertEqual(res["TARGET_VERSION_NAME"], "2.0.1")
    self.assertEqual(res["TARGET_VERSION_CODE"], "25000")
    self.assertEqual(res["TARGET_RELEASE_TAG"], "v2.0.1")
    self.assertEqual(res["VERSION_SOURCE"], "workflow_dispatch")

    with self.assertRaises(ValueError):
      MOD.resolve_version(
          event_name="workflow_dispatch",
          github_ref="refs/heads/main",
          github_ref_name="main",
          github_sha="x",
          input_version_name="not-a-version",
          input_version_code="",
          gradle_version_name="1.1",
          gradle_version_code=10100,
          releases=[],
      )

  def test_cli_reads_actual_build_gradle_and_writes_github_env(self):
    apk_dir = SCRIPT_PATH.parent.parent
    with tempfile.NamedTemporaryFile("w+", delete=False) as env_file:
      env_path = env_file.name
    try:
      env = os.environ.copy()
      env.update({
          "GITHUB_EVENT_NAME": "push",
          "GITHUB_REF": "refs/heads/main",
          "GITHUB_REF_NAME": "main",
          "GITHUB_SHA": "abc123",
          "GITHUB_ENV": env_path,
          "RELEASES_JSON": "[]",
      })
      proc = subprocess.run(
          [sys.executable, str(SCRIPT_PATH), "--write-github-env"],
          cwd=str(apk_dir),
          env=env,
          check=True,
          capture_output=True,
          text=True,
      )
      parsed = json.loads(proc.stdout)
      self.assertEqual(parsed["GRADLE_VERSION_NAME"], "1.1")
      self.assertEqual(parsed["GRADLE_VERSION_CODE"], "10100")
      written = Path(env_path).read_text(encoding="utf-8")
      self.assertIn("TARGET_VERSION_NAME=1.1\n", written)
      self.assertIn("TARGET_VERSION_CODE=10100\n", written)
      self.assertIn("TARGET_RELEASE_TAG=v1.1\n", written)
    finally:
      os.unlink(env_path)


if __name__ == "__main__":
  unittest.main()
