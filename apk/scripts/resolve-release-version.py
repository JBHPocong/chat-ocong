#!/usr/bin/env python3
"""Resolve Android APK versionName, versionCode, and GitHub Release tag deterministically."""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path
from typing import Any

MAX_ANDROID_VERSION_CODE = 2_100_000_000
SEMVER_RE = re.compile(r"^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$")
VERSION_TAG_RE = re.compile(r"^[vV](\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?)$")
BODY_VERSION_CODE_RE = re.compile(
    r"(?:\*{0,2}versionCode\*{0,2}\s*[:=]\s*`?\*{0,2}(\d+)\*{0,2}`?|\(Build\s+(\d+)\))",
    re.IGNORECASE,
)
BODY_VERSION_NAME_RE = re.compile(
    r"\*{0,2}versionName\*{0,2}\s*[:=]\s*`?\*{0,2}([0-9][0-9A-Za-z._-]*)\*{0,2}`?",
    re.IGNORECASE,
)


def parse_semver(raw: str) -> tuple[int, int, int, str | None] | None:
  cleaned = (raw or "").strip()
  if cleaned.startswith(("v", "V")):
    cleaned = cleaned[1:]
  match = SEMVER_RE.match(cleaned)
  if not match:
    return None
  major = int(match.group(1))
  minor = int(match.group(2))
  patch = int(match.group(3)) if match.group(3) is not None else 0
  prerelease = match.group(4)
  return (major, minor, patch, prerelease)


def semver_sort_key(parsed: tuple[int, int, int, str | None]) -> tuple[Any, ...]:
  major, minor, patch, prerelease = parsed
  if prerelease is None:
    return (major, minor, patch, 1, ())
  parts: list[tuple[int, Any]] = []
  for token in prerelease.split("."):
    if token.isdigit():
      parts.append((0, int(token)))
    else:
      parts.append((1, token))
  return (major, minor, patch, 0, tuple(parts))


def semver_to_version_code(parsed: tuple[int, int, int, str | None]) -> int | None:
  major, minor, patch, _ = parsed
  if 0 <= major <= 200_000 and 0 <= minor < 100 and 0 <= patch < 100:
    code = major * 10_000 + minor * 100 + patch
    return code if code > 0 else 1
  return None


def strip_line_comments(text: str) -> str:
  lines = []
  for line in text.splitlines():
    stripped = line.lstrip()
    if stripped.startswith("//"):
      continue
    lines.append(line)
  return "\n".join(lines)


def read_gradle_version(gradle_path: Path) -> tuple[str, int]:
  if not gradle_path.is_file():
    raise ValueError(f"File Gradle tidak ditemukan: {gradle_path}")
  content = strip_line_comments(gradle_path.read_text(encoding="utf-8"))

  name_match = re.search(r'\bdefaultVersionName\s*=\s*"([^"]+)"', content) or re.search(
      r'\bversionName\s*=\s*"([^"]+)"', content
  )
  code_match = re.search(r"\bdefaultVersionCode\s*=\s*(\d+)", content) or re.search(
      r"\bversionCode\s*=\s*(\d+)", content
  )

  if not name_match:
    raise ValueError(f"Gagal membaca defaultVersionName/versionName dari {gradle_path}")
  if not code_match:
    raise ValueError(f"Gagal membaca defaultVersionCode/versionCode dari {gradle_path}")

  version_name = name_match.group(1).strip()
  version_code = int(code_match.group(1))
  if not version_name or version_code <= 0:
    raise ValueError(
        f"Versi Gradle tidak valid di {gradle_path}: versionName={version_name!r}, versionCode={version_code}"
    )
  return version_name, version_code


def extract_body_version_code(body: str) -> int | None:
  match = BODY_VERSION_CODE_RE.search(body or "")
  if not match:
    return None
  raw = match.group(1) or match.group(2)
  if not raw:
    return None
  val = int(raw)
  return val if val > 0 else None


def extract_body_version_name(body: str) -> str | None:
  match = BODY_VERSION_NAME_RE.search(body or "")
  if not match:
    return None
  return match.group(1).strip()


