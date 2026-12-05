"""Generate Android mipmap launcher icons for AMEZI Lumina Mobile from apps/desktop/public/logo.png."""

from pathlib import Path
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[3]
SRC_LOGO = REPO_ROOT / "apps" / "desktop" / "public" / "logo.png"
RES_DIR = REPO_ROOT / "apps" / "mobile" / "android" / "app" / "src" / "main" / "res"

SIZES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}


def make_round(img: Image.Image) -> Image.Image:
    size = img.size[0]
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, size - 1, size - 1), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def main() -> None:
    if not SRC_LOGO.exists():
        raise FileNotFoundError(f"Logo not found: {SRC_LOGO}")
    base = Image.open(SRC_LOGO).convert("RGBA")
    for folder, px in SIZES.items():
        target_dir = RES_DIR / folder
        target_dir.mkdir(parents=True, exist_ok=True)
        resized = base.resize((px, px), Image.Resampling.LANCZOS)
        resized.save(target_dir / "ic_launcher.png", format="PNG")
        resized.save(target_dir / "ic_launcher_foreground.png", format="PNG")
        make_round(resized).save(target_dir / "ic_launcher_round.png", format="PNG")
    print(f"Generated Android studio icons in {RES_DIR}")


if __name__ == "__main__":
    main()
