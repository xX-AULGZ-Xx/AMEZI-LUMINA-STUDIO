"""Unit tests for Phase 59 Auto-Update Checker & Streaming Installer Downloader."""

from __future__ import annotations

import urllib.error
from pathlib import Path
from unittest.mock import patch

import pytest

from app.updater import UpdateDownloader, check_for_updates, is_newer_version, parse_semver


def test_parse_semver_and_comparison():
    assert parse_semver("v2.4.6") == (2, 4, 6)
    assert parse_semver("2.10.0-beta.1") == (2, 10, 0)
    assert parse_semver("v3.0") == (3, 0, 0)
    assert is_newer_version("v2.5.0", "2.4.6") is True
    assert is_newer_version("2.10.0", "2.9.9") is True
    assert is_newer_version("v2.4.6", "2.4.6") is False
    assert is_newer_version("2.4.5", "2.4.6") is False


def test_check_for_updates_from_github_release_with_exe():
    fake_release = {
        "tag_name": "v2.5.0",
        "name": "AMEZI Lumina Studio v2.5.0",
        "body": "- Auto Sync ON/OFF\n- Auto Updater",
        "html_url": "https://github.com/xX-AULGZ-Xx/AMEZI-LUMINA-STUDIO/releases/tag/v2.5.0",
        "published_at": "2026-12-01T15:00:00Z",
        "assets": [
            {
                "name": "README.txt",
                "size": 1024,
                "browser_download_url": "https://github.com/xX-AULGZ-Xx/AMEZI-LUMINA-STUDIO/releases/download/v2.5.0/README.txt",
            },
            {
                "name": "AMEZI_Lumina_Studio_Setup.exe",
                "size": 95_000_000,
                "browser_download_url": "https://github.com/xX-AULGZ-Xx/AMEZI-LUMINA-STUDIO/releases/download/v2.5.0/AMEZI_Lumina_Studio_Setup.exe",
            },
        ],
    }
    with patch("app.updater._github_get_json", return_value=fake_release):
        res = check_for_updates(current_version="2.4.6")

    assert res["status"] == "update_available"
    assert res["currentVersion"] == "2.4.6"
    assert res["latestVersion"] == "2.5.0"
    assert res["assetName"] == "AMEZI_Lumina_Studio_Setup.exe"
    assert res["assetSize"] == 95_000_000
    assert res["downloadUrl"].endswith("AMEZI_Lumina_Studio_Setup.exe")


def test_check_for_updates_falls_back_to_tags_on_404():
    def _fake_fetch(url: str, timeout: float = 6.0):
        if "/releases/latest" in url:
            raise urllib.error.HTTPError(url, 404, "Not Found", hdrs=None, fp=None)  # type: ignore[arg-type]
        return [
            {"name": "v2.4.5"},
            {"name": "v2.5.1"},
            {"name": "v2.4.6"},
        ]

    with patch("app.updater._github_get_json", side_effect=_fake_fetch):
        res = check_for_updates(current_version="2.4.6")

    assert res["status"] == "update_available"
    assert res["latestVersion"] == "2.5.1"
    assert res["downloadUrl"] is None
    assert "v2.5.1" in res["releaseUrl"]


def test_check_for_updates_offline_graceful():
    with patch("app.updater._github_get_json", side_effect=urllib.error.URLError("no network")):
        res = check_for_updates(current_version="2.4.6")

    assert res["status"] == "offline"
    assert res["currentVersion"] == "2.4.6"


def test_downloader_rejects_untrusted_hosts(tmp_path: Path):
    dl = UpdateDownloader(update_dir=tmp_path)
    with pytest.raises(ValueError, match="official GitHub HTTPS"):
        dl.start_download("https://evil.example.com/setup.exe")
    with pytest.raises(ValueError, match="official GitHub HTTPS"):
        dl.start_download("http://github.com/xX-AULGZ-Xx/AMEZI-LUMINA-STUDIO/releases/download/v2.5.0/setup.exe")