def resolve_version(
    *,
    event_name: str,
    github_ref: str,
    github_ref_name: str,
    github_sha: str,
    input_version_name: str,
    input_version_code: str,
    gradle_version_name: str,
    gradle_version_code: int,
    releases: list[dict[str, Any]],
    tag_commits: dict[str, str] | None = None,
) -> dict[str, Any]:
  tag_commits = tag_commits or {}
  warnings: list[str] = []

  in_name = (input_version_name or "").strip()
  in_code = (input_version_code or "").strip()
  ref = (github_ref or "").strip()
  ref_name = (github_ref_name or "").strip()
  if not ref_name and ref.startswith("refs/tags/"):
    ref_name = ref[len("refs/tags/") :]

  is_release_tag = False
  if event_name == "workflow_dispatch" and in_name:
    normalized = in_name[1:] if in_name.startswith(("v", "V")) else in_name
    if not SEMVER_RE.match(normalized):
      raise ValueError(
          f"Input version_name tidak valid: '{in_name}'. Gunakan format seperti 1.1, 1.2.3, atau 1.2.0-beta.1."
      )
    target_version_name = normalized
    target_release_tag = f"v{normalized}"
    version_source = "workflow_dispatch"
  elif ref.startswith("refs/tags/") and VERSION_TAG_RE.match(ref_name):
    match = VERSION_TAG_RE.match(ref_name)
    assert match is not None
    target_version_name = match.group(1)
    target_release_tag = ref_name
    version_source = "git_tag"
    is_release_tag = True
  else:
    target_version_name = gradle_version_name
    target_release_tag = f"v{gradle_version_name}"
    version_source = "build_gradle"

  target_semver = parse_semver(target_version_name)
  target_is_prerelease = bool(target_semver and target_semver[3] is not None)
  target_key = semver_sort_key(target_semver) if target_semver else None

  published_releases = [r for r in releases if isinstance(r, dict) and not r.get("draft")]

  same_tag_release: dict[str, Any] | None = None
  latest_published_tag = ""
  latest_stable_key: tuple[Any, ...] | None = None
  latest_any_key: tuple[Any, ...] | None = None
  latest_any_tag = ""
  previous_release_tag = ""
  previous_release_key: tuple[Any, ...] | None = None
  max_lower_or_unknown_code = 0

  for rel in published_releases:
    tag = str(rel.get("tag_name") or rel.get("tagName") or "").strip()
    if not tag:
      continue
    rel_body = str(rel.get("body") or "")
    rel_prerelease = bool(rel.get("prerelease") or rel.get("isPrerelease"))
    rel_code = extract_body_version_code(rel_body)
    if rel_code is None:
      explicit_code = rel.get("versionCode")
      if isinstance(explicit_code, int) and explicit_code > 0:
        rel_code = explicit_code

    rel_semver = parse_semver(tag)
    rel_key = semver_sort_key(rel_semver) if rel_semver else None

    if tag == target_release_tag or tag.lower() == target_release_tag.lower():
      same_tag_release = rel

    if rel_key is not None:
      if not rel_prerelease and not (rel_semver and rel_semver[3] is not None):
        if latest_stable_key is None or rel_key > latest_stable_key:
          latest_stable_key = rel_key
          latest_published_tag = tag
      if latest_any_key is None or rel_key > latest_any_key:
        latest_any_key = rel_key
        latest_any_tag = tag

      if target_key is not None and rel_key < target_key:
        if previous_release_key is None or rel_key > previous_release_key:
          previous_release_key = rel_key
          previous_release_tag = tag
        if rel_code is not None and rel_code > max_lower_or_unknown_code:
          max_lower_or_unknown_code = rel_code
    else:
      if tag.lower() != target_release_tag.lower() and rel_code is not None:
        if rel_code > max_lower_or_unknown_code:
          max_lower_or_unknown_code = rel_code

  if not latest_published_tag and latest_any_tag:
    latest_published_tag = latest_any_tag

  release_tag_older_than_latest = bool(
      target_key is not None and latest_stable_key is not None and target_key < latest_stable_key
  )
  should_mark_latest = not target_is_prerelease and not release_tag_older_than_latest

  if event_name == "workflow_dispatch" and in_code:
    if not in_code.isdigit():
      raise ValueError(f"Input version_code harus berupa bilangan bulat positif, bukan '{in_code}'.")
    target_version_code = int(in_code)
    if not (1 <= target_version_code <= MAX_ANDROID_VERSION_CODE):
      raise ValueError(
          f"Input version_code harus antara 1 dan {MAX_ANDROID_VERSION_CODE}, bukan {target_version_code}."
      )
    if target_version_code <= max_lower_or_unknown_code:
      warnings.append(
          f"version_code manual ({target_version_code}) tidak lebih besar dari rilis sebelumnya ({max_lower_or_unknown_code})."
      )
  else:
    candidates = [1]
    if target_semver is not None:
      semver_code = semver_to_version_code(target_semver)
      if semver_code is not None:
        candidates.append(semver_code)
    if gradle_version_name == target_version_name or version_source == "build_gradle":
      candidates.append(gradle_version_code)
    if not release_tag_older_than_latest and max_lower_or_unknown_code > 0:
      candidates.append(max_lower_or_unknown_code + 1)

    target_version_code = max(candidates)

    if same_tag_release is not None and not release_tag_older_than_latest:
      same_body = str(same_tag_release.get("body") or "")
      same_code = extract_body_version_code(same_body)
      if same_code is None and isinstance(same_tag_release.get("versionCode"), int):
        same_code = same_tag_release["versionCode"]
      same_name = extract_body_version_name(same_body)
      same_commit = (
          tag_commits.get(target_release_tag)
          or str(same_tag_release.get("resolvedCommitSha") or "")
          or str(same_tag_release.get("target_commitish") or "")
      ).strip()
      is_same_commit = bool(
          github_sha and same_commit and (same_commit.startswith(github_sha) or github_sha.startswith(same_commit))
      )
      if same_code is not None and same_code >= target_version_code:
        if same_name == target_version_name and is_same_commit:
          target_version_code = same_code
        else:
          target_version_code = same_code + 1

  if target_version_code > MAX_ANDROID_VERSION_CODE:
    raise ValueError(f"versionCode terhitung ({target_version_code}) melebihi batas Android.")

  return {
      "TARGET_VERSION_NAME": target_version_name,
      "TARGET_VERSION_CODE": str(target_version_code),
      "TARGET_RELEASE_TAG": target_release_tag,
      "TARGET_IS_PRERELEASE": "true" if target_is_prerelease else "false",
      "TARGET_SHOULD_MARK_LATEST": "true" if should_mark_latest else "false",
      "IS_RELEASE_TAG": "true" if is_release_tag else "false",
      "PREVIOUS_RELEASE_TAG": previous_release_tag,
      "LATEST_PUBLISHED_TAG": latest_published_tag,
      "RELEASE_TAG_OLDER_THAN_LATEST": "true" if release_tag_older_than_latest else "false",
      "GRADLE_VERSION_NAME": gradle_version_name,
      "GRADLE_VERSION_CODE": str(gradle_version_code),
      "VERSION_SOURCE": version_source,
      "WARNINGS": warnings,
  }


