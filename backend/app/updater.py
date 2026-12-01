"""GitHub Releases + Tags Auto-Update Checker & Streaming Windows Installer Downloader."""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .version import APP_VERSION, GITHUB_REPO

_SEMVER_RE = re.compile(r"(\d+)\.(\d+)(?:\.(\d+))?")
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_ALLOWED_DOWNLOAD_HOSTS = {
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "codeload.github.com",
}


def parse_semver(version: str) -> tuple[int, int, int]:
    """Parse version string like 'v2.4.6', '2.5.0-beta', '2.10' into (major, minor, patch)."""
    m = _SEMVER_RE.search(version or "")
    if not m:
        return (0, 0, 0)
    return (int(m.group(1)), int(m.group(2)), int(m.group(3) or 0))


def normalize_version(version: str) -> str:
    major, minor, patch = parse_semver(version)
    return f"{major}.{minor}.{patch}"


def is_newer_version(latest: str, current: str) -> bool:
    return parse_semver(latest) > parse_semver(current)


def _github_get_json(url: str, timeout: float = 6.0) -> Any:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": f"AMEZI-Lumina-Studio/{APP_VERSION}",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _pick_exe_asset(assets: list[dict[str, Any]]) -> dict[str, Any] | None:
    exe_assets = [
        a
        for a in assets
        if isinstance(a, dict)
        and str(a.get("name", "")).lower().endswith(".exe")
        and a.get("browser_download_url")
    ]
    if not exe_assets:
        return None
    # Prefer Setup installer over portable exe if multiple exist
    for asset in exe_assets:
        if "setup" in str(asset.get("name", "")).lower():
            return asset
    return exe_assets[0]


def check_for_updates(
    current_version: str = APP_VERSION,
    repo: str = GITHUB_REPO,
    timeout: float = 6.0,
) -> dict[str, Any]:
    """Query GitHub Releases API (with automatic fallback to Tags API). 100% offline-safe."""
    checked_at = datetime.now(timezone.utc).isoformat()
    cur_norm = normalize_version(current_version)
    base_result: dict[str, Any] = {
        "status": "up_to_date",
        "currentVersion": cur_norm,
        "latestVersion": cur_norm,
        "releaseName": f"v{cur_norm}",
        "releaseNotes": "",
        "releaseUrl": f"https://github.com/{repo}/releases",
        "publishedAt": "",
        "downloadUrl": None,
        "assetName": None,
        "assetSize": 0,
        "checkedAt": checked_at,
        "message": "You are running the latest version.",
    }

    release_data: dict[str, Any] | None = None
    fallback_to_tags = False

    try:
        release_data = _github_get_json(
            f"https://api.github.com/repos/{repo}/releases/latest",
            timeout=timeout,
        )
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            fallback_to_tags = True
        elif exc.code == 403:
            return {
                **base_result,
                "status": "error",
                "message": "GitHub API rate limit reached. Please try again later.",
            }
        else:
            return {
                **base_result,
                "status": "error",
                "message": f"Update check failed (HTTP {exc.code}).",
            }
    except (urllib.error.URLError, TimeoutError, OSError):
        return {
            **base_result,
            "status": "offline",
            "message": "Offline — cannot reach GitHub right now.",
        }
    except Exception as exc:
        return {
            **base_result,
            "status": "error",
            "message": f"Update check error: {exc}",
        }

    if release_data and isinstance(release_data, dict):
        tag_name = str(release_data.get("tag_name") or "").strip()
        latest_norm = normalize_version(tag_name)
        asset = _pick_exe_asset(release_data.get("assets") or [])
        has_update = is_newer_version(latest_norm, cur_norm)
        return {
            **base_result,
            "status": "update_available" if has_update else "up_to_date",
            "latestVersion": latest_norm,
            "releaseName": str(release_data.get("name") or tag_name or f"v{latest_norm}"),
            "releaseNotes": str(release_data.get("body") or "").strip(),
            "releaseUrl": str(
                release_data.get("html_url")
                or f"https://github.com/{repo}/releases/tag/{tag_name}"
            ),
            "publishedAt": str(release_data.get("published_at") or ""),
            "downloadUrl": str(asset["browser_download_url"]) if asset else None,
            "assetName": str(asset["name"]) if asset else None,
            "assetSize": int(asset.get("size") or 0) if asset else 0,
            "message": (
                f"Version v{latest_norm} is available!"
                if has_update
                else f"AMEZI Lumina Studio v{cur_norm} is up to date."
            ),
        }

    if fallback_to_tags:
        try:
            tags = _github_get_json(
                f"https://api.github.com/repos/{repo}/tags?per_page=15",
                timeout=timeout,
            )
            if isinstance(tags, list) and tags:
                best_tag = max(
                    tags,
                    key=lambda t: parse_semver(str(t.get("name", ""))),
                )
                tag_name = str(best_tag.get("name") or "").strip()
                latest_norm = normalize_version(tag_name)
                has_update = is_newer_version(latest_norm, cur_norm)
                return {
                    **base_result,
                    "status": "update_available" if has_update else "up_to_date",
                    "latestVersion": latest_norm,
                    "releaseName": tag_name or f"v{latest_norm}",
                    "releaseNotes": "Published via GitHub tag. Click below to view release details on GitHub.",
                    "releaseUrl": f"https://github.com/{repo}/releases/tag/{tag_name}",
                    "message": (
                        f"Version v{latest_norm} is available!"
                        if has_update
                        else f"AMEZI Lumina Studio v{cur_norm} is up to date."
                    ),
                }
        except (urllib.error.URLError, TimeoutError, OSError):
            return {
                **base_result,
                "status": "offline",
                "message": "Offline — cannot reach GitHub right now.",
            }
        except Exception as exc:
            return {
                **base_result,
                "status": "error",
                "message": f"Tag lookup error: {exc}",
            }

    return base_result


