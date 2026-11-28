"""Generate transparent multi-resolution Windows .ico and web PNG icons from AMEZI logo."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT_DIR = Path(__file__).resolve().parent.parent
ASSET_SRC = Path(__file__).resolve().parent / "assets" / "amezi_logo_source.jpg"


def _make_transparent_rounded_logo(src_path: Path, size: int = 512) -> Image.Image:
    """
    Load the source logo, crop square, remove outer white corners via supersampled
    anti-aliased rounded-square alpha mask + outer flood-fill white cleanup.
    """
    with Image.open(src_path) as raw:
        rgb = raw.convert("RGB")
        w, h = rgb.size
        side = min(w, h)
        left = (w - side) // 2
        top = (h - side) // 2
        sq = rgb.crop((left, top, left + side, top + side)).resize(
            (size, size), Image.Resampling.LANCZOS
        )

    # 1. Supersampled (4x) smooth rounded-square alpha mask matching the dark tile corner radius (~19%)
    ss = size * 4
    mask_ss = Image.new("L", (ss, ss), 0)
    draw = ImageDraw.Draw(mask_ss)
    pad = int(round(ss * 0.008))
    radius = int(round(ss * 0.195))
    draw.rounded_rectangle([pad, pad, ss - pad, ss - pad], radius=radius, fill=255)
    alpha = mask_ss.resize((size, size), Image.Resampling.LANCZOS)

    rgba = sq.convert("RGBA")
    arr = np.asarray(rgba, dtype=np.uint8).copy()
    alpha_arr = np.asarray(alpha, dtype=np.uint8).copy()

    # 2. Clean any residual bright-white corner fringe outside the dark tile
    yy, xx = np.mgrid[0:size, 0:size]
    near_corner = (
        ((xx < size * 0.22) | (xx > size * 0.78))
        & ((yy < size * 0.22) | (yy > size * 0.78))
    )
    is_white_bg = (arr[..., 0] > 180) & (arr[..., 1] > 180) & (arr[..., 2] > 180)
    alpha_arr[near_corner & is_white_bg] = 0

    arr[..., 3] = alpha_arr
    return Image.fromarray(arr, mode="RGBA")


def build_icon(out_path: Path) -> None:
    if not ASSET_SRC.exists():
        raise FileNotFoundError(f"Logo source image not found at {ASSET_SRC}")

    logo_512 = _make_transparent_rounded_logo(ASSET_SRC, size=512)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    logo_512.save(out_path, format="ICO", sizes=ico_sizes)
    print(f"Generated Windows ICO: {out_path}")

    # Also export crisp web favicon.ico & 256x256 transparent logo.png for Topbar & browser tab
    public_dir = ROOT_DIR / "apps" / "desktop" / "public"
    public_dir.mkdir(parents=True, exist_ok=True)
    logo_256 = logo_512.resize((256, 256), Image.Resampling.LANCZOS)
    logo_256.save(public_dir / "logo.png", format="PNG", optimize=True)
    logo_512.save(public_dir / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
    print(f"Generated Web icons: {public_dir / 'logo.png'} & {public_dir / 'favicon.ico'}")


if __name__ == "__main__":
    build_icon(Path(__file__).resolve().parent / "amezi_lumina.ico")
