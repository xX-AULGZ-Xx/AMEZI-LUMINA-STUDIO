"""Phase 44: Hybrid Windows Camera Bridge (USB WPD/MTP Discovery & Shot Pull + digiCamControl Remote Control)."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

# USB Vendor IDs for major DSLR / Mirrorless camera manufacturers
CAMERA_VID_BRANDS: dict[str, str] = {
    "04A9": "Canon",
    "054C": "Sony",
    "04B0": "Nikon",
    "04CB": "Fujifilm",
    "04DA": "Panasonic",
    "07B4": "Olympus / OM System",
    "1A98": "Leica",
    "0A17": "Pentax / Ricoh",
    "04B8": "Epson",
    "1FC9": "Sigma",
    "2432": "Hasselblad",
}

CAMERA_NAME_HINTS = (
    "canon",
    "eos",
    "sony",
    "ilce",
    "dsc-",
    "zv-",
    "fx3",
    "fx30",
    "nikon",
    "fuji",
    "x-t",
    "x-h",
    "x-s",
    "gfx",
    "lumix",
    "panasonic",
    "olympus",
    "om-",
    "leica",
    "pentax",
    "ricoh",
    "hasselblad",
    "camera",
    "digital",
)

_SUBPROCESS_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0


def _infer_brand(friendly_name: str, instance_id: str) -> str | None:
    upper_id = instance_id.upper()
    for vid, brand in CAMERA_VID_BRANDS.items():
        if f"VID_{vid}" in upper_id:
            return brand
    low_name = friendly_name.lower()
    if "canon" in low_name or "eos" in low_name:
        return "Canon"
    if "sony" in low_name or "ilce" in low_name or "zv-" in low_name:
        return "Sony"
    if "nikon" in low_name:
        return "Nikon"
    if "fuji" in low_name or "gfx" in low_name:
        return "Fujifilm"
    if "lumix" in low_name or "panasonic" in low_name:
        return "Panasonic"
    if "olympus" in low_name or "om-" in low_name:
        return "Olympus / OM System"
    if "leica" in low_name:
        return "Leica"
    return None


def detect_connected_cameras() -> list[dict[str, Any]]:
    """
    Detect connected DSLR/Mirrorless cameras on Windows via PnP (WPD/Image classes)
    using USB VID matching and camera model heuristics. Safe & fast (< 600ms).
    """
    if sys.platform != "win32":
        return []

    ps_script = (
        "$devs = Get-PnpDevice -Class WPD,Image -Status OK -ErrorAction SilentlyContinue | "
        "Select-Object FriendlyName, Class, InstanceId; "
        "if ($null -eq $devs) { '[]' } else { $devs | ConvertTo-Json -Compress }"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=_SUBPROCESS_FLAGS,
        )
        raw = (proc.stdout or "").strip()
        if not raw:
            return []
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            parsed = [parsed]
        if not isinstance(parsed, list):
            return []
    except Exception:
        return []

    cameras: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for dev in parsed:
        if not isinstance(dev, dict):
            continue
        name = str(dev.get("FriendlyName") or "").strip()
        cls = str(dev.get("Class") or "").strip()
        inst = str(dev.get("InstanceId") or "").strip()
        if not name or inst in seen_ids:
            continue
        brand = _infer_brand(name, inst)
        low_name = name.lower()
        # Filter out non-camera WPD drives/phones unless VID or camera hint matches
        if brand is None and not any(h in low_name for h in CAMERA_NAME_HINTS):
            continue
        seen_ids.add(inst)
        cameras.append(
            {
                "id": inst,
                "name": name,
                "brand": brand or "Camera",
                "connection": "wpd" if cls.upper() == "WPD" else "image",
                "instanceId": inst,
            }
        )
    return cameras


def detect_digicamcontrol(custom_dir: str | None = None) -> dict[str, Any]:
    """Locate free/open-source digiCamControl CLI executables on Windows."""
    candidates: list[Path] = []
    if custom_dir and custom_dir.strip():
        candidates.append(Path(custom_dir.strip()))
    candidates.extend(
        [
            Path(r"C:\Program Files (x86)\digiCamControl"),
            Path(r"C:\Program Files\digiCamControl"),
            Path.home() / "AppData" / "Local" / "digiCamControl",
        ]
    )

    cmd_path: str | None = shutil.which("CameraControlCmd.exe")
    remote_path: str | None = shutil.which("CameraControlRemoteCmd.exe")

    for base in candidates:
        if not base.exists():
            continue
        c1 = base / "CameraControlCmd.exe"
        c2 = base / "CameraControlRemoteCmd.exe"
        if cmd_path is None and c1.exists():
            cmd_path = str(c1.resolve())
        if remote_path is None and c2.exists():
            remote_path = str(c2.resolve())

    return {
        "installed": bool(cmd_path or remote_path),
        "cmdPath": cmd_path,
        "remoteCmdPath": remote_path,
        "downloadUrl": "https://digicamcontrol.com/download",
    }


def pull_new_wpd_shots(
    device_name: str,
    dest_folder: Path,
    seen_names: set[str],
    allowed_exts: set[str] | None = None,
) -> list[Path]:
    """
    Pull newly captured image files from a connected Windows WPD/MTP camera's DCIM storage
    directly into `dest_folder` using Windows Shell.Application COM (zero extra software!).
    Returns list of newly copied local file paths.
    """
    if sys.platform != "win32" or not device_name:
        return []

    dest_folder.mkdir(parents=True, exist_ok=True)
    exts = allowed_exts or {
        ".cr2", ".cr3", ".nef", ".arw", ".dng", ".raf", ".orf", ".rw2", ".pef",
        ".jpg", ".jpeg", ".png", ".tif", ".tiff",
    }
    ext_csv = ",".join(sorted(exts))
    seen_json = json.dumps(sorted(seen_names))
    safe_dev = device_name.replace("'", "''")
    safe_dest = str(dest_folder.resolve()).replace("'", "''")

    ps_script = f"""