def _is_allowed_download_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
        return parsed.scheme == "https" and (parsed.hostname or "").lower() in _ALLOWED_DOWNLOAD_HOSTS
    except Exception:
        return False


class UpdateDownloader:
    """Thread-safe streaming installer downloader writing to %TEMP%/amezi_updates."""

    def __init__(self, update_dir: Path | None = None) -> None:
        self._dir = update_dir or (Path(tempfile.gettempdir()) / "amezi_updates")
        self._lock = threading.Lock()
        self._cancel_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._status: dict[str, Any] = {
            "status": "idle",
            "percent": 0.0,
            "downloadedBytes": 0,
            "totalBytes": 0,
            "filePath": None,
            "error": None,
        }

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._status)

    def start_download(self, url: str, filename: str | None = None) -> dict[str, Any]:
        if not _is_allowed_download_url(url):
            raise ValueError("Download URL must be an official GitHub HTTPS release asset.")

        with self._lock:
            if self._status["status"] == "downloading":
                return dict(self._status)

            raw_name = filename or Path(urllib.parse.urlparse(url).path).name or "AMEZI_Lumina_Studio_Setup.exe"
            safe_name = _SAFE_FILENAME_RE.sub("_", Path(raw_name).name)
            if not safe_name.lower().endswith(".exe"):
                safe_name += ".exe"

            self._dir.mkdir(parents=True, exist_ok=True)
            dest_path = self._dir / safe_name

            self._cancel_event.clear()
            self._status = {
                "status": "downloading",
                "percent": 0.0,
                "downloadedBytes": 0,
                "totalBytes": 0,
                "filePath": str(dest_path),
                "error": None,
            }

            self._thread = threading.Thread(
                target=self._run_download,
                args=(url, dest_path),
                daemon=True,
                name="amezi-updater-download",
            )
            self._thread.start()
            return dict(self._status)

    def _run_download(self, url: str, dest_path: Path) -> None:
        part_path = dest_path.with_suffix(dest_path.suffix + ".part")
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": f"AMEZI-Lumina-Studio/{APP_VERSION}"},
            )
            with urllib.request.urlopen(req, timeout=30.0) as resp:
                total = int(resp.headers.get("Content-Length") or 0)
                with self._lock:
                    self._status["totalBytes"] = total

                downloaded = 0
                with open(part_path, "wb") as fp:
                    while True:
                        if self._cancel_event.is_set():
                            raise InterruptedError("Download cancelled by user.")
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        fp.write(chunk)
                        downloaded += len(chunk)
                        pct = (downloaded / total * 100.0) if total > 0 else 0.0
                        with self._lock:
                            self._status["downloadedBytes"] = downloaded
                            self._status["percent"] = round(min(100.0, pct), 1)

            os.replace(part_path, dest_path)
            with self._lock:
                self._status["status"] = "ready"
                self._status["percent"] = 100.0
                self._status["filePath"] = str(dest_path)
        except InterruptedError:
            try:
                if part_path.exists():
                    part_path.unlink()
            except OSError:
                pass
            with self._lock:
                self._status["status"] = "idle"
                self._status["percent"] = 0.0
                self._status["downloadedBytes"] = 0
                self._status["error"] = None
        except Exception as exc:
            try:
                if part_path.exists():
                    part_path.unlink()
            except OSError:
                pass
            with self._lock:
                self._status["status"] = "error"
                self._status["error"] = str(exc)

    def cancel(self) -> dict[str, Any]:
        self._cancel_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        return self.get_status()

    def launch_installer(self) -> dict[str, Any]:
        with self._lock:
            status = self._status["status"]
            file_path_str = self._status["filePath"]

        if status != "ready" or not file_path_str:
            raise ValueError("Installer is not downloaded yet.")

        exe_path = Path(file_path_str).resolve()
        allowed_dir = self._dir.resolve()
        if allowed_dir not in exe_path.parents or not exe_path.is_file() or exe_path.stat().st_size <= 0:
            raise ValueError("Downloaded installer file is invalid or missing.")

        if os.name == "nt":
            os.startfile(str(exe_path))  # type: ignore[attr-defined]
        else:
            subprocess.Popen([str(exe_path)], start_new_session=True)

        return {"launched": True, "filePath": str(exe_path), "timestamp": time.time()}


update_downloader = UpdateDownloader()
