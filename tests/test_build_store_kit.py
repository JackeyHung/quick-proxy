#!/usr/bin/env python3
"""Unit tests for quick-proxy/scripts/build_store_kit.py Git tag overwrite guard."""

from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

EXT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(EXT_DIR / "scripts"))

import build_store_kit as bsk  # noqa: E402


def _clean_git_env() -> dict[str, str]:
    """Strip inherited GIT_* vars so tests remain isolated inside git hooks."""
    return {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}


def _git(repo: Path, *args: str) -> str:
    res = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        env=_clean_git_env(),
        check=True,
    )
    return res.stdout.strip()


def _create_temp_extension_repo(root: Path, version: str = "1.1.0") -> Path:
    repo = root / "quick-proxy"
    repo.mkdir(parents=True, exist_ok=True)
    for rel in bsk.PACKAGE_ALLOWLIST:
        src = EXT_DIR / rel
        dst = repo / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
    shutil.copytree(EXT_DIR / "_locales", repo / "_locales")

    manifest_path = repo / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["version"] = version
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    _git(repo, "init")
    _git(repo, "config", "user.name", "Test Bot")
    _git(repo, "config", "user.email", "test@example.com")
    _git(repo, "add", ".")
    _git(repo, "commit", "-m", f"chore: initial v{version}")
    return repo


def _add_followup_commit(repo: Path, filename: str = "README.md", content: str = "update\n") -> None:
    (repo / filename).write_text(content, encoding="utf-8")
    _git(repo, "add", filename)
    _git(repo, "commit", "-m", "chore: followup commit")


class TestBuildStoreKitTagGuard(unittest.TestCase):
    def test_allows_when_no_matching_tag_exists(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = _create_temp_extension_repo(Path(tmp), version="1.2.0")
            self.assertTrue(
                bsk.check_git_tag_conflict("1.2.0", strict=True, allow_retag=False, repo_dir=repo)
            )

    def test_allows_when_lightweight_tag_matches_head(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = _create_temp_extension_repo(Path(tmp), version="1.1.0")
            _git(repo, "tag", "v1.1.0")
            self.assertTrue(
                bsk.check_git_tag_conflict("1.1.0", strict=True, allow_retag=False, repo_dir=repo)
            )

    def test_allows_when_annotated_tag_matches_head(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = _create_temp_extension_repo(Path(tmp), version="1.1.0")
            _git(repo, "tag", "-a", "v1.1.0", "-m", "Release v1.1.0")
            self.assertTrue(
                bsk.check_git_tag_conflict("1.1.0", strict=True, allow_retag=False, repo_dir=repo)
            )

    def test_blocks_strict_git_when_lightweight_tag_points_to_older_commit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _create_temp_extension_repo(tmp_path, version="1.1.0")
            _git(repo, "tag", "v1.1.0")
            _add_followup_commit(repo)

            out_dir = tmp_path / "store-kit"
            out_dir.mkdir(parents=True, exist_ok=True)
            sentinel_zip = out_dir / "jadeswitch-proxy-v1.1.0.zip"
            sentinel_bytes = b"ORIGINAL-PUBLISHED-V1.1.0-ZIP"
            sentinel_zip.write_bytes(sentinel_bytes)

            stderr = io.StringIO()
            with mock.patch.object(bsk, "EXT_DIR", repo), contextlib.redirect_stderr(stderr):
                rc = bsk.main(["--out", str(out_dir), "--skip-assets", "--strict-git"])

            self.assertEqual(rc, 1)
            self.assertIn("v1.1.0", stderr.getvalue())
            self.assertIn("manifest.json", stderr.getvalue())
            self.assertIn("--allow-retag", stderr.getvalue())
            # Must block BEFORE touching the existing store zip.
            self.assertEqual(sentinel_zip.read_bytes(), sentinel_bytes)

    def test_blocks_strict_git_when_annotated_tag_points_to_older_commit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = _create_temp_extension_repo(Path(tmp), version="1.1.0")
            _git(repo, "tag", "-a", "v1.1.0", "-m", "Release v1.1.0")
            _add_followup_commit(repo)

            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                ok = bsk.check_git_tag_conflict(
                    "1.1.0", strict=True, allow_retag=False, repo_dir=repo
                )
            self.assertFalse(ok)
            self.assertIn("--allow-retag", stderr.getvalue())

    def test_allows_strict_git_with_allow_retag_override(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _create_temp_extension_repo(tmp_path, version="1.1.0")
            _git(repo, "tag", "v1.1.0")
            _add_followup_commit(repo)

            out_dir = tmp_path / "store-kit"
            with mock.patch.object(bsk, "EXT_DIR", repo):
                rc = bsk.main(
                    ["--out", str(out_dir), "--skip-assets", "--strict-git", "--allow-retag"]
                )
            self.assertEqual(rc, 0)
            self.assertTrue((out_dir / "jadeswitch-proxy-v1.1.0.zip").is_file())

    def test_non_strict_mode_warns_without_blocking(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _create_temp_extension_repo(tmp_path, version="1.1.0")
            _git(repo, "tag", "v1.1.0")
            _add_followup_commit(repo)

            out_dir = tmp_path / "store-kit"
            stdout = io.StringIO()
            with mock.patch.object(bsk, "EXT_DIR", repo), contextlib.redirect_stdout(stdout):
                rc = bsk.main(["--out", str(out_dir), "--skip-assets"])
            self.assertEqual(rc, 0)
            self.assertIn("[WARN]", stdout.getvalue())
            self.assertIn("v1.1.0", stdout.getvalue())
            self.assertTrue((out_dir / "jadeswitch-proxy-v1.1.0.zip").is_file())


if __name__ == "__main__":
    unittest.main()
