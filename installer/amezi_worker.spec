# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for AMEZI Lumina Studio Headless FastAPI Sidecar (`amezi_worker.exe`).
Strips pywebview, pythonnet, and clr_loader completely for fast startup & minimal footprint.
"""

from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules

SPEC_DIR = Path(SPECPATH).resolve()
REPO_ROOT = SPEC_DIR.parent
BACKEND_DIR = REPO_ROOT / "backend"
FRONTEND_DIST = REPO_ROOT / "apps" / "desktop" / "dist"
ICON_PATH = SPEC_DIR / "amezi_lumina.ico"

BUNDLED_FONTS_DIR = BACKEND_DIR / "assets" / "fonts"

datas = [
    (str(FRONTEND_DIST), "frontend_dist"),
]
if BUNDLED_FONTS_DIR.exists():
    datas.append((str(BUNDLED_FONTS_DIR), "assets/fonts"))
binaries = []
hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.websockets_impl",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "multipart",
    "python_multipart",
]

for pkg in ("onnxruntime", "rawpy"):
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception:
        pass

hiddenimports += collect_submodules("app")

block_cipher = None

a = Analysis(
    [str(BACKEND_DIR / "worker_entrypoint.py")],
    pathex=[str(BACKEND_DIR)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "pytest",
        "pytest_asyncio",
        "tkinter",
        "matplotlib",
        "IPython",
        "webview",
        "clr_loader",
        "pythonnet",
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="amezi_worker",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    icon=str(ICON_PATH) if ICON_PATH.exists() else None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="amezi_worker",
)