def load_releases_from_env() -> list[dict[str, Any]]:
  releases_file = (os.environ.get("RELEASES_JSON_FILE") or "").strip()
  raw = ""
  if releases_file and Path(releases_file).is_file():
    raw = Path(releases_file).read_text(encoding="utf-8").strip()
  elif os.environ.get("RELEASES_JSON"):
    raw = os.environ["RELEASES_JSON"].strip()
  if not raw:
    return []
  try:
    data = json.loads(raw)
    return data if isinstance(data, list) else []
  except json.JSONDecodeError:
    return []


def load_tag_commits_from_env() -> dict[str, str]:
  raw = (os.environ.get("TAG_COMMITS_JSON") or "").strip()
  if not raw:
    return {}
  try:
    data = json.loads(raw)
    if isinstance(data, dict):
      return {str(k): str(v) for k, v in data.items() if k and v}
  except json.JSONDecodeError:
    pass
  return {}


def main() -> int:
  write_github_env = "--write-github-env" in sys.argv[1:]
  gradle_file = Path(os.environ.get("GRADLE_FILE") or "app/build.gradle.kts")
  try:
    gradle_version_name, gradle_version_code = read_gradle_version(gradle_file)
    result = resolve_version(
        event_name=os.environ.get("GITHUB_EVENT_NAME", ""),
        github_ref=os.environ.get("GITHUB_REF", ""),
        github_ref_name=os.environ.get("GITHUB_REF_NAME", ""),
        github_sha=os.environ.get("GITHUB_SHA", ""),
        input_version_name=os.environ.get("INPUT_VERSION_NAME", ""),
        input_version_code=os.environ.get("INPUT_VERSION_CODE", ""),
        gradle_version_name=gradle_version_name,
        gradle_version_code=gradle_version_code,
        releases=load_releases_from_env(),
        tag_commits=load_tag_commits_from_env(),
    )
  except ValueError as exc:
    print(f"::error::{exc}", file=sys.stderr)
    return 1

  for warn in result.pop("WARNINGS", []):
    print(f"::warning::{warn}", file=sys.stderr)

  if write_github_env:
    github_env_path = (os.environ.get("GITHUB_ENV") or "").strip()
    if not github_env_path:
      print("::error::GITHUB_ENV tidak tersedia saat --write-github-env digunakan.", file=sys.stderr)
      return 1
    with open(github_env_path, "a", encoding="utf-8") as handle:
      for key, value in result.items():
        if "\n" in str(value) or "\r" in str(value):
          raise ValueError(f"Nilai env tidak valid untuk {key}")
        handle.write(f"{key}={value}\n")

  print(json.dumps(result, indent=2, ensure_ascii=False))
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
