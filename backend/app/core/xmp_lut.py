"""Adobe Lightroom .xmp / .lrtemplate Preset Importer & Exporter and .cube 3D LUT Parser."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

import numpy as np

from app.core.recipe import EditRecipe

CRS_NS = "http://ns.adobe.com/camera-raw-settings/1.0/"
RDF_NS = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _get_str(attrs: dict[str, str], key: str, default: str = "") -> str:
    for candidate in (f"{{{CRS_NS}}}{key}", f"crs:{key}", key):
        if candidate in attrs:
            return str(attrs[candidate]).strip()
    return default


def _get_float(attrs: dict[str, str], key: str, default: float = 0.0) -> float:
    raw = _get_str(attrs, key, "")
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _get_bool(attrs: dict[str, str], key: str, default: bool = False) -> bool:
    raw = _get_str(attrs, key, "").lower()
    if raw in ("true", "1", "yes"):
        return True
    if raw in ("false", "0", "no"):
        return False
    return default


def _normalize_curve_points(pts: list[list[float]]) -> list[list[float]]:
    """Normalize (0..255 or 0..1) curve points into sorted [[x, y], ...] in [0.0, 1.0]."""
    if len(pts) < 2:
        return [[0.0, 0.0], [1.0, 1.0]]
    max_val = max(max(p[0], p[1]) for p in pts)
    scale = 255.0 if max_val > 1.5 else 1.0
    norm: list[list[float]] = []
    for x, y in pts:
        nx = round(_clamp(x / scale, 0.0, 1.0), 4)
        ny = round(_clamp(y / scale, 0.0, 1.0), 4)
        norm.append([nx, ny])
    norm.sort(key=lambda p: p[0])
    # Deduplicate identical x coordinates
    dedup: list[list[float]] = []
    for pt in norm:
        if dedup and abs(dedup[-1][0] - pt[0]) < 1e-4:
            dedup[-1] = pt
        else:
            dedup.append(pt)
    if len(dedup) < 2:
        return [[0.0, 0.0], [1.0, 1.0]]
    return dedup


def _populate_recipe_from_attrs(
    attrs: dict[str, str],
    curves: dict[str, list[list[float]]],
) -> EditRecipe:
    recipe = EditRecipe()
    b = recipe.basic
    b.exposure = _clamp(_get_float(attrs, "Exposure2012", 0.0), -5.0, 5.0)
    b.contrast = _clamp(_get_float(attrs, "Contrast2012", 0.0), -100.0, 100.0)
    b.highlights = _clamp(_get_float(attrs, "Highlights2012", 0.0), -100.0, 100.0)
    b.shadows = _clamp(_get_float(attrs, "Shadows2012", 0.0), -100.0, 100.0)
    b.whites = _clamp(_get_float(attrs, "Whites2012", 0.0), -100.0, 100.0)
    b.blacks = _clamp(_get_float(attrs, "Blacks2012", 0.0), -100.0, 100.0)
    b.texture = _clamp(_get_float(attrs, "Texture", 0.0), -100.0, 100.0)
    b.clarity = _clamp(_get_float(attrs, "Clarity2012", 0.0), -100.0, 100.0)
    b.dehaze = _clamp(_get_float(attrs, "Dehaze", 0.0), -100.0, 100.0)
    b.vibrance = _clamp(_get_float(attrs, "Vibrance", 0.0), -100.0, 100.0)
    b.saturation = _clamp(_get_float(attrs, "Saturation", 0.0), -100.0, 100.0)

    # B&W / Grayscale detection
    if _get_bool(attrs, "ConvertToGrayscale", False) or _get_str(attrs, "Treatment").lower() in (
        "black & white",
        "black and white",
    ):
        b.saturation = -100.0

    # Relative temperature/tint mapping (fallback gently to absolute Kelvin if Incremental is absent)
    inc_temp_raw = _get_str(attrs, "IncrementalTemperature", "")
    inc_tint_raw = _get_str(attrs, "IncrementalTint", "")
    if inc_temp_raw:
        b.temperature = _clamp(_get_float(attrs, "IncrementalTemperature", 0.0), -100.0, 100.0)
    else:
        abs_temp = _get_float(attrs, "Temperature", 0.0)
        if abs_temp > 1000.0:
            b.temperature = _clamp((abs_temp - 5500.0) / 55.0, -100.0, 100.0)
    if inc_tint_raw:
        b.tint = _clamp(_get_float(attrs, "IncrementalTint", 0.0), -100.0, 100.0)
    else:
        abs_tint = _get_float(attrs, "Tint", 0.0)
        if abs(abs_tint) > 1e-4:
            b.tint = _clamp(abs_tint, -100.0, 100.0)

    # Tone Curves (PV2012 RGB + R/G/B, with legacy ToneCurve fallback)
    if "ToneCurvePV2012" in curves:
        recipe.toneCurve.rgb = _normalize_curve_points(curves["ToneCurvePV2012"])
    elif "ToneCurve" in curves:
        recipe.toneCurve.rgb = _normalize_curve_points(curves["ToneCurve"])
    if "ToneCurvePV2012Red" in curves:
        recipe.toneCurve.r = _normalize_curve_points(curves["ToneCurvePV2012Red"])
    if "ToneCurvePV2012Green" in curves:
        recipe.toneCurve.g = _normalize_curve_points(curves["ToneCurvePV2012Green"])
    if "ToneCurvePV2012Blue" in curves:
        recipe.toneCurve.b = _normalize_curve_points(curves["ToneCurvePV2012Blue"])

    # HSL 8-color channels
    color_map = [
        ("Red", "red"),
        ("Orange", "orange"),
        ("Yellow", "yellow"),
        ("Green", "green"),
        ("Aqua", "aqua"),
        ("Blue", "blue"),
        ("Purple", "purple"),
        ("Magenta", "magenta"),
    ]
    for xmp_name, field_name in color_map:
        setattr(recipe.hsl.hue, field_name, _clamp(_get_float(attrs, f"HueAdjustment{xmp_name}", 0.0), -100.0, 100.0))
        setattr(
            recipe.hsl.saturation,
            field_name,
            _clamp(_get_float(attrs, f"SaturationAdjustment{xmp_name}", 0.0), -100.0, 100.0),
        )
        setattr(
            recipe.hsl.luminance,
            field_name,
            _clamp(_get_float(attrs, f"LuminanceAdjustment{xmp_name}", 0.0), -100.0, 100.0),
        )

    # 3-Way + Global Color Grading & Split Toning
    cg = recipe.colorGrading
    cg.shadows.hue = _clamp(_get_float(attrs, "SplitToningShadowHue", 0.0), 0.0, 360.0)
    cg.shadows.sat = _clamp(_get_float(attrs, "SplitToningShadowSaturation", 0.0), 0.0, 100.0)
    cg.shadows.lum = _clamp(_get_float(attrs, "ColorGradeShadowLum", 0.0), -100.0, 100.0)
    cg.midtones.hue = _clamp(_get_float(attrs, "ColorGradeMidtoneHue", 0.0), 0.0, 360.0)
    cg.midtones.sat = _clamp(_get_float(attrs, "ColorGradeMidtoneSat", 0.0), 0.0, 100.0)
    cg.midtones.lum = _clamp(_get_float(attrs, "ColorGradeMidtoneLum", 0.0), -100.0, 100.0)
    cg.highlights.hue = _clamp(_get_float(attrs, "SplitToningHighlightHue", 0.0), 0.0, 360.0)
    cg.highlights.sat = _clamp(_get_float(attrs, "SplitToningHighlightSaturation", 0.0), 0.0, 100.0)
    cg.highlights.lum = _clamp(_get_float(attrs, "ColorGradeHighlightLum", 0.0), -100.0, 100.0)
    cg.globalWheel.hue = _clamp(_get_float(attrs, "ColorGradeGlobalHue", 0.0), 0.0, 360.0)
    cg.globalWheel.sat = _clamp(_get_float(attrs, "ColorGradeGlobalSat", 0.0), 0.0, 100.0)
    cg.globalWheel.lum = _clamp(_get_float(attrs, "ColorGradeGlobalLum", 0.0), -100.0, 100.0)
    cg.blending = _clamp(_get_float(attrs, "ColorGradeBlending", 50.0), 0.0, 100.0)
    cg.balance = _clamp(_get_float(attrs, "SplitToningBalance", 0.0), -100.0, 100.0)

    # Effects: Post-Crop Vignette & Film Grain
    fx = recipe.effects
    fx.vignetteAmount = _clamp(_get_float(attrs, "PostCropVignetteAmount", 0.0), -100.0, 100.0)
    fx.vignetteMidpoint = _clamp(_get_float(attrs, "PostCropVignetteMidpoint", 50.0), 0.0, 100.0)
    fx.vignetteRoundness = _clamp(_get_float(attrs, "PostCropVignetteRoundness", 0.0), -100.0, 100.0)
    fx.vignetteFeather = _clamp(_get_float(attrs, "PostCropVignetteFeather", 50.0), 0.0, 100.0)
    fx.grainAmount = _clamp(_get_float(attrs, "GrainAmount", 0.0), 0.0, 100.0)
    fx.grainSize = _clamp(_get_float(attrs, "GrainSize", 25.0), 0.0, 100.0)
    fx.grainRoughness = _clamp(_get_float(attrs, "GrainFrequency", 50.0), 0.0, 100.0)

    # Detail
    recipe.detail.sharpening = _clamp(_get_float(attrs, "Sharpness", 0.0), 0.0, 100.0)
    recipe.detail.noiseReduction = _clamp(_get_float(attrs, "LuminanceSmoothing", 0.0), 0.0, 100.0)
    recipe.detail.noiseReductionDetail = _clamp(_get_float(attrs, "LuminanceNoiseReductionDetail", 50.0), 0.0, 100.0)
    recipe.detail.colorNoiseReduction = _clamp(_get_float(attrs, "ColorNoiseReduction", 0.0), 0.0, 100.0)

    # Camera Calibration (Lightroom Process Version 5 / 6)
    cal = recipe.calibration
    cal.shadowsTint = _clamp(_get_float(attrs, "ShadowTint", 0.0), -100.0, 100.0)
    cal.redHue = _clamp(_get_float(attrs, "RedHue", 0.0), -100.0, 100.0)
    cal.redSat = _clamp(_get_float(attrs, "RedSaturation", 0.0), -100.0, 100.0)
    cal.greenHue = _clamp(_get_float(attrs, "GreenHue", 0.0), -100.0, 100.0)
    cal.greenSat = _clamp(_get_float(attrs, "GreenSaturation", 0.0), -100.0, 100.0)
    cal.blueHue = _clamp(_get_float(attrs, "BlueHue", 0.0), -100.0, 100.0)
    cal.blueSat = _clamp(_get_float(attrs, "BlueSaturation", 0.0), -100.0, 100.0)
    return recipe


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def parse_xmp_preset_with_meta(
    xmp_text: str,
    fallback_name: str,
    fallback_group: str = "Imported XMP",
) -> tuple[str, str, EditRecipe]:
    """
    Parse an Adobe Lightroom / Camera Raw .xmp preset XML string.
    Returns (preset_name, group_category, EditRecipe).
    """
    root = ET.fromstring(xmp_text)

    attrs: dict[str, str] = {}
    curves: dict[str, list[list[float]]] = {}
    xmp_name = ""
    xmp_group = ""

    curve_tags = {
        "ToneCurvePV2012",
        "ToneCurvePV2012Red",
        "ToneCurvePV2012Green",
        "ToneCurvePV2012Blue",
        "ToneCurve",
    }

    for elem in root.iter():
        for k, v in elem.attrib.items():
            if "camera-raw-settings" in k or k.startswith("crs:"):
                attrs[k] = v

        ltag = _local_tag(elem.tag)
        if ltag == "Name" and not xmp_name:
            for li in elem.iter():
                if _local_tag(li.tag) == "li" and li.text and li.text.strip():
                    xmp_name = li.text.strip()
                    break
        elif ltag == "Group" and not xmp_group:
            for li in elem.iter():
                if _local_tag(li.tag) == "li" and li.text and li.text.strip():
                    xmp_group = li.text.strip()
                    break
        elif ltag in curve_tags:
            pts: list[list[float]] = []
            for li in elem.iter():
                if _local_tag(li.tag) == "li" and li.text:
                    parts = [p.strip() for p in li.text.split(",")]
                    if len(parts) == 2:
                        try:
                            pts.append([float(parts[0]), float(parts[1])])
                        except ValueError:
                            pass
            if len(pts) >= 2:
                curves[ltag] = pts

    recipe = _populate_recipe_from_attrs(attrs, curves)
    final_name = xmp_name or fallback_name
    final_group = xmp_group or fallback_group
    return final_name, final_group, recipe


def parse_xmp_preset(xmp_path: Path) -> EditRecipe:
    """
    Parse an Adobe Lightroom / Camera Raw .xmp preset file into an EditRecipe.
    Maps Basic Tone/WB, Tone Curves, HSL, Color Grading, Calibration, Vignette/Grain, and Detail.
    """
    text = xmp_path.read_text(encoding="utf-8", errors="ignore")
    _, _, recipe = parse_xmp_preset_with_meta(text, fallback_name=xmp_path.stem)
    return recipe


def parse_lrtemplate_preset(
    text: str,
    fallback_name: str,
    fallback_group: str = "Imported Lightroom",
) -> tuple[str, str, EditRecipe]:
    """
    Parse a legacy Adobe Lightroom 4-7 .lrtemplate (Lua table) preset into (name, group, EditRecipe).
    """
    attrs: dict[str, str] = {}
    curves: dict[str, list[list[float]]] = {}

    # Extract title = "..."
    title_m = re.search(r'\btitle\s*=\s*"([^"]+)"', text)
    preset_name = title_m.group(1).strip() if title_m else fallback_name

    # Extract scalar key = number / boolean / quoted string
    for m in re.finditer(r'\b([A-Za-z0-9_]+)\s*=\s*(-?\d+(?:\.\d+)?|true|false|"[^"]*")', text):
        k, v = m.group(1), m.group(2).strip('"')
        attrs[k] = v

    # Extract Lua curve arrays: ToneCurvePV2012 = { 0, 0, 64, 52, 255, 255 }
    for tag in ("ToneCurvePV2012", "ToneCurvePV2012Red", "ToneCurvePV2012Green", "ToneCurvePV2012Blue", "ToneCurve"):
        cm = re.search(rf"\b{tag}\s*=\s*\{{([^}}]+)\}}", text, flags=re.DOTALL)
        if cm:
            nums = [float(x) for x in re.findall(r"-?\d+(?:\.\d+)?", cm.group(1))]
            if len(nums) >= 4 and len(nums) % 2 == 0:
                curves[tag] = [[nums[i], nums[i + 1]] for i in range(0, len(nums), 2)]

    recipe = _populate_recipe_from_attrs(attrs, curves)
    return preset_name, fallback_group, recipe


def export_recipe_to_xmp(
    name: str,
    recipe: EditRecipe,
    group: str = "AMEZI Lumina Studio",
) -> str:
    """Export an EditRecipe as a standards-compliant Adobe Lightroom / Camera Raw .xmp preset."""
    b = recipe.basic
    cg = recipe.colorGrading
    cal = recipe.calibration
    fx = recipe.effects
    det = recipe.detail
    is_bw = b.saturation <= -95.0

    attr_pairs: list[tuple[str, str]] = [
        ("crs:PresetType", "Normal"),
        ("crs:ProcessVersion", "15.4"),
        ("crs:Version", "15.4"),
        ("crs:Treatment", "Black & White" if is_bw else "Color"),
        ("crs:ConvertToGrayscale", "True" if is_bw else "False"),
        ("crs:IncrementalTemperature", f"{b.temperature:.0f}"),
        ("crs:IncrementalTint", f"{b.tint:.0f}"),
        ("crs:Exposure2012", f"{b.exposure:.2f}"),
        ("crs:Contrast2012", f"{b.contrast:.0f}"),
        ("crs:Highlights2012", f"{b.highlights:.0f}"),
        ("crs:Shadows2012", f"{b.shadows:.0f}"),
        ("crs:Whites2012", f"{b.whites:.0f}"),
        ("crs:Blacks2012", f"{b.blacks:.0f}"),
        ("crs:Texture", f"{b.texture:.0f}"),
        ("crs:Clarity2012", f"{b.clarity:.0f}"),
        ("crs:Dehaze", f"{b.dehaze:.0f}"),
        ("crs:Vibrance", f"{b.vibrance:.0f}"),
        ("crs:Saturation", f"{b.saturation:.0f}"),
        ("crs:Sharpness", f"{det.sharpening:.0f}"),
        ("crs:LuminanceSmoothing", f"{det.noiseReduction:.0f}"),
        ("crs:LuminanceNoiseReductionDetail", f"{det.noiseReductionDetail:.0f}"),
        ("crs:ColorNoiseReduction", f"{det.colorNoiseReduction:.0f}"),
        # Color Grading / Split Toning
        ("crs:SplitToningShadowHue", f"{cg.shadows.hue:.0f}"),
        ("crs:SplitToningShadowSaturation", f"{cg.shadows.sat:.0f}"),
        ("crs:ColorGradeShadowLum", f"{cg.shadows.lum:.0f}"),
        ("crs:ColorGradeMidtoneHue", f"{cg.midtones.hue:.0f}"),
        ("crs:ColorGradeMidtoneSat", f"{cg.midtones.sat:.0f}"),
        ("crs:ColorGradeMidtoneLum", f"{cg.midtones.lum:.0f}"),
        ("crs:SplitToningHighlightHue", f"{cg.highlights.hue:.0f}"),
        ("crs:SplitToningHighlightSaturation", f"{cg.highlights.sat:.0f}"),
        ("crs:ColorGradeHighlightLum", f"{cg.highlights.lum:.0f}"),
        ("crs:ColorGradeGlobalHue", f"{cg.globalWheel.hue:.0f}"),
        ("crs:ColorGradeGlobalSat", f"{cg.globalWheel.sat:.0f}"),
        ("crs:ColorGradeGlobalLum", f"{cg.globalWheel.lum:.0f}"),
        ("crs:ColorGradeBlending", f"{cg.blending:.0f}"),
        ("crs:SplitToningBalance", f"{cg.balance:.0f}"),
        # Camera Calibration
        ("crs:ShadowTint", f"{cal.shadowsTint:.0f}"),
        ("crs:RedHue", f"{cal.redHue:.0f}"),
        ("crs:RedSaturation", f"{cal.redSat:.0f}"),
        ("crs:GreenHue", f"{cal.greenHue:.0f}"),
        ("crs:GreenSaturation", f"{cal.greenSat:.0f}"),
        ("crs:BlueHue", f"{cal.blueHue:.0f}"),
        ("crs:BlueSaturation", f"{cal.blueSat:.0f}"),
        # Effects
        ("crs:PostCropVignetteAmount", f"{fx.vignetteAmount:.0f}"),
        ("crs:PostCropVignetteMidpoint", f"{fx.vignetteMidpoint:.0f}"),
        ("crs:PostCropVignetteRoundness", f"{fx.vignetteRoundness:.0f}"),
        ("crs:PostCropVignetteFeather", f"{fx.vignetteFeather:.0f}"),
        ("crs:GrainAmount", f"{fx.grainAmount:.0f}"),
        ("crs:GrainSize", f"{fx.grainSize:.0f}"),
        ("crs:GrainFrequency", f"{fx.grainRoughness:.0f}"),
        ("crs:HasSettings", "True"),
    ]

    for xmp_name, field_name in (
        ("Red", "red"),
        ("Orange", "orange"),
        ("Yellow", "yellow"),
        ("Green", "green"),
        ("Aqua", "aqua"),
        ("Blue", "blue"),
        ("Purple", "purple"),
        ("Magenta", "magenta"),
    ):
        attr_pairs.append((f"crs:HueAdjustment{xmp_name}", f"{getattr(recipe.hsl.hue, field_name):.0f}"))
        attr_pairs.append((f"crs:SaturationAdjustment{xmp_name}", f"{getattr(recipe.hsl.saturation, field_name):.0f}"))
        attr_pairs.append((f"crs:LuminanceAdjustment{xmp_name}", f"{getattr(recipe.hsl.luminance, field_name):.0f}"))

    def _curve_xml(tag: str, pts: list[list[float]]) -> str:
        lis = "\n".join(
            f"     <rdf:li>{int(round(_clamp(x, 0.0, 1.0) * 255))}, {int(round(_clamp(y, 0.0, 1.0) * 255))}</rdf:li>"
            for x, y in pts
        )
        return f"   <crs:{tag}>\n    <rdf:Seq>\n{lis}\n    </rdf:Seq>\n   </crs:{tag}>"

    # If user shaped Luma curve while RGB is identity, export Luma as ToneCurvePV2012 so Lightroom preserves the contrast!
    rgb_pts = recipe.toneCurve.rgb
    luma_pts = recipe.toneCurve.luma
    rgb_is_id = len(rgb_pts) == 2 and rgb_pts[0] == [0.0, 0.0] and rgb_pts[1] == [1.0, 1.0]
    export_master = luma_pts if (rgb_is_id and luma_pts) else rgb_pts

    attrs_str = "\n   ".join(f'{k}="{v}"' for k, v in attr_pairs)
    curves_xml = "\n".join(
        [
            _curve_xml("ToneCurvePV2012", export_master),
            _curve_xml("ToneCurvePV2012Red", recipe.toneCurve.r),
            _curve_xml("ToneCurvePV2012Green", recipe.toneCurve.g),
            _curve_xml("ToneCurvePV2012Blue", recipe.toneCurve.b),
        ]
    )

    safe_name = xml_escape(name.strip() or "AMEZI Preset")
    safe_group = xml_escape(group.strip() or "AMEZI Lumina Studio")

    return (
        '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="AMEZI Lumina Studio">\n'
        f' <rdf:RDF xmlns:rdf="{RDF_NS}">\n'
        f'  <rdf:Description rdf:about=""\n'
        f'   xmlns:crs="{CRS_NS}"\n'
        f"   {attrs_str}>\n"
        f"   <crs:Name>\n"
        f"    <rdf:Alt>\n"
        f'     <rdf:li xml:lang="x-default">{safe_name}</rdf:li>\n'
        f"    </rdf:Alt>\n"
        f"   </crs:Name>\n"
        f"   <crs:Group>\n"
        f"    <rdf:Alt>\n"
        f'     <rdf:li xml:lang="x-default">{safe_group}</rdf:li>\n'
        f"    </rdf:Alt>\n"
        f"   </crs:Group>\n"
        f"{curves_xml}\n"
        f"  </rdf:Description>\n"
        f" </rdf:RDF>\n"
        f"</x:xmpmeta>\n"
    )


def parse_cube_lut_full(
    cube_path: Path,
) -> tuple[int, np.ndarray, tuple[float, float, float], tuple[float, float, float]]:
    """
    Parse an Adobe/Iridas .cube 3D LUT file with full DOMAIN_MIN / DOMAIN_MAX support.
    Returns (lut_size, lut_table, domain_min, domain_max) where lut_table has shape (N, N, N, 3)
    float32 in [0, 1] indexed as [R, G, B].
    """
    size: int | None = None
    domain_min: tuple[float, float, float] = (0.0, 0.0, 0.0)
    domain_max: tuple[float, float, float] = (1.0, 1.0, 1.0)
    values: list[list[float]] = []

    with cube_path.open("r", encoding="utf-8", errors="ignore") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            upper = line.upper()
            if upper.startswith("TITLE"):
                continue
            if upper.startswith("DOMAIN_MIN"):
                parts = line.split()[1:4]
                if len(parts) == 3:
                    try:
                        domain_min = (float(parts[0]), float(parts[1]), float(parts[2]))
                    except ValueError:
                        pass
                continue
            if upper.startswith("DOMAIN_MAX"):
                parts = line.split()[1:4]
                if len(parts) == 3:
                    try:
                        domain_max = (float(parts[0]), float(parts[1]), float(parts[2]))
                    except ValueError:
                        pass
                continue
            if upper.startswith("LUT_3D_SIZE"):
                size = int(line.split()[-1])
                continue
            parts = line.split()
            if len(parts) == 3:
                try:
                    values.append([float(parts[0]), float(parts[1]), float(parts[2])])
                except ValueError:
                    continue

    if size is None or size < 2:
        raise ValueError(f"Invalid or missing LUT_3D_SIZE in {cube_path}")
    expected = size * size * size
    if len(values) != expected:
        raise ValueError(f"Expected {expected} LUT entries for size {size}, got {len(values)}")

    # .cube order: Red varies fastest, then Green, then Blue -> reshape (B, G, R, 3) then transpose to (R, G, B, 3)
    arr = np.asarray(values, dtype=np.float32).reshape((size, size, size, 3))
    table_rgb = np.transpose(arr, (2, 1, 0, 3)).copy()
    return size, np.clip(table_rgb, 0.0, 1.0), domain_min, domain_max


def parse_cube_lut(cube_path: Path) -> tuple[int, np.ndarray]:
    """Backward-compatible wrapper returning (lut_size, lut_table)."""
    size, table_rgb, _, _ = parse_cube_lut_full(cube_path)
    return size, table_rgb


def apply_3d_lut(
    img_rgb: np.ndarray,
    lut_table: np.ndarray,
    intensity: float = 1.0,
    domain_min: tuple[float, float, float] = (0.0, 0.0, 0.0),
    domain_max: tuple[float, float, float] = (1.0, 1.0, 1.0),
) -> np.ndarray:
    """
    Cinema-grade vectorized Tetrahedral Interpolation of a (N, N, N, 3) 3D LUT onto an RGB float32 image.
    Supports custom DOMAIN_MIN / DOMAIN_MAX and eliminates skin-tone banding vs. trilinear.
    """
    if intensity <= 0.0:
        return img_rgb
    n = lut_table.shape[0]
    dmin = np.array(domain_min, dtype=np.float32)
    dspan = np.maximum(np.array(domain_max, dtype=np.float32) - dmin, 1e-4)
    norm = np.clip((img_rgb - dmin) / dspan, 0.0, 1.0)
    scaled = norm * (n - 1)
    idx0 = np.floor(scaled).astype(np.int32)
    idx1 = np.minimum(idx0 + 1, n - 1)
    frac = scaled - idx0

    r0, g0, b0 = idx0[..., 0], idx0[..., 1], idx0[..., 2]
    r1, g1, b1 = idx1[..., 0], idx1[..., 1], idx1[..., 2]
    dr, dg, db = frac[..., 0:1], frac[..., 1:2], frac[..., 2:3]

    c000 = lut_table[r0, g0, b0]
    c100 = lut_table[r1, g0, b0]
    c010 = lut_table[r0, g1, b0]
    c110 = lut_table[r1, g1, b0]
    c001 = lut_table[r0, g0, b1]
    c101 = lut_table[r1, g0, b1]
    c011 = lut_table[r0, g1, b1]
    c111 = lut_table[r1, g1, b1]

    # 6 Tetrahedral simplexes covering the unit cube
    m1 = (dr >= dg) & (dg >= db)
    m2 = (dr >= db) & (db > dg)
    m3 = (db > dr) & (dr >= dg)
    m4 = (dg > dr) & (dr >= db)
    m5 = (dg >= db) & (db > dr)

    t1 = c000 + (c100 - c000) * dr + (c110 - c100) * dg + (c111 - c110) * db
    t2 = c000 + (c100 - c000) * dr + (c101 - c100) * db + (c111 - c101) * dg
    t3 = c000 + (c001 - c000) * db + (c101 - c001) * dr + (c111 - c101) * dg
    t4 = c000 + (c010 - c000) * dg + (c110 - c010) * dr + (c111 - c110) * db
    t5 = c000 + (c010 - c000) * dg + (c011 - c010) * db + (c111 - c011) * dr
    t6 = c000 + (c001 - c000) * db + (c011 - c001) * dg + (c111 - c011) * dr

    mapped = np.where(
        m1,
        t1,
        np.where(m2, t2, np.where(m3, t3, np.where(m4, t4, np.where(m5, t5, t6)))),
    )

    return np.clip(img_rgb * (1.0 - intensity) + mapped * intensity, 0.0, 1.0)


def generate_cube_lut_from_recipe(name: str, recipe: EditRecipe, size: int = 33) -> str:
    """
    Evaluate the current Develop color pipeline on a (size x size x size) identity lattice
    and serialize a standard Adobe/Iridas .cube 3D LUT ready for DaVinci Resolve & cameras.
    """
    from app.pipeline.base import PipelineContext
    from app.pipeline.color_tone import ColorToneStage

    n = max(9, min(65, int(size)))
    grid = np.linspace(0.0, 1.0, n, dtype=np.float32)
    # Build (B, G, R, 3) so flattening produces R-fastest standard .cube ordering
    bb, gg, rr = np.meshgrid(grid, grid, grid, indexing="ij")
    lattice = np.stack([rr, gg, bb], axis=-1).reshape((n * n, n, 3)).astype(np.float32)

    # Strip purely spatial / optical effects so the exported 3D LUT is a clean color transform
    clean = recipe.model_copy(deep=True)
    clean.raw.profile = "neutral"
    clean.raw.profileAmount = 0.0
    clean.basic.clarity = 0.0
    clean.basic.texture = 0.0
    clean.detail.sharpening = 0.0
    clean.detail.noiseReduction = 0.0
    clean.detail.colorNoiseReduction = 0.0
    clean.effects.vignetteAmount = 0.0
    clean.effects.grainAmount = 0.0
    clean.effects.glowAmount = 0.0
    clean.effects.halationAmount = 0.0
    clean.effects.flareAmount = 0.0

    graded = ColorToneStage().run(lattice, clean, PipelineContext())
    flat = np.clip(graded.reshape((-1, 3)), 0.0, 1.0)

    safe_title = (name or "AMEZI Lumina Grade").replace('"', "'").strip()
    lines = [
        "# Generated by AMEZI Lumina Studio",
        f'TITLE "{safe_title}"',
        f"LUT_3D_SIZE {n}",
        "DOMAIN_MIN 0.000000 0.000000 0.000000",
        "DOMAIN_MAX 1.000000 1.000000 1.000000",
        "",
    ]
    lines.extend(f"{r:.6f} {g:.6f} {b:.6f}" for r, g, b in flat.tolist())
    return "\n".join(lines) + "\n"
