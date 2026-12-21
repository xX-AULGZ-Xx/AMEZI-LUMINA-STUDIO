"""Phase 32: Persisted Studio System Settings & Preferences (settings.json)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field


class StudioSettings(BaseModel):
    # 1. General & Studio Branding
    language: Literal["th", "en"] = "th"
    studioName: str = "AMEZI Lumina Studio"
    defaultCreator: str = ""
    defaultCopyright: str = ""
    defaultWatermarkText: str = "AMEZI Lumina Studio"
    confirmBeforeDelete: bool = True
    uiDensity: Literal["compact", "comfortable"] = "comfortable"
    accentColor: str = "#38bdf8"

    # 2. Performance & Preview
    rawPreviewMaxEdge: Literal[1280, 1600, 2048] = 2048
    precacheRadius: Literal[0, 1, 2] = 2
    autoAiPreview: bool = True
    autoRawCaptureSharpening: bool = True
    displayColorSpace: Literal["auto", "srgb", "display-p3"] = "auto"
    displayBitDepth: Literal["auto", "10bit", "8bit"] = "auto"

    # 3. Storage & Import/Export Defaults
    customCacheDir: str = ""
    diskCacheLimitGb: int = Field(default=10, ge=0, le=500)
    defaultExportDir: str = ""
    defaultImportMode: Literal["add", "copy", "move"] = "add"
    defaultOrganizeBy: Literal["flat", "date_ymd", "date_flat"] = "date_ymd"
    autoBuildRaw16AfterImport: bool = True
    rawDemosaicQuality: Literal["high", "fast"] = "high"
    defaultRawProfile: str = "pro_standard"
    defaultRawBaseCurve: Literal["film_standard", "film_high_contrast", "film_extra_shadow", "linear"] = "film_standard"
    cameraDefaultProfiles: dict[str, str] = Field(default_factory=dict)
    defaultRawHighlightMode: Literal["blend", "clip", "rebuild"] = "blend"
    defaultRawAutoCa: bool = True
    defaultRawHotPixelClean: bool = False
    defaultExportFormat: Literal["jpeg", "webp", "png", "png16", "tiff8", "tiff16"] = "jpeg"
    defaultExportQuality: int = Field(default=92, ge=60, le=100)
    defaultExportConcurrency: int = Field(default=3, ge=1, le=4)


def load_studio_settings(settings_path: Path) -> StudioSettings:
    if not settings_path.exists():
        return StudioSettings()
    try:
        raw = json.loads(settings_path.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return StudioSettings.model_validate(raw)
    except Exception:
        pass
    return StudioSettings()


def save_studio_settings(settings_path: Path, settings: StudioSettings) -> StudioSettings:
    settings_path.parent.mkdir(parents=True, exist_ok=True)
    settings_path.write_text(json.dumps(settings.model_dump(), indent=2), encoding="utf-8")
    return settings


def merge_and_save_studio_settings(settings_path: Path, patch: dict[str, Any]) -> StudioSettings:
    current = load_studio_settings(settings_path).model_dump()
    for k, v in (patch or {}).items():
        if k in current and v is not None:
            current[k] = v
    validated = StudioSettings.model_validate(current)
    return save_studio_settings(settings_path, validated)


def reset_studio_settings(settings_path: Path) -> StudioSettings:
    return save_studio_settings(settings_path, StudioSettings())