$ErrorActionPreference = 'SilentlyContinue'
$shell = New-Object -ComObject Shell.Application
$computer = $shell.NameSpace(17)
$devItem = $null
foreach ($item in $computer.Items()) {{
  if ($item.Name -eq '{safe_dev}' -or $item.Name -like '*{safe_dev}*') {{
    $devItem = $item
    break
  }}
}}
if ($null -eq $devItem) {{ Write-Output '[]'; exit 0 }}
$destNs = $shell.NameSpace('{safe_dest}')
$seen = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach ($s in (ConvertFrom-Json '{seen_json.replace("'", "''")}')) {{ [void]$seen.Add([string]$s) }}
$allowed = '{ext_csv}'.Split(',')
$copied = New-Object System.Collections.ArrayList

function Scan-WpdFolder($folder, $depth) {{
  if ($null -eq $folder -or $depth -gt 4) {{ return }}
  foreach ($it in $folder.Items()) {{
    if ($it.IsFolder) {{
      Scan-WpdFolder $it.GetFolder() ($depth + 1)
    }} else {{
      $fname = [string]$it.Name
      $ext = [System.IO.Path]::GetExtension($fname).ToLowerInvariant()
      if ($ext -and ($allowed -contains $ext) -and (-not $seen.Contains($fname))) {{
        $targetPath = Join-Path '{safe_dest}' $fname
        if (-not (Test-Path $targetPath)) {{
          $destNs.CopyHere($it, 20)
        }}
        if (Test-Path $targetPath) {{
          [void]$copied.Add($fname)
        }}
      }}
    }}
  }}
}}

Scan-WpdFolder $devItem.GetFolder() 0
if ($copied.Count -eq 0) {{ '[]' }} else {{ $copied | ConvertTo-Json -Compress }}
"""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=15,
            creationflags=_SUBPROCESS_FLAGS,
        )
        raw = (proc.stdout or "").strip()
        if not raw:
            return []
        names = json.loads(raw)
        if isinstance(names, str):
            names = [names]
        if not isinstance(names, list):
            return []
        out_paths: list[Path] = []
        for fn in names:
            fname = str(fn).strip()
            if not fname:
                continue
            seen_names.add(fname)
            local_p = dest_folder / fname
            if local_p.exists() and local_p.is_file():
                out_paths.append(local_p)
        return out_paths
    except Exception:
        return []


def snapshot_wpd_existing_names(device_name: str) -> set[str]:
    """Return filenames currently on a connected WPD camera so only NEW shots are pulled."""
    if sys.platform != "win32" or not device_name:
        return set()
    safe_dev = device_name.replace("'", "''")
    ps_script = f"""
$ErrorActionPreference = 'SilentlyContinue'
$shell = New-Object -ComObject Shell.Application
$computer = $shell.NameSpace(17)
$devItem = $null
foreach ($item in $computer.Items()) {{
  if ($item.Name -eq '{safe_dev}' -or $item.Name -like '*{safe_dev}*') {{
    $devItem = $item
    break
  }}
}}
if ($null -eq $devItem) {{ Write-Output '[]'; exit 0 }}
$names = New-Object System.Collections.ArrayList
function List-Wpd($folder, $depth) {{
  if ($null -eq $folder -or $depth -gt 4) {{ return }}
  foreach ($it in $folder.Items()) {{
    if ($it.IsFolder) {{ List-Wpd $it.GetFolder() ($depth + 1) }}
    else {{ [void]$names.Add([string]$it.Name) }}
  }}
}}
List-Wpd $devItem.GetFolder() 0
if ($names.Count -eq 0) {{ '[]' }} else {{ $names | ConvertTo-Json -Compress }}
"""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=12,
            creationflags=_SUBPROCESS_FLAGS,
        )
        raw = (proc.stdout or "").strip()
        if not raw:
            return set()
        parsed = json.loads(raw)
        if isinstance(parsed, str):
            return {parsed}
        if isinstance(parsed, list):
            return {str(x) for x in parsed if x}
    except Exception:
        pass
    return set()


def trigger_remote_capture(
    dest_folder: Path,
    *,
    cmd_path: str | None = None,
    remote_cmd_path: str | None = None,
) -> dict[str, Any]:
    """Trigger a remote camera shutter capture via digiCamControl CLI."""
    dcc = detect_digicamcontrol()
    remote_exe = remote_cmd_path or dcc.get("remoteCmdPath")
    cmd_exe = cmd_path or dcc.get("cmdPath")
    if not remote_exe and not cmd_exe:
        raise RuntimeError(
            "digiCamControl is not installed. Install free open-source digiCamControl "
            "or use Direct USB (WPD/MTP) / Watched Folder mode."
        )

    dest_folder.mkdir(parents=True, exist_ok=True)
    # Prefer CameraControlRemoteCmd.exe when digiCamControl GUI is already running (instant <200ms!)
    if remote_exe and Path(remote_exe).exists():
        try:
            proc = subprocess.run(
                [remote_exe, "/c", "capture"],
                capture_output=True,
                text=True,
                timeout=12,
                creationflags=_SUBPROCESS_FLAGS,
            )
            if proc.returncode == 0 and "error" not in (proc.stdout + proc.stderr).lower():
                return {"ok": True, "engine": "CameraControlRemoteCmd", "output": proc.stdout.strip()}
        except Exception:
            pass

    if cmd_exe and Path(cmd_exe).exists():
        proc = subprocess.run(
            [cmd_exe, "/folder", str(dest_folder.resolve()), "/capture"],
            capture_output=True,
            text=True,
            timeout=20,
            creationflags=_SUBPROCESS_FLAGS,
        )
        if proc.returncode != 0:
            raise RuntimeError(
                (proc.stderr or proc.stdout or f"CameraControlCmd exited with code {proc.returncode}").strip()
            )
        return {"ok": True, "engine": "CameraControlCmd", "output": proc.stdout.strip()}

    raise RuntimeError("No working digiCamControl executable found.")


def _run_remote_cmd(remote_exe: str, args: list[str]) -> str:
    proc = subprocess.run(
        [remote_exe, *args],
        capture_output=True,
        text=True,
        timeout=5,
        creationflags=_SUBPROCESS_FLAGS,
    )
    if proc.returncode != 0:
        raise RuntimeError((proc.stderr or proc.stdout or "Remote command failed").strip())
    return (proc.stdout or "").strip()


def get_camera_properties(remote_cmd_path: str | None = None) -> dict[str, Any]:
    """Read live ISO, Aperture, Shutter Speed, WB from running digiCamControl instance."""
    dcc = detect_digicamcontrol()
    remote_exe = remote_cmd_path or dcc.get("remoteCmdPath")
    if not remote_exe or not Path(remote_exe).exists():
        return {"connected": False, "props": {}}

    props: dict[str, str] = {}
    for key in ("iso", "aperture", "shutter", "wb", "ec"):
        try:
            val = _run_remote_cmd(remote_exe, ["/c", "get", key])
            # Parse lines like ":;response:100" or plain value
            clean = val.splitlines()[-1].strip() if val else ""
            if ":" in clean and clean.startswith(":;"):
                clean = clean.split(":", 2)[-1].strip()
            if clean and "error" not in clean.lower():
                props[key] = clean
        except Exception:
            continue
    return {"connected": len(props) > 0, "props": props}


def set_camera_property(
    prop: str,
    value: str,
    remote_cmd_path: str | None = None,
) -> dict[str, Any]:
    """Set a live camera property (iso, aperture, shutter, wb, ec) via digiCamControl."""
    allowed = {"iso", "aperture", "shutter", "wb", "ec"}
    key = prop.strip().lower()
    if key not in allowed:
        raise ValueError(f"Unsupported camera property: {prop}")
    dcc = detect_digicamcontrol()
    remote_exe = remote_cmd_path or dcc.get("remoteCmdPath")
    if not remote_exe or not Path(remote_exe).exists():
        raise RuntimeError("digiCamControl Remote CLI not found.")
    out = _run_remote_cmd(remote_exe, ["/c", "set", key, value.strip()])
    return {"ok": True, "prop": key, "value": value.strip(), "output": out}
