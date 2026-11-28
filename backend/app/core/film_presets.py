"""Curated Built-in Film Simulation Presets (Fujifilm, Kodak, Cinema, B&W) for AMEZI Lumina Studio."""

from __future__ import annotations

from typing import Any

from app.core.recipe import EditRecipe


def _mk_preset(
    preset_id: str,
    name: str,
    category: str,
    configure_fn,
    swatch: list[str] | None = None,
) -> dict[str, Any]:
    r = EditRecipe()
    configure_fn(r)
    return {
        "id": preset_id,
        "name": name,
        "category": category,
        "swatch": swatch or ["#374151", "#9ca3af", "#f3f4f6"],
        "recipe": r.model_dump(),
    }


def _fuji_classic_chrome(r: EditRecipe) -> None:
    r.basic.temperature = 4.0
    r.basic.contrast = 12.0
    r.basic.highlights = -18.0
    r.basic.shadows = 10.0
    r.basic.whites = -6.0
    r.basic.clarity = 8.0
    r.basic.vibrance = -12.0
    r.basic.saturation = -14.0
    r.toneCurve.luma = [[0.0, 0.03], [0.24, 0.20], [0.76, 0.80], [1.0, 0.97]]
    r.hsl.saturation.red = -18.0
    r.hsl.saturation.orange = -10.0
    r.hsl.saturation.green = -24.0
    r.hsl.saturation.blue = -12.0
    r.hsl.hue.blue = -14.0
    r.hsl.luminance.blue = -12.0
    r.calibration.blueHue = -22.0
    r.calibration.redHue = 8.0
    r.calibration.greenSat = -14.0
    r.colorGrading.shadows.hue = 195.0
    r.colorGrading.shadows.sat = 10.0
    r.colorGrading.highlights.hue = 44.0
    r.colorGrading.highlights.sat = 9.0
    r.effects.grainAmount = 16.0
    r.effects.grainSize = 22.0
    r.effects.vignetteAmount = -10.0


def _fuji_classic_neg(r: EditRecipe) -> None:
    r.basic.temperature = 6.0
    r.basic.contrast = 18.0
    r.basic.highlights = -14.0
    r.basic.shadows = -8.0
    r.basic.vibrance = -8.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.05], [0.22, 0.16], [0.78, 0.84], [1.0, 0.97]]
    r.hsl.hue.red = 10.0
    r.hsl.hue.orange = -6.0
    r.hsl.hue.green = 16.0
    r.hsl.saturation.green = -20.0
    r.hsl.saturation.blue = -16.0
    r.calibration.shadowsTint = -14.0
    r.calibration.redHue = 14.0
    r.calibration.redSat = 10.0
    r.calibration.greenHue = 12.0
    r.calibration.blueHue = -18.0
    r.colorGrading.shadows.hue = 165.0
    r.colorGrading.shadows.sat = 14.0
    r.colorGrading.highlights.hue = 36.0
    r.colorGrading.highlights.sat = 12.0
    r.effects.grainAmount = 20.0
    r.effects.grainSize = 26.0
    r.effects.vignetteAmount = -12.0


def _fuji_provia_100f(r: EditRecipe) -> None:
    r.basic.contrast = 8.0
    r.basic.highlights = -8.0
    r.basic.shadows = 6.0
    r.basic.clarity = 6.0
    r.basic.vibrance = 12.0
    r.basic.saturation = 4.0
    r.toneCurve.luma = [[0.0, 0.0], [0.25, 0.22], [0.75, 0.78], [1.0, 1.0]]
    r.hsl.luminance.orange = 6.0
    r.hsl.saturation.blue = 8.0
    r.hsl.saturation.green = 6.0
    r.calibration.redHue = 4.0
    r.calibration.blueHue = -6.0
    r.calibration.blueSat = 8.0
    r.effects.grainAmount = 8.0
    r.effects.grainSize = 18.0


def _fuji_nostalgic_neg(r: EditRecipe) -> None:
    r.basic.temperature = 14.0
    r.basic.tint = 4.0
    r.basic.contrast = 6.0
    r.basic.highlights = -22.0
    r.basic.shadows = 16.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -6.0
    r.toneCurve.luma = [[0.0, 0.06], [0.24, 0.21], [0.76, 0.79], [1.0, 0.95]]
    r.hsl.hue.red = 12.0
    r.hsl.hue.yellow = -14.0
    r.hsl.saturation.yellow = -12.0
    r.hsl.saturation.blue = -18.0
    r.calibration.redHue = 16.0
    r.calibration.greenHue = -10.0
    r.calibration.blueHue = -20.0
    r.colorGrading.shadows.hue = 188.0
    r.colorGrading.shadows.sat = 12.0
    r.colorGrading.highlights.hue = 40.0
    r.colorGrading.highlights.sat = 22.0
    r.colorGrading.blending = 65.0
    r.effects.glowAmount = 18.0
    r.effects.glowRadius = 48.0
    r.effects.glowThreshold = 68.0
    r.effects.grainAmount = 18.0
    r.effects.grainSize = 24.0


def _kodak_portra_400(r: EditRecipe) -> None:
    r.basic.temperature = 8.0
    r.basic.tint = 3.0
    r.basic.contrast = -4.0
    r.basic.highlights = -24.0
    r.basic.shadows = 22.0
    r.basic.whites = 6.0
    r.basic.blacks = 8.0
    r.basic.vibrance = 10.0
    r.basic.saturation = -4.0
    r.toneCurve.luma = [[0.0, 0.04], [0.25, 0.24], [0.76, 0.80], [1.0, 0.97]]
    r.hsl.hue.orange = 4.0
    r.hsl.luminance.orange = 10.0
    r.hsl.saturation.orange = -4.0
    r.hsl.hue.green = -12.0
    r.hsl.saturation.green = -14.0
    r.hsl.saturation.blue = -10.0
    r.calibration.redHue = 12.0
    r.calibration.redSat = 6.0
    r.calibration.greenHue = 8.0
    r.calibration.blueHue = -12.0
    r.colorGrading.shadows.hue = 190.0
    r.colorGrading.shadows.sat = 6.0
    r.colorGrading.highlights.hue = 42.0
    r.colorGrading.highlights.sat = 10.0
    r.effects.grainAmount = 16.0
    r.effects.grainSize = 22.0


def _kodak_gold_200(r: EditRecipe) -> None:
    r.basic.temperature = 14.0
    r.basic.contrast = 10.0
    r.basic.highlights = -16.0
    r.basic.shadows = 14.0
    r.basic.vibrance = 14.0
    r.basic.saturation = 4.0
    r.toneCurve.luma = [[0.0, 0.04], [0.24, 0.21], [0.76, 0.80], [1.0, 0.96]]
    r.hsl.hue.yellow = -10.0
    r.hsl.saturation.yellow = 14.0
    r.hsl.hue.green = -18.0
    r.hsl.saturation.green = -10.0
    r.hsl.luminance.orange = 6.0
    r.calibration.redHue = 10.0
    r.calibration.greenHue = -14.0
    r.calibration.blueHue = -16.0
    r.colorGrading.highlights.hue = 45.0
    r.colorGrading.highlights.sat = 18.0
    r.colorGrading.shadows.hue = 210.0
    r.colorGrading.shadows.sat = 8.0
    r.effects.grainAmount = 22.0
    r.effects.grainSize = 26.0
    r.effects.vignetteAmount = -8.0


def _kodak_ektar_100(r: EditRecipe) -> None:
    r.basic.temperature = 4.0
    r.basic.contrast = 18.0
    r.basic.highlights = -10.0
    r.basic.shadows = -6.0
    r.basic.clarity = 10.0
    r.basic.vibrance = 22.0
    r.basic.saturation = 10.0
    r.toneCurve.luma = [[0.0, 0.0], [0.22, 0.17], [0.78, 0.84], [1.0, 1.0]]
    r.hsl.saturation.red = 14.0
    r.hsl.saturation.blue = 14.0
    r.hsl.luminance.blue = -14.0
    r.calibration.redSat = 18.0
    r.calibration.blueSat = 16.0
    r.calibration.blueHue = -10.0
    r.effects.grainAmount = 10.0
    r.effects.grainSize = 18.0


def _cinestill_800t(r: EditRecipe) -> None:
    r.basic.temperature = -16.0
    r.basic.tint = -4.0
    r.basic.contrast = 14.0
    r.basic.highlights = -12.0
    r.basic.shadows = 12.0
    r.basic.vibrance = 8.0
    r.toneCurve.luma = [[0.0, 0.04], [0.23, 0.19], [0.77, 0.82], [1.0, 0.97]]
    r.hsl.hue.blue = -16.0
    r.hsl.saturation.blue = 10.0
    r.hsl.hue.aqua = -10.0
    r.calibration.shadowsTint = -10.0
    r.calibration.blueHue = -28.0
    r.calibration.blueSat = 14.0
    r.calibration.redHue = 10.0
    r.colorGrading.shadows.hue = 195.0
    r.colorGrading.shadows.sat = 22.0
    r.colorGrading.highlights.hue = 36.0
    r.colorGrading.highlights.sat = 12.0
    r.effects.halationAmount = 55.0
    r.effects.halationSpread = 48.0
    r.effects.halationThreshold = 74.0
    r.effects.halationHue = 4.0
    r.effects.glowAmount = 16.0
    r.effects.glowRadius = 50.0
    r.effects.glowThreshold = 68.0
    r.effects.grainAmount = 24.0
    r.effects.grainSize = 28.0
    r.effects.vignetteAmount = -14.0


def _kodak_2383_teal_orange(r: EditRecipe) -> None:
    r.basic.contrast = 20.0
    r.basic.highlights = -16.0
    r.basic.shadows = 8.0
    r.basic.clarity = 6.0
    r.basic.vibrance = 8.0
    r.basic.saturation = -4.0
    r.toneCurve.luma = [[0.0, 0.03], [0.22, 0.16], [0.78, 0.84], [1.0, 0.98]]
    r.calibration.redHue = 18.0
    r.calibration.redSat = 12.0
    r.calibration.greenHue = 10.0
    r.calibration.blueHue = -45.0
    r.calibration.blueSat = 20.0
    r.colorGrading.shadows.hue = 198.0
    r.colorGrading.shadows.sat = 24.0
    r.colorGrading.highlights.hue = 38.0
    r.colorGrading.highlights.sat = 20.0
    r.colorGrading.blending = 55.0
    r.effects.grainAmount = 18.0
    r.effects.grainSize = 24.0
    r.effects.vignetteAmount = -16.0


def _ilford_hp5_400(r: EditRecipe) -> None:
    r.basic.contrast = 14.0
    r.basic.highlights = -14.0
    r.basic.shadows = 18.0
    r.basic.clarity = 12.0
    r.basic.saturation = -100.0
    r.toneCurve.luma = [[0.0, 0.05], [0.24, 0.21], [0.76, 0.81], [1.0, 0.96]]
    r.effects.grainAmount = 34.0
    r.effects.grainSize = 32.0
    r.effects.grainRoughness = 58.0
    r.effects.vignetteAmount = -12.0


def _kodak_trix_400(r: EditRecipe) -> None:
    r.basic.contrast = 32.0
    r.basic.highlights = 8.0
    r.basic.shadows = -16.0
    r.basic.blacks = -14.0
    r.basic.clarity = 22.0
    r.basic.saturation = -100.0
    r.toneCurve.luma = [[0.0, 0.0], [0.20, 0.12], [0.78, 0.88], [1.0, 1.0]]
    r.effects.grainAmount = 44.0
    r.effects.grainSize = 36.0
    r.effects.grainRoughness = 68.0
    r.effects.vignetteAmount = -18.0


def _fuji_acros_100(r: EditRecipe) -> None:
    r.basic.contrast = 20.0
    r.basic.highlights = -10.0
    r.basic.shadows = 6.0
    r.basic.clarity = 10.0
    r.basic.texture = 8.0
    r.basic.saturation = -100.0
    r.toneCurve.luma = [[0.0, 0.01], [0.25, 0.20], [0.75, 0.82], [1.0, 0.99]]
    r.effects.grainAmount = 14.0
    r.effects.grainSize = 18.0
    r.effects.grainRoughness = 42.0
    r.effects.vignetteAmount = -8.0


def _fuji_pro_400h(r: EditRecipe) -> None:
    r.basic.temperature = -4.0
    r.basic.tint = -3.0
    r.basic.contrast = -6.0
    r.basic.highlights = -22.0
    r.basic.shadows = 26.0
    r.basic.whites = 8.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.04], [0.25, 0.25], [0.76, 0.81], [1.0, 0.98]]
    r.hsl.hue.green = 18.0
    r.hsl.saturation.green = -18.0
    r.hsl.luminance.green = 8.0
    r.hsl.luminance.orange = 12.0
    r.hsl.saturation.orange = -6.0
    r.hsl.hue.blue = -10.0
    r.calibration.shadowsTint = -6.0
    r.calibration.redHue = 8.0
    r.calibration.greenHue = 14.0
    r.calibration.blueHue = -14.0
    r.colorGrading.shadows.hue = 175.0
    r.colorGrading.shadows.sat = 8.0
    r.colorGrading.highlights.hue = 48.0
    r.colorGrading.highlights.sat = 6.0
    r.effects.grainAmount = 14.0
    r.effects.grainSize = 20.0


def _fuji_superia_400(r: EditRecipe) -> None:
    r.basic.temperature = -2.0
    r.basic.tint = 6.0
    r.basic.contrast = 14.0
    r.basic.highlights = -12.0
    r.basic.shadows = 8.0
    r.basic.vibrance = 10.0
    r.toneCurve.luma = [[0.0, 0.04], [0.23, 0.19], [0.77, 0.82], [1.0, 0.97]]
    r.hsl.hue.red = -8.0
    r.hsl.saturation.red = 12.0
    r.hsl.hue.green = 14.0
    r.hsl.saturation.green = 8.0
    r.hsl.hue.blue = -8.0
    r.calibration.shadowsTint = -16.0
    r.calibration.redHue = -6.0
    r.calibration.redSat = 12.0
    r.calibration.greenHue = 10.0
    r.colorGrading.shadows.hue = 155.0
    r.colorGrading.shadows.sat = 14.0
    r.colorGrading.highlights.hue = 335.0
    r.colorGrading.highlights.sat = 6.0
    r.effects.grainAmount = 24.0
    r.effects.grainSize = 26.0
    r.effects.vignetteAmount = -10.0


def _fuji_velvia_50(r: EditRecipe) -> None:
    r.basic.temperature = 4.0
    r.basic.tint = 4.0
    r.basic.contrast = 24.0
    r.basic.highlights = -8.0
    r.basic.shadows = -10.0
    r.basic.clarity = 12.0
    r.basic.vibrance = 26.0
    r.basic.saturation = 14.0
    r.toneCurve.luma = [[0.0, 0.0], [0.22, 0.16], [0.78, 0.85], [1.0, 1.0]]
    r.hsl.saturation.green = 18.0
    r.hsl.luminance.green = -8.0
    r.hsl.saturation.blue = 16.0
    r.hsl.luminance.blue = -14.0
    r.hsl.saturation.orange = 12.0
    r.calibration.redSat = 14.0
    r.calibration.greenSat = 12.0
    r.calibration.blueSat = 18.0
    r.effects.grainAmount = 6.0
    r.effects.grainSize = 16.0


def _fuji_eterna_cinema(r: EditRecipe) -> None:
    r.basic.contrast = -12.0
    r.basic.highlights = -24.0
    r.basic.shadows = 20.0
    r.basic.whites = -8.0
    r.basic.blacks = 10.0
    r.basic.vibrance = -10.0
    r.basic.saturation = -16.0
    r.toneCurve.luma = [[0.0, 0.06], [0.25, 0.24], [0.75, 0.77], [1.0, 0.94]]
    r.calibration.blueHue = -16.0
    r.calibration.redHue = 6.0
    r.colorGrading.shadows.hue = 195.0
    r.colorGrading.shadows.sat = 10.0
    r.colorGrading.highlights.hue = 44.0
    r.colorGrading.highlights.sat = 8.0
    r.effects.grainAmount = 12.0
    r.effects.grainSize = 20.0


def _fuji_classic_cuban_neg(r: EditRecipe) -> None:
    r.basic.temperature = 18.0
    r.basic.tint = 4.0
    r.basic.contrast = 20.0
    r.basic.highlights = -18.0
    r.basic.shadows = -6.0
    r.basic.clarity = 8.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -6.0
    r.toneCurve.luma = [[0.0, 0.04], [0.22, 0.16], [0.78, 0.84], [1.0, 0.96]]
    r.hsl.hue.red = 12.0
    r.hsl.hue.yellow = -16.0
    r.hsl.saturation.green = -22.0
    r.hsl.hue.blue = -18.0
    r.hsl.luminance.blue = -14.0
    r.calibration.shadowsTint = -10.0
    r.calibration.redHue = 16.0
    r.calibration.redSat = 12.0
    r.calibration.blueHue = -26.0
    r.colorGrading.shadows.hue = 185.0
    r.colorGrading.shadows.sat = 14.0
    r.colorGrading.highlights.hue = 36.0
    r.colorGrading.highlights.sat = 22.0
    r.effects.grainAmount = 24.0
    r.effects.grainSize = 28.0
    r.effects.vignetteAmount = -14.0


def _kodak_portra_160(r: EditRecipe) -> None:
    r.basic.temperature = 5.0
    r.basic.tint = 2.0
    r.basic.contrast = -8.0
    r.basic.highlights = -20.0
    r.basic.shadows = 20.0
    r.basic.whites = 6.0
    r.basic.vibrance = 8.0
    r.basic.saturation = -6.0
    r.toneCurve.luma = [[0.0, 0.02], [0.25, 0.24], [0.76, 0.80], [1.0, 0.98]]
    r.hsl.luminance.orange = 10.0
    r.hsl.saturation.orange = -4.0
    r.hsl.saturation.green = -12.0
    r.calibration.redHue = 8.0
    r.calibration.blueHue = -8.0
    r.colorGrading.highlights.hue = 42.0
    r.colorGrading.highlights.sat = 7.0
    r.effects.grainAmount = 10.0
    r.effects.grainSize = 18.0


def _kodak_portra_800(r: EditRecipe) -> None:
    r.basic.temperature = 12.0
    r.basic.tint = 4.0
    r.basic.contrast = 6.0
    r.basic.highlights = -18.0
    r.basic.shadows = 14.0
    r.basic.vibrance = 14.0
    r.toneCurve.luma = [[0.0, 0.04], [0.24, 0.20], [0.76, 0.81], [1.0, 0.97]]
    r.hsl.luminance.orange = 8.0
    r.hsl.hue.yellow = -8.0
    r.hsl.saturation.blue = -6.0
    r.calibration.redHue = 14.0
    r.calibration.redSat = 10.0
    r.calibration.blueHue = -14.0
    r.colorGrading.shadows.hue = 195.0
    r.colorGrading.shadows.sat = 8.0
    r.colorGrading.highlights.hue = 38.0
    r.colorGrading.highlights.sat = 16.0
    r.effects.glowAmount = 12.0
    r.effects.glowRadius = 46.0
    r.effects.glowThreshold = 70.0
    r.effects.grainAmount = 26.0
    r.effects.grainSize = 28.0


def _kodak_ultramax_400(r: EditRecipe) -> None:
    r.basic.temperature = 8.0
    r.basic.contrast = 16.0
    r.basic.highlights = -12.0
    r.basic.shadows = 10.0
    r.basic.vibrance = 18.0
    r.basic.saturation = 8.0
    r.toneCurve.luma = [[0.0, 0.03], [0.23, 0.19], [0.77, 0.83], [1.0, 0.97]]
    r.hsl.saturation.blue = 18.0
    r.hsl.luminance.blue = -10.0
    r.hsl.saturation.yellow = 16.0
    r.hsl.hue.green = -12.0
    r.calibration.redHue = 8.0
    r.calibration.blueSat = 14.0
    r.colorGrading.highlights.hue = 46.0
    r.colorGrading.highlights.sat = 12.0
    r.effects.grainAmount = 24.0
    r.effects.grainSize = 26.0


def _cinestill_400d(r: EditRecipe) -> None:
    r.basic.temperature = 10.0
    r.basic.tint = 2.0
    r.basic.contrast = 10.0
    r.basic.highlights = -18.0
    r.basic.shadows = 14.0
    r.basic.vibrance = 10.0
    r.toneCurve.luma = [[0.0, 0.04], [0.24, 0.21], [0.76, 0.81], [1.0, 0.97]]
    r.calibration.redHue = 12.0
    r.calibration.blueHue = -20.0
    r.colorGrading.shadows.hue = 192.0
    r.colorGrading.shadows.sat = 12.0
    r.colorGrading.highlights.hue = 40.0
    r.colorGrading.highlights.sat = 14.0
    r.effects.halationAmount = 36.0
    r.effects.halationSpread = 42.0
    r.effects.halationThreshold = 76.0
    r.effects.halationHue = 6.0
    r.effects.glowAmount = 14.0
    r.effects.glowRadius = 46.0
    r.effects.glowThreshold = 70.0
    r.effects.grainAmount = 20.0
    r.effects.grainSize = 24.0


def _ricoh_gr_positive(r: EditRecipe) -> None:
    r.basic.contrast = 26.0
    r.basic.highlights = -10.0
    r.basic.shadows = -8.0
    r.basic.blacks = -10.0
    r.basic.clarity = 14.0
    r.basic.vibrance = 12.0
    r.basic.saturation = 6.0
    r.toneCurve.luma = [[0.0, 0.0], [0.21, 0.14], [0.78, 0.85], [1.0, 1.0]]
    r.hsl.saturation.red = 16.0
    r.hsl.luminance.blue = -18.0
    r.hsl.saturation.blue = 12.0
    r.hsl.saturation.green = -10.0
    r.calibration.redSat = 14.0
    r.calibration.blueHue = -10.0
    r.calibration.blueSat = 12.0
    r.effects.grainAmount = 14.0
    r.effects.grainSize = 22.0
    r.effects.vignetteAmount = -20.0


def _kodachrome_64(r: EditRecipe) -> None:
    r.basic.temperature = 6.0
    r.basic.contrast = 22.0
    r.basic.highlights = -12.0
    r.basic.shadows = -12.0
    r.basic.clarity = 10.0
    r.basic.vibrance = 10.0
    r.basic.saturation = 4.0
    r.toneCurve.luma = [[0.0, 0.01], [0.22, 0.16], [0.78, 0.84], [1.0, 0.99]]
    r.hsl.hue.red = -6.0
    r.hsl.saturation.red = 16.0
    r.hsl.luminance.red = -8.0
    r.hsl.hue.yellow = -10.0
    r.hsl.saturation.green = -16.0
    r.calibration.redHue = -6.0
    r.calibration.redSat = 16.0
    r.calibration.blueHue = -12.0
    r.colorGrading.highlights.hue = 42.0
    r.colorGrading.highlights.sat = 10.0
    r.effects.grainAmount = 10.0
    r.effects.grainSize = 18.0
    r.effects.vignetteAmount = -12.0


def _agfa_vista_200(r: EditRecipe) -> None:
    r.basic.temperature = 4.0
    r.basic.contrast = 14.0
    r.basic.highlights = -10.0
    r.basic.shadows = 8.0
    r.basic.vibrance = 16.0
    r.basic.saturation = 6.0
    r.toneCurve.luma = [[0.0, 0.03], [0.24, 0.20], [0.76, 0.82], [1.0, 0.98]]
    r.hsl.saturation.red = 18.0
    r.hsl.saturation.orange = 10.0
    r.hsl.hue.green = 10.0
    r.calibration.redSat = 18.0
    r.calibration.blueHue = -14.0
    r.colorGrading.shadows.hue = 205.0
    r.colorGrading.shadows.sat = 10.0
    r.effects.grainAmount = 20.0
    r.effects.grainSize = 24.0


def _polaroid_sx70(r: EditRecipe) -> None:
    r.basic.temperature = 10.0
    r.basic.tint = -4.0
    r.basic.contrast = -4.0
    r.basic.highlights = -24.0
    r.basic.shadows = 22.0
    r.basic.vibrance = -6.0
    r.basic.saturation = -14.0
    r.toneCurve.luma = [[0.0, 0.09], [0.24, 0.24], [0.76, 0.78], [1.0, 0.93]]
    r.calibration.shadowsTint = -10.0
    r.calibration.redHue = 14.0
    r.calibration.blueHue = -22.0
    r.colorGrading.shadows.hue = 182.0
    r.colorGrading.shadows.sat = 16.0
    r.colorGrading.highlights.hue = 48.0
    r.colorGrading.highlights.sat = 20.0
    r.effects.glowAmount = 24.0
    r.effects.glowRadius = 56.0
    r.effects.glowThreshold = 64.0
    r.effects.grainAmount = 22.0
    r.effects.grainSize = 30.0
    r.effects.vignetteAmount = -26.0


def _leica_monochrom(r: EditRecipe) -> None:
    r.basic.contrast = 26.0
    r.basic.highlights = 6.0
    r.basic.shadows = -8.0
    r.basic.blacks = -10.0
    r.basic.clarity = 18.0
    r.basic.texture = 12.0
    r.basic.saturation = -100.0
    r.toneCurve.luma = [[0.0, 0.0], [0.22, 0.15], [0.78, 0.86], [1.0, 1.0]]
    r.effects.grainAmount = 10.0
    r.effects.grainSize = 16.0
    r.effects.grainRoughness = 38.0
    r.effects.vignetteAmount = -14.0


def _tokyo_blue_pastel(r: EditRecipe) -> None:
    r.basic.temperature = -10.0
    r.basic.tint = -2.0
    r.basic.contrast = -8.0
    r.basic.highlights = -20.0
    r.basic.shadows = 26.0
    r.basic.whites = 8.0
    r.basic.vibrance = 8.0
    r.basic.saturation = -10.0
    r.toneCurve.luma = [[0.0, 0.04], [0.25, 0.25], [0.76, 0.82], [1.0, 0.98]]
    r.hsl.luminance.orange = 12.0
    r.hsl.saturation.orange = -6.0
    r.hsl.hue.blue = -14.0
    r.hsl.saturation.blue = 12.0
    r.hsl.luminance.blue = 10.0
    r.hsl.hue.green = 16.0
    r.hsl.saturation.green = -18.0
    r.calibration.blueHue = -18.0
    r.colorGrading.shadows.hue = 200.0
    r.colorGrading.shadows.sat = 14.0
    r.colorGrading.highlights.hue = 205.0
    r.colorGrading.highlights.sat = 6.0
    r.effects.grainAmount = 10.0
    r.effects.grainSize = 18.0


def _kyoto_warm_film(r: EditRecipe) -> None:
    r.basic.temperature = 12.0
    r.basic.tint = 2.0
    r.basic.contrast = -4.0
    r.basic.highlights = -22.0
    r.basic.shadows = 20.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.05], [0.25, 0.23], [0.75, 0.79], [1.0, 0.96]]
    r.hsl.hue.green = -16.0
    r.hsl.saturation.green = -20.0
    r.hsl.luminance.orange = 8.0
    r.calibration.redHue = 10.0
    r.calibration.blueHue = -14.0
    r.colorGrading.shadows.hue = 175.0
    r.colorGrading.shadows.sat = 8.0
    r.colorGrading.highlights.hue = 42.0
    r.colorGrading.highlights.sat = 16.0
    r.effects.glowAmount = 16.0
    r.effects.glowRadius = 50.0
    r.effects.glowThreshold = 68.0
    r.effects.grainAmount = 14.0
    r.effects.grainSize = 22.0


def _wong_kar_wai_90s(r: EditRecipe) -> None:
    r.basic.temperature = 6.0
    r.basic.tint = -10.0
    r.basic.contrast = 16.0
    r.basic.highlights = -16.0
    r.basic.shadows = 10.0
    r.basic.vibrance = 10.0
    r.toneCurve.luma = [[0.0, 0.05], [0.22, 0.18], [0.78, 0.83], [1.0, 0.96]]
    r.hsl.hue.green = 16.0
    r.hsl.saturation.green = 16.0
    r.hsl.hue.yellow = -14.0
    r.hsl.hue.blue = -20.0
    r.calibration.shadowsTint = -22.0
    r.calibration.redHue = 14.0
    r.calibration.greenHue = 16.0
    r.calibration.blueHue = -30.0
    r.colorGrading.shadows.hue = 152.0
    r.colorGrading.shadows.sat = 28.0
    r.colorGrading.highlights.hue = 38.0
    r.colorGrading.highlights.sat = 24.0
    r.effects.halationAmount = 48.0
    r.effects.halationSpread = 48.0
    r.effects.halationThreshold = 72.0
    r.effects.halationHue = 8.0
    r.effects.glowAmount = 24.0
    r.effects.glowRadius = 54.0
    r.effects.glowThreshold = 66.0
    r.effects.grainAmount = 26.0
    r.effects.grainSize = 28.0
    r.effects.vignetteAmount = -18.0


def _seoul_soft_portrait(r: EditRecipe) -> None:
    r.basic.temperature = 2.0
    r.basic.tint = 4.0
    r.basic.contrast = -10.0
    r.basic.highlights = -18.0
    r.basic.shadows = 24.0
    r.basic.whites = 10.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.04], [0.26, 0.27], [0.76, 0.82], [1.0, 0.98]]
    r.hsl.luminance.orange = 14.0
    r.hsl.saturation.orange = -6.0
    r.hsl.luminance.red = 8.0
    r.hsl.saturation.green = -14.0
    r.calibration.redHue = 6.0
    r.calibration.blueHue = -8.0
    r.colorGrading.highlights.hue = 345.0
    r.colorGrading.highlights.sat = 6.0
    r.effects.glowAmount = 14.0
    r.effects.glowRadius = 50.0
    r.effects.glowThreshold = 70.0
    r.effects.grainAmount = 8.0
    r.effects.grainSize = 18.0


# ---------------------------------------------------------------------------
# Wedding & Bridal (6)
# ---------------------------------------------------------------------------
def _wedding_airy_ivory(r: EditRecipe) -> None:
    r.basic.exposure = 0.22
    r.basic.temperature = 5.0
    r.basic.tint = 2.0
    r.basic.contrast = -4.0
    r.basic.highlights = -26.0
    r.basic.shadows = 28.0
    r.basic.whites = 12.0
    r.basic.blacks = 10.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.05], [0.25, 0.27], [0.75, 0.80], [1.0, 0.99]]
    r.hsl.luminance.orange = 14.0
    r.hsl.saturation.orange = -8.0
    r.hsl.saturation.green = -28.0
    r.hsl.hue.green = -14.0
    r.hsl.saturation.yellow = -16.0
    r.colorGrading.highlights.hue = 42.0
    r.colorGrading.highlights.sat = 8.0
    r.effects.glowAmount = 14.0
    r.effects.glowRadius = 55.0
    r.effects.glowThreshold = 74.0


def _wedding_warm_editorial(r: EditRecipe) -> None:
    r.basic.temperature = 10.0
    r.basic.contrast = 10.0
    r.basic.highlights = -22.0
    r.basic.shadows = 16.0
    r.basic.clarity = 6.0
    r.basic.vibrance = 4.0
    r.basic.saturation = -10.0
    r.toneCurve.luma = [[0.0, 0.04], [0.24, 0.21], [0.76, 0.80], [1.0, 0.97]]
    r.hsl.hue.green = -22.0
    r.hsl.saturation.green = -34.0
    r.hsl.luminance.green = -8.0
    r.hsl.luminance.orange = 10.0
    r.calibration.redHue = 8.0
    r.calibration.blueHue = -14.0
    r.colorGrading.shadows.hue = 32.0
    r.colorGrading.shadows.sat = 8.0
    r.colorGrading.highlights.hue = 44.0
    r.colorGrading.highlights.sat = 14.0
    r.effects.grainAmount = 10.0
    r.effects.grainSize = 20.0


def _wedding_romantic_rose(r: EditRecipe) -> None:
    r.basic.exposure = 0.14
    r.basic.temperature = 6.0
    r.basic.tint = 8.0
    r.basic.contrast = -2.0
    r.basic.highlights = -20.0
    r.basic.shadows = 22.0
    r.basic.vibrance = 8.0
    r.basic.saturation = -6.0
    r.toneCurve.luma = [[0.0, 0.05], [0.26, 0.26], [0.76, 0.81], [1.0, 0.98]]
    r.hsl.hue.red = 6.0
    r.hsl.luminance.orange = 12.0
    r.hsl.saturation.green = -24.0
    r.colorGrading.midtones.hue = 345.0
    r.colorGrading.midtones.sat = 7.0
    r.colorGrading.highlights.hue = 350.0
    r.colorGrading.highlights.sat = 10.0
    r.effects.glowAmount = 18.0
    r.effects.glowRadius = 60.0
    r.effects.glowThreshold = 70.0


def _wedding_luxury_champagne(r: EditRecipe) -> None:
    r.basic.temperature = 8.0
    r.basic.contrast = 12.0
    r.basic.highlights = -18.0
    r.basic.shadows = 12.0
    r.basic.whites = 6.0
    r.basic.clarity = 8.0
    r.basic.saturation = -14.0
    r.toneCurve.luma = [[0.0, 0.03], [0.22, 0.19], [0.78, 0.82], [1.0, 0.98]]
    r.hsl.saturation.yellow = -18.0
    r.hsl.saturation.green = -38.0
    r.hsl.saturation.blue = -22.0
    r.hsl.luminance.orange = 10.0
    r.colorGrading.shadows.hue = 28.0
    r.colorGrading.shadows.sat = 7.0
    r.colorGrading.highlights.hue = 46.0
    r.colorGrading.highlights.sat = 16.0
    r.effects.vignetteAmount = -8.0


def _wedding_golden_ceremony(r: EditRecipe) -> None:
    r.basic.temperature = 16.0
    r.basic.tint = 4.0
    r.basic.contrast = 8.0
    r.basic.highlights = -24.0
    r.basic.shadows = 18.0
    r.basic.vibrance = 10.0
    r.basic.saturation = -4.0
    r.toneCurve.luma = [[0.0, 0.04], [0.24, 0.22], [0.76, 0.80], [1.0, 0.97]]
    r.hsl.hue.yellow = -16.0
    r.hsl.hue.green = -26.0
    r.hsl.saturation.green = -22.0
    r.calibration.redHue = 10.0
    r.calibration.blueHue = -16.0
    r.colorGrading.highlights.hue = 42.0
    r.colorGrading.highlights.sat = 20.0
    r.effects.glowAmount = 16.0
    r.effects.glowThreshold = 72.0


def _wedding_vogue_bw(r: EditRecipe) -> None:
    r.basic.contrast = 26.0
    r.basic.highlights = -14.0
    r.basic.shadows = 14.0
    r.basic.whites = 14.0
    r.basic.blacks = -10.0
    r.basic.clarity = 12.0
    r.basic.saturation = -100.0
    r.toneCurve.luma = [[0.0, 0.03], [0.22, 0.18], [0.76, 0.83], [1.0, 0.99]]
    r.hsl.luminance.orange = 16.0
    r.hsl.luminance.red = 8.0
    r.effects.grainAmount = 14.0
    r.effects.grainSize = 20.0
    r.effects.vignetteAmount = -12.0


# ---------------------------------------------------------------------------
# Portrait & Skin Glow (6)
# ---------------------------------------------------------------------------
def _portrait_creamy_milk(r: EditRecipe) -> None:
    r.basic.exposure = 0.20
    r.basic.temperature = -2.0
    r.basic.tint = 4.0
    r.basic.contrast = -6.0
    r.basic.highlights = -20.0
    r.basic.shadows = 26.0
    r.basic.whites = 12.0
    r.basic.vibrance = 4.0
    r.basic.saturation = -10.0
    r.toneCurve.luma = [[0.0, 0.05], [0.26, 0.29], [0.76, 0.82], [1.0, 0.99]]
    r.hsl.luminance.orange = 18.0
    r.hsl.saturation.orange = -12.0
    r.hsl.luminance.red = 10.0
    r.hsl.saturation.yellow = -16.0
    r.effects.glowAmount = 14.0
    r.effects.glowThreshold = 72.0


def _portrait_korean_studio(r: EditRecipe) -> None:
    r.basic.exposure = 0.16
    r.basic.temperature = -6.0
    r.basic.tint = 5.0
    r.basic.contrast = 6.0
    r.basic.highlights = -16.0
    r.basic.shadows = 18.0
    r.basic.whites = 10.0
    r.basic.clarity = 4.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.02], [0.24, 0.24], [0.76, 0.81], [1.0, 1.0]]
    r.hsl.luminance.orange = 15.0
    r.hsl.saturation.orange = -8.0
    r.hsl.saturation.yellow = -22.0
    r.hsl.hue.red = 4.0
    r.colorGrading.highlights.hue = 215.0
    r.colorGrading.highlights.sat = 5.0


def _portrait_peach_sunkissed(r: EditRecipe) -> None:
    r.basic.temperature = 11.0
    r.basic.tint = 6.0
    r.basic.contrast = 6.0
    r.basic.highlights = -18.0
    r.basic.shadows = 20.0
    r.basic.vibrance = 12.0
    r.basic.saturation = -2.0
    r.toneCurve.luma = [[0.0, 0.04], [0.25, 0.25], [0.75, 0.80], [1.0, 0.98]]
    r.hsl.hue.orange = -4.0
    r.hsl.luminance.orange = 12.0
    r.hsl.hue.yellow = -12.0
    r.calibration.redHue = 8.0
    r.colorGrading.highlights.hue = 32.0
    r.colorGrading.highlights.sat = 14.0
    r.effects.glowAmount = 16.0
    r.effects.glowThreshold = 70.0


def _portrait_soft_pastel(r: EditRecipe) -> None:
    r.basic.exposure = 0.15
    r.basic.temperature = -4.0
    r.basic.tint = 8.0
    r.basic.contrast = -10.0
    r.basic.highlights = -22.0
    r.basic.shadows = 28.0
    r.basic.vibrance = 10.0
    r.basic.saturation = -12.0
    r.toneCurve.luma = [[0.0, 0.08], [0.26, 0.28], [0.75, 0.79], [1.0, 0.96]]
    r.hsl.luminance.orange = 14.0
    r.hsl.luminance.blue = 14.0
    r.hsl.saturation.green = -18.0
    r.colorGrading.shadows.hue = 230.0
    r.colorGrading.shadows.sat = 9.0
    r.colorGrading.highlights.hue = 335.0
    r.colorGrading.highlights.sat = 11.0
    r.effects.glowAmount = 20.0


def _portrait_natural_commercial(r: EditRecipe) -> None:
    r.basic.temperature = 2.0
    r.basic.contrast = 10.0
    r.basic.highlights = -12.0
    r.basic.shadows = 12.0
    r.basic.whites = 6.0
    r.basic.texture = 6.0
    r.basic.clarity = 6.0
    r.basic.vibrance = 8.0
    r.toneCurve.luma = [[0.0, 0.01], [0.24, 0.22], [0.76, 0.79], [1.0, 1.0]]
    r.hsl.luminance.orange = 8.0
    r.hsl.saturation.orange = -4.0
    r.calibration.redHue = 3.0


def _portrait_warm_bronze(r: EditRecipe) -> None:
    r.basic.temperature = 14.0
    r.basic.contrast = 14.0
    r.basic.highlights = -16.0
    r.basic.shadows = 8.0
    r.basic.blacks = -6.0
    r.basic.clarity = 10.0
    r.basic.vibrance = 10.0
    r.basic.saturation = -4.0
    r.toneCurve.luma = [[0.0, 0.02], [0.22, 0.19], [0.76, 0.80], [1.0, 0.97]]
    r.hsl.hue.orange = -6.0
    r.hsl.saturation.orange = 10.0
    r.hsl.luminance.orange = -6.0
    r.hsl.saturation.blue = -18.0
    r.calibration.redHue = 12.0
    r.calibration.blueHue = -16.0
    r.colorGrading.shadows.hue = 28.0
    r.colorGrading.shadows.sat = 12.0
    r.colorGrading.highlights.hue = 42.0
    r.colorGrading.highlights.sat = 16.0


# ---------------------------------------------------------------------------
# Cafe & Travel (6)
# ---------------------------------------------------------------------------
def _cafe_japanese_minimal(r: EditRecipe) -> None:
    r.basic.exposure = 0.12
    r.basic.temperature = 4.0
    r.basic.contrast = -4.0
    r.basic.highlights = -22.0
    r.basic.shadows = 22.0
    r.basic.vibrance = -4.0
    r.basic.saturation = -14.0
    r.toneCurve.luma = [[0.0, 0.06], [0.25, 0.25], [0.75, 0.78], [1.0, 0.96]]
    r.hsl.saturation.green = -28.0
    r.hsl.hue.green = -12.0
    r.hsl.saturation.blue = -20.0
    r.hsl.luminance.orange = 8.0
    r.colorGrading.shadows.hue = 190.0
    r.colorGrading.shadows.sat = 6.0
    r.colorGrading.highlights.hue = 44.0
    r.colorGrading.highlights.sat = 10.0
    r.effects.grainAmount = 10.0


def _travel_chiangmai_earthy(r: EditRecipe) -> None:
    r.basic.temperature = 8.0
    r.basic.contrast = 12.0
    r.basic.highlights = -20.0
    r.basic.shadows = 12.0
    r.basic.clarity = 8.0
    r.basic.vibrance = 4.0
    r.basic.saturation = -12.0
    r.toneCurve.luma = [[0.0, 0.04], [0.24, 0.20], [0.76, 0.79], [1.0, 0.96]]
    r.hsl.hue.green = -28.0
    r.hsl.saturation.green = -26.0
    r.hsl.luminance.green = -18.0
    r.hsl.hue.yellow = -18.0
    r.hsl.saturation.orange = 6.0
    r.calibration.greenHue = -14.0
    r.calibration.blueHue = -18.0
    r.colorGrading.shadows.hue = 155.0
    r.colorGrading.shadows.sat = 10.0
    r.colorGrading.highlights.hue = 40.0
    r.colorGrading.highlights.sat = 12.0
    r.effects.grainAmount = 14.0
    r.effects.vignetteAmount = -10.0


def _travel_beach_turquoise(r: EditRecipe) -> None:
    r.basic.exposure = 0.10
    r.basic.temperature = 4.0
    r.basic.contrast = 12.0
    r.basic.highlights = -16.0
    r.basic.shadows = 16.0
    r.basic.clarity = 8.0
    r.basic.vibrance = 18.0
    r.basic.saturation = 4.0
    r.toneCurve.luma = [[0.0, 0.02], [0.24, 0.22], [0.76, 0.81], [1.0, 0.99]]
    r.hsl.hue.blue = -24.0
    r.hsl.hue.aqua = -12.0
    r.hsl.saturation.aqua = 22.0
    r.hsl.saturation.blue = 14.0
    r.hsl.luminance.orange = 10.0
    r.calibration.blueHue = -26.0
    r.calibration.blueSat = 14.0
    r.colorGrading.highlights.hue = 46.0
    r.colorGrading.highlights.sat = 10.0


def _travel_autumn_maple(r: EditRecipe) -> None:
    r.basic.temperature = 16.0
    r.basic.tint = 6.0
    r.basic.contrast = 12.0
    r.basic.highlights = -18.0
    r.basic.shadows = 14.0
    r.basic.vibrance = 14.0
    r.basic.saturation = -2.0
    r.toneCurve.luma = [[0.0, 0.04], [0.24, 0.21], [0.76, 0.80], [1.0, 0.97]]
    r.hsl.hue.yellow = -28.0
    r.hsl.hue.green = -45.0
    r.hsl.saturation.orange = 18.0
    r.hsl.saturation.red = 12.0
    r.hsl.saturation.blue = -18.0
    r.calibration.redHue = 14.0
    r.calibration.blueHue = -18.0
    r.colorGrading.highlights.hue = 36.0
    r.colorGrading.highlights.sat = 18.0


def _travel_rainy_moody(r: EditRecipe) -> None:
    r.basic.temperature = -12.0
    r.basic.contrast = 10.0
    r.basic.highlights = -22.0
    r.basic.shadows = 10.0
    r.basic.dehaze = 10.0
    r.basic.clarity = 10.0
    r.basic.vibrance = -4.0
    r.basic.saturation = -18.0
    r.toneCurve.luma = [[0.0, 0.05], [0.24, 0.19], [0.76, 0.77], [1.0, 0.94]]
    r.hsl.hue.green = 16.0
    r.hsl.saturation.green = -22.0
    r.hsl.luminance.green = -14.0
    r.hsl.saturation.blue = -10.0
    r.colorGrading.shadows.hue = 212.0
    r.colorGrading.shadows.sat = 16.0
    r.colorGrading.highlights.hue = 200.0
    r.colorGrading.highlights.sat = 8.0
    r.effects.vignetteAmount = -14.0


def _travel_european_cream(r: EditRecipe) -> None:
    r.basic.temperature = 9.0
    r.basic.contrast = 8.0
    r.basic.highlights = -20.0
    r.basic.shadows = 18.0
    r.basic.clarity = 6.0
    r.basic.vibrance = 4.0
    r.basic.saturation = -10.0
    r.toneCurve.luma = [[0.0, 0.04], [0.24, 0.22], [0.76, 0.80], [1.0, 0.97]]
    r.hsl.hue.blue = -10.0
    r.hsl.saturation.blue = -18.0
    r.hsl.luminance.blue = -8.0
    r.hsl.saturation.yellow = -14.0
    r.hsl.saturation.green = -24.0
    r.colorGrading.highlights.hue = 44.0
    r.colorGrading.highlights.sat = 14.0
    r.effects.grainAmount = 10.0


# ---------------------------------------------------------------------------
# Moody & Fashion (6)
# ---------------------------------------------------------------------------
def _moody_dark_emerald(r: EditRecipe) -> None:
    r.basic.exposure = -0.10
    r.basic.temperature = -6.0
    r.basic.contrast = 18.0
    r.basic.highlights = -24.0
    r.basic.shadows = -8.0
    r.basic.blacks = -10.0
    r.basic.clarity = 12.0
    r.basic.saturation = -16.0
    r.toneCurve.luma = [[0.0, 0.05], [0.22, 0.16], [0.76, 0.78], [1.0, 0.94]]
    r.hsl.hue.green = 22.0
    r.hsl.saturation.green = -14.0
    r.hsl.luminance.green = -26.0
    r.hsl.saturation.yellow = -24.0
    r.calibration.blueHue = -22.0
    r.colorGrading.shadows.hue = 168.0
    r.colorGrading.shadows.sat = 18.0
    r.effects.vignetteAmount = -18.0


def _moody_matte_charcoal(r: EditRecipe) -> None:
    r.basic.temperature = -4.0
    r.basic.contrast = 14.0
    r.basic.highlights = -20.0
    r.basic.shadows = 8.0
    r.basic.clarity = 10.0
    r.basic.vibrance = -18.0
    r.basic.saturation = -34.0
    r.toneCurve.luma = [[0.0, 0.08], [0.24, 0.20], [0.76, 0.79], [1.0, 0.94]]
    r.hsl.saturation.green = -40.0
    r.hsl.saturation.blue = -30.0
    r.colorGrading.shadows.hue = 215.0
    r.colorGrading.shadows.sat = 10.0
    r.effects.grainAmount = 16.0
    r.effects.vignetteAmount = -14.0


def _moody_cyberpunk_neon(r: EditRecipe) -> None:
    r.basic.temperature = -14.0
    r.basic.tint = 12.0
    r.basic.contrast = 22.0
    r.basic.highlights = -12.0
    r.basic.shadows = 10.0
    r.basic.dehaze = 12.0
    r.basic.clarity = 14.0
    r.basic.vibrance = 20.0
    r.toneCurve.luma = [[0.0, 0.03], [0.22, 0.17], [0.78, 0.84], [1.0, 0.99]]
    r.hsl.hue.blue = -18.0
    r.hsl.hue.purple = 14.0
    r.hsl.saturation.magenta = 24.0
    r.hsl.saturation.aqua = 22.0
    r.calibration.blueHue = -32.0
    r.calibration.blueSat = 20.0
    r.colorGrading.shadows.hue = 205.0
    r.colorGrading.shadows.sat = 22.0
    r.colorGrading.highlights.hue = 320.0
    r.colorGrading.highlights.sat = 16.0
    r.effects.halationAmount = 22.0
    r.effects.halationThreshold = 76.0


def _moody_teal_amber(r: EditRecipe) -> None:
    r.basic.temperature = 6.0
    r.basic.contrast = 20.0
    r.basic.highlights = -18.0
    r.basic.shadows = 6.0
    r.basic.clarity = 12.0
    r.basic.vibrance = 10.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.03], [0.22, 0.17], [0.78, 0.83], [1.0, 0.97]]
    r.hsl.hue.blue = -22.0
    r.hsl.hue.yellow = -16.0
    r.hsl.saturation.green = -30.0
    r.calibration.redHue = 14.0
    r.calibration.blueHue = -34.0
    r.calibration.blueSat = 18.0
    r.colorGrading.shadows.hue = 196.0
    r.colorGrading.shadows.sat = 22.0
    r.colorGrading.highlights.hue = 38.0
    r.colorGrading.highlights.sat = 18.0
    r.effects.vignetteAmount = -14.0


def _moody_vintage_70s(r: EditRecipe) -> None:
    r.basic.temperature = 18.0
    r.basic.tint = 4.0
    r.basic.contrast = 4.0
    r.basic.highlights = -24.0
    r.basic.shadows = 16.0
    r.basic.vibrance = -4.0
    r.basic.saturation = -14.0
    r.toneCurve.luma = [[0.0, 0.08], [0.24, 0.22], [0.76, 0.77], [1.0, 0.93]]
    r.hsl.hue.yellow = -18.0
    r.hsl.hue.green = -28.0
    r.hsl.saturation.blue = -26.0
    r.calibration.redHue = 16.0
    r.calibration.blueHue = -22.0
    r.colorGrading.shadows.hue = 46.0
    r.colorGrading.shadows.sat = 14.0
    r.colorGrading.highlights.hue = 44.0
    r.colorGrading.highlights.sat = 22.0
    r.effects.grainAmount = 26.0
    r.effects.grainSize = 30.0
    r.effects.vignetteAmount = -14.0


def _moody_high_fashion(r: EditRecipe) -> None:
    r.basic.temperature = -3.0
    r.basic.contrast = 24.0
    r.basic.highlights = -12.0
    r.basic.shadows = 6.0
    r.basic.whites = 10.0
    r.basic.blacks = -12.0
    r.basic.texture = 10.0
    r.basic.clarity = 14.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.01], [0.20, 0.16], [0.78, 0.84], [1.0, 1.0]]
    r.hsl.luminance.orange = 8.0
    r.hsl.saturation.green = -22.0
    r.colorGrading.shadows.hue = 215.0
    r.colorGrading.shadows.sat = 8.0
    r.effects.vignetteAmount = -10.0


# ---------------------------------------------------------------------------
# Retro 70s-80s (8)
# ---------------------------------------------------------------------------
def _retro_70s_sun_faded_slide(r: EditRecipe) -> None:
    r.basic.temperature = 16.0
    r.basic.tint = 4.0
    r.basic.contrast = 2.0
    r.basic.highlights = -24.0
    r.basic.shadows = 20.0
    r.basic.vibrance = -4.0
    r.basic.saturation = -12.0
    r.toneCurve.luma = [[0.0, 0.09], [0.24, 0.23], [0.76, 0.78], [1.0, 0.93]]
    r.hsl.hue.yellow = -16.0
    r.hsl.hue.green = -26.0
    r.hsl.saturation.blue = -24.0
    r.calibration.redHue = 14.0
    r.calibration.blueHue = -22.0
    r.colorGrading.shadows.hue = 42.0
    r.colorGrading.shadows.sat = 14.0
    r.colorGrading.highlights.hue = 46.0
    r.colorGrading.highlights.sat = 22.0
    r.effects.glowAmount = 14.0
    r.effects.grainAmount = 24.0
    r.effects.grainSize = 28.0
    r.effects.vignetteAmount = -12.0


def _retro_70s_disco_amber(r: EditRecipe) -> None:
    r.basic.temperature = 20.0
    r.basic.tint = 6.0
    r.basic.contrast = 14.0
    r.basic.highlights = -16.0
    r.basic.shadows = 10.0
    r.basic.vibrance = 10.0
    r.toneCurve.luma = [[0.0, 0.05], [0.22, 0.19], [0.76, 0.81], [1.0, 0.96]]
    r.hsl.hue.red = 10.0
    r.hsl.saturation.orange = 14.0
    r.hsl.saturation.blue = -22.0
    r.calibration.redHue = 16.0
    r.colorGrading.shadows.hue = 30.0
    r.colorGrading.shadows.sat = 16.0
    r.colorGrading.highlights.hue = 38.0
    r.colorGrading.highlights.sat = 24.0
    r.effects.glowAmount = 24.0
    r.effects.glowRadius = 60.0
    r.effects.halationAmount = 18.0
    r.effects.grainAmount = 20.0
    r.effects.vignetteAmount = -14.0


def _retro_70s_groovy_earth(r: EditRecipe) -> None:
    r.basic.temperature = 14.0
    r.basic.contrast = 10.0
    r.basic.highlights = -22.0
    r.basic.shadows = 14.0
    r.basic.saturation = -14.0
    r.toneCurve.luma = [[0.0, 0.07], [0.24, 0.21], [0.76, 0.79], [1.0, 0.94]]
    r.hsl.hue.green = -38.0
    r.hsl.saturation.green = -28.0
    r.hsl.hue.yellow = -22.0
    r.hsl.hue.blue = -18.0
    r.hsl.saturation.blue = -30.0
    r.calibration.greenHue = -16.0
    r.calibration.blueHue = -20.0
    r.colorGrading.shadows.hue = 48.0
    r.colorGrading.shadows.sat = 14.0
    r.colorGrading.highlights.hue = 40.0
    r.colorGrading.highlights.sat = 16.0
    r.effects.grainAmount = 22.0
    r.effects.grainSize = 26.0


def _retro_70s_super8_movie(r: EditRecipe) -> None:
    r.basic.temperature = 18.0
    r.basic.contrast = 6.0
    r.basic.highlights = -26.0
    r.basic.shadows = 18.0
    r.basic.clarity = -10.0
    r.basic.saturation = -18.0
    r.toneCurve.luma = [[0.0, 0.10], [0.24, 0.22], [0.76, 0.77], [1.0, 0.92]]
    r.hsl.saturation.blue = -28.0
    r.hsl.hue.green = -22.0
    r.colorGrading.shadows.hue = 40.0
    r.colorGrading.shadows.sat = 18.0
    r.colorGrading.highlights.hue = 46.0
    r.colorGrading.highlights.sat = 22.0
    r.effects.glowAmount = 22.0
    r.effects.glowRadius = 65.0
    r.effects.grainAmount = 34.0
    r.effects.grainSize = 36.0
    r.effects.vignetteAmount = -22.0


def _retro_80s_miami_synthwave(r: EditRecipe) -> None:
    r.basic.temperature = -8.0
    r.basic.tint = 14.0
    r.basic.contrast = 18.0
    r.basic.highlights = -12.0
    r.basic.shadows = 12.0
    r.basic.vibrance = 18.0
    r.toneCurve.luma = [[0.0, 0.05], [0.22, 0.18], [0.78, 0.83], [1.0, 0.98]]
    r.hsl.hue.blue = -22.0
    r.hsl.saturation.aqua = 20.0
    r.hsl.saturation.magenta = 22.0
    r.calibration.blueHue = -28.0
    r.calibration.blueSat = 18.0
    r.colorGrading.shadows.hue = 195.0
    r.colorGrading.shadows.sat = 22.0
    r.colorGrading.highlights.hue = 325.0
    r.colorGrading.highlights.sat = 20.0
    r.effects.glowAmount = 20.0
    r.effects.halationAmount = 20.0
    r.effects.grainAmount = 18.0


def _retro_80s_vhs_tape(r: EditRecipe) -> None:
    r.basic.temperature = -4.0
    r.basic.tint = -6.0
    r.basic.contrast = -6.0
    r.basic.highlights = -24.0
    r.basic.shadows = 22.0
    r.basic.clarity = -14.0
    r.basic.saturation = -16.0
    r.toneCurve.luma = [[0.0, 0.12], [0.24, 0.24], [0.76, 0.77], [1.0, 0.91]]
    r.calibration.shadowsTint = -16.0
    r.calibration.blueHue = -16.0
    r.colorGrading.shadows.hue = 165.0
    r.colorGrading.shadows.sat = 16.0
    r.colorGrading.highlights.hue = 320.0
    r.colorGrading.highlights.sat = 10.0
    r.effects.glowAmount = 22.0
    r.effects.grainAmount = 36.0
    r.effects.grainSize = 38.0
    r.effects.vignetteAmount = -16.0


def _retro_80s_neon_arcade(r: EditRecipe) -> None:
    r.basic.temperature = -14.0
    r.basic.tint = 10.0
    r.basic.contrast = 24.0
    r.basic.highlights = -10.0
    r.basic.shadows = 6.0
    r.basic.clarity = 12.0
    r.basic.vibrance = 22.0
    r.toneCurve.luma = [[0.0, 0.04], [0.20, 0.16], [0.78, 0.85], [1.0, 0.99]]
    r.hsl.hue.blue = -16.0
    r.hsl.saturation.blue = 18.0
    r.hsl.saturation.magenta = 26.0
    r.calibration.blueHue = -30.0
    r.colorGrading.shadows.hue = 205.0
    r.colorGrading.shadows.sat = 24.0
    r.colorGrading.highlights.hue = 340.0
    r.colorGrading.highlights.sat = 16.0
    r.effects.halationAmount = 28.0
    r.effects.halationThreshold = 74.0
    r.effects.grainAmount = 22.0


def _retro_80s_polaroid(r: EditRecipe) -> None:
    r.basic.temperature = 6.0
    r.basic.tint = -4.0
    r.basic.contrast = -2.0
    r.basic.highlights = -22.0
    r.basic.shadows = 20.0
    r.basic.clarity = -6.0
    r.basic.saturation = -14.0
    r.toneCurve.luma = [[0.0, 0.10], [0.25, 0.25], [0.75, 0.78], [1.0, 0.94]]
    r.hsl.hue.green = 14.0
    r.hsl.saturation.green = -20.0
    r.colorGrading.shadows.hue = 182.0
    r.colorGrading.shadows.sat = 16.0
    r.colorGrading.highlights.hue = 44.0
    r.colorGrading.highlights.sat = 16.0
    r.effects.glowAmount = 16.0
    r.effects.grainAmount = 18.0
    r.effects.vignetteAmount = -18.0


# ---------------------------------------------------------------------------
# 90s & Y2K CCD (8)
# ---------------------------------------------------------------------------
def _retro_90s_disposable_flash(r: EditRecipe) -> None:
    r.basic.exposure = 0.12
    r.basic.temperature = 2.0
    r.basic.tint = -8.0
    r.basic.contrast = 16.0
    r.basic.highlights = 8.0
    r.basic.shadows = 10.0
    r.basic.whites = 10.0
    r.basic.saturation = -6.0
    r.toneCurve.luma = [[0.0, 0.08], [0.22, 0.20], [0.78, 0.84], [1.0, 0.98]]
    r.hsl.hue.green = 14.0
    r.hsl.saturation.green = -14.0
    r.calibration.shadowsTint = -18.0
    r.calibration.blueHue = -14.0
    r.colorGrading.shadows.hue = 148.0
    r.colorGrading.shadows.sat = 18.0
    r.colorGrading.highlights.hue = 48.0
    r.colorGrading.highlights.sat = 8.0
    r.effects.grainAmount = 28.0
    r.effects.grainSize = 28.0
    r.effects.vignetteAmount = -14.0


def _retro_90s_indie_grunge(r: EditRecipe) -> None:
    r.basic.temperature = -4.0
    r.basic.tint = -4.0
    r.basic.contrast = 14.0
    r.basic.highlights = -22.0
    r.basic.shadows = 6.0
    r.basic.clarity = 12.0
    r.basic.vibrance = -12.0
    r.basic.saturation = -24.0
    r.toneCurve.luma = [[0.0, 0.07], [0.22, 0.18], [0.76, 0.78], [1.0, 0.93]]
    r.hsl.hue.green = -22.0
    r.hsl.saturation.green = -30.0
    r.hsl.saturation.blue = -24.0
    r.colorGrading.shadows.hue = 175.0
    r.colorGrading.shadows.sat = 14.0
    r.effects.grainAmount = 26.0
    r.effects.grainSize = 30.0
    r.effects.vignetteAmount = -16.0


def _retro_90s_bangkok_nostalgia(r: EditRecipe) -> None:
    r.basic.temperature = 12.0
    r.basic.tint = -4.0
    r.basic.contrast = 10.0
    r.basic.highlights = -20.0
    r.basic.shadows = 16.0
    r.basic.vibrance = 6.0
    r.basic.saturation = -8.0
    r.toneCurve.luma = [[0.0, 0.06], [0.24, 0.21], [0.76, 0.80], [1.0, 0.96]]
    r.hsl.hue.green = 16.0
    r.hsl.saturation.green = -18.0
    r.hsl.luminance.orange = 10.0
    r.calibration.redHue = 10.0
    r.calibration.blueHue = -20.0
    r.colorGrading.shadows.hue = 168.0
    r.colorGrading.shadows.sat = 16.0
    r.colorGrading.highlights.hue = 42.0
    r.colorGrading.highlights.sat = 18.0
    r.effects.glowAmount = 16.0
    r.effects.grainAmount = 20.0
    r.effects.vignetteAmount = -10.0


def _retro_90s_magazine_gloss(r: EditRecipe) -> None:
    r.basic.temperature = 4.0
    r.basic.contrast = 20.0
    r.basic.highlights = -8.0
    r.basic.shadows = 8.0
    r.basic.whites = 10.0
    r.basic.clarity = 10.0
    r.basic.vibrance = 14.0
    r.toneCurve.luma = [[0.0, 0.02], [0.22, 0.18], [0.78, 0.84], [1.0, 0.99]]
    r.hsl.saturation.red = 14.0
    r.hsl.saturation.blue = 12.0
    r.hsl.luminance.orange = 10.0
    r.calibration.redHue = 6.0
    r.effects.grainAmount = 14.0
    r.effects.grainSize = 20.0


def _y2k_canon_ixus_ccd(r: EditRecipe) -> None:
    r.basic.exposure = 0.14
    r.basic.temperature = -5.0
    r.basic.tint = 4.0
    r.basic.contrast = 12.0
    r.basic.highlights = 6.0
    r.basic.shadows = 16.0
    r.basic.whites = 12.0
    r.basic.texture = 8.0
    r.basic.clarity = 6.0
    r.basic.vibrance = 12.0
    r.toneCurve.luma = [[0.0, 0.03], [0.24, 0.23], [0.76, 0.83], [1.0, 1.0]]
    r.hsl.luminance.orange = 12.0
    r.hsl.hue.blue = -14.0
    r.hsl.saturation.aqua = 14.0
    r.colorGrading.highlights.hue = 185.0
    r.colorGrading.highlights.sat = 9.0
    r.effects.glowAmount = 12.0
    r.effects.glowThreshold = 78.0
    r.effects.grainAmount = 10.0
    r.effects.grainSize = 14.0


def _y2k_sony_cybershot(r: EditRecipe) -> None:
    r.basic.exposure = 0.10
    r.basic.temperature = -6.0
    r.basic.tint = -2.0
    r.basic.contrast = 16.0
    r.basic.highlights = 4.0
    r.basic.shadows = 10.0
    r.basic.clarity = 10.0
    r.basic.vibrance = 16.0
    r.basic.saturation = 4.0
    r.toneCurve.luma = [[0.0, 0.02], [0.22, 0.20], [0.78, 0.84], [1.0, 1.0]]
    r.hsl.saturation.blue = 18.0
    r.hsl.saturation.green = 12.0
    r.hsl.hue.green = 10.0
    r.calibration.blueHue = -12.0
    r.calibration.blueSat = 12.0
    r.colorGrading.shadows.hue = 205.0
    r.colorGrading.shadows.sat = 10.0
    r.effects.glowAmount = 10.0
    r.effects.grainAmount = 12.0
    r.effects.grainSize = 14.0


def _y2k_2000s_flash_party(r: EditRecipe) -> None:
    r.basic.exposure = 0.18
    r.basic.temperature = -4.0
    r.basic.contrast = 26.0
    r.basic.highlights = 14.0
    r.basic.shadows = -12.0
    r.basic.whites = 16.0
    r.basic.blacks = -14.0
    r.basic.clarity = 14.0
    r.basic.vibrance = 8.0
    r.toneCurve.luma = [[0.0, 0.02], [0.20, 0.14], [0.76, 0.85], [1.0, 1.0]]
    r.hsl.luminance.orange = 14.0
    r.colorGrading.shadows.hue = 220.0
    r.colorGrading.shadows.sat = 14.0
    r.effects.glowAmount = 14.0
    r.effects.glowThreshold = 80.0
    r.effects.grainAmount = 16.0
    r.effects.grainSize = 16.0
    r.effects.vignetteAmount = -20.0


def _y2k_2000s_dreamy_chrome(r: EditRecipe) -> None:
    r.basic.exposure = 0.16
    r.basic.temperature = -10.0
    r.basic.tint = 8.0
    r.basic.contrast = -2.0
    r.basic.highlights = -12.0
    r.basic.shadows = 24.0
    r.basic.whites = 14.0
    r.basic.vibrance = 10.0
    r.basic.saturation = -12.0
    r.toneCurve.luma = [[0.0, 0.06], [0.26, 0.27], [0.76, 0.83], [1.0, 0.99]]
    r.hsl.luminance.blue = 14.0
    r.hsl.saturation.green = -22.0
    r.colorGrading.shadows.hue = 235.0
    r.colorGrading.shadows.sat = 14.0
    r.colorGrading.highlights.hue = 200.0
    r.colorGrading.highlights.sat = 12.0
    r.effects.glowAmount = 28.0
    r.effects.glowRadius = 62.0
    r.effects.glowThreshold = 68.0
    r.effects.grainAmount = 10.0


def get_builtin_film_presets() -> list[dict[str, Any]]:
    """Return 70 curated built-in Film Simulation, Commercial Tone & Retro 70s-2000s presets across 12 collections."""
    return [
        # Retro 70s-80s (8)
        _mk_preset("retro_70s_sun_faded", "70s Sun-Faded Slide", "Retro 70s–80s", _retro_70s_sun_faded_slide, ["#54412a", "#c99a56", "#fae1aa"]),
        _mk_preset("retro_70s_disco_amber", "70s Disco Amber", "Retro 70s–80s", _retro_70s_disco_amber, ["#4a2c1a", "#d47d38", "#ffd48a"]),
        _mk_preset("retro_70s_groovy_earth", "70s Groovy Earth", "Retro 70s–80s", _retro_70s_groovy_earth, ["#473923", "#9c6d3e", "#e8cf9e"]),
        _mk_preset("retro_70s_super8", "70s Super 8 Home Movie", "Retro 70s–80s", _retro_70s_super8_movie, ["#524231", "#b59163", "#f0dbb4"]),
        _mk_preset("retro_80s_synthwave", "80s Miami Synthwave", "Retro 70s–80s", _retro_80s_miami_synthwave, ["#133b4d", "#06b6d4", "#f472b6"]),
        _mk_preset("retro_80s_vhs", "80s VHS Tape", "Retro 70s–80s", _retro_80s_vhs_tape, ["#2d453d", "#7a8c84", "#e3c8d8"]),
        _mk_preset("retro_80s_arcade", "80s Neon Arcade", "Retro 70s–80s", _retro_80s_neon_arcade, ["#101d3b", "#2563eb", "#fb7185"]),
        _mk_preset("retro_80s_polaroid", "80s Retro Polaroid", "Retro 70s–80s", _retro_80s_polaroid, ["#385452", "#9eb0a5", "#f5e8cc"]),
        # 90s & Y2K CCD (8)
        _mk_preset("retro_90s_disposable", "90s Disposable Flash", "90s & Y2K CCD", _retro_90s_disposable_flash, ["#1f402e", "#6b8f74", "#f7f1d5"]),
        _mk_preset("retro_90s_grunge", "90s Indie Grunge", "90s & Y2K CCD", _retro_90s_indie_grunge, ["#243330", "#63736e", "#c9cfc8"]),
        _mk_preset("retro_90s_bangkok", "90s Bangkok Nostalgia", "90s & Y2K CCD", _retro_90s_bangkok_nostalgia, ["#1f453b", "#c48c52", "#fae3b4"]),
        _mk_preset("retro_90s_magazine", "90s Magazine Gloss", "90s & Y2K CCD", _retro_90s_magazine_gloss, ["#1f2430", "#c94a58", "#f7f5f0"]),
        _mk_preset("retro_y2k_ixus", "Y2K Canon IXUS CCD", "90s & Y2K CCD", _y2k_canon_ixus_ccd, ["#324b5c", "#9ec9d1", "#fff2f5"]),
        _mk_preset("retro_y2k_cybershot", "Y2K Sony Cyber-shot", "90s & Y2K CCD", _y2k_sony_cybershot, ["#1a365d", "#3b82f6", "#e0f2fe"]),
        _mk_preset("retro_2000s_flash_party", "2000s Flash Party", "90s & Y2K CCD", _y2k_2000s_flash_party, ["#0f172a", "#475569", "#fff7ed"]),
        _mk_preset("retro_2000s_dreamy_chrome", "2000s Dreamy Chrome", "90s & Y2K CCD", _y2k_2000s_dreamy_chrome, ["#4c5480", "#a5b4fc", "#f0f9ff"]),
        # Wedding & Bridal (6)
        _mk_preset("tone_wedding_airy_ivory", "Airy Ivory", "Wedding & Bridal", _wedding_airy_ivory, ["#9ca3af", "#e8dfd5", "#fffcf7"]),
        _mk_preset("tone_wedding_warm_editorial", "Warm Editorial Wedding", "Wedding & Bridal", _wedding_warm_editorial, ["#4a4238", "#b8a084", "#f7ebd9"]),
        _mk_preset("tone_wedding_romantic_rose", "Romantic Rose Film", "Wedding & Bridal", _wedding_romantic_rose, ["#6b545c", "#d9a7b0", "#fff0f3"]),
        _mk_preset("tone_wedding_luxury_champagne", "Luxury Champagne", "Wedding & Bridal", _wedding_luxury_champagne, ["#463f38", "#c2b092", "#f9f1e1"]),
        _mk_preset("tone_wedding_golden_ceremony", "Golden Ceremony", "Wedding & Bridal", _wedding_golden_ceremony, ["#4c3d2c", "#d49b54", "#ffebc2"]),
        _mk_preset("tone_wedding_vogue_bw", "Classic Vogue B&W", "Wedding & Bridal", _wedding_vogue_bw, ["#111111", "#787878", "#f5f5f5"]),
        # Portrait & Skin Glow (6)
        _mk_preset("tone_portrait_creamy_milk", "Creamy Milk Skin", "Portrait & Skin Glow", _portrait_creamy_milk, ["#8c7c76", "#e6cfc3", "#fffaf7"]),
        _mk_preset("tone_portrait_korean_studio", "Korean Studio Clean", "Portrait & Skin Glow", _portrait_korean_studio, ["#5c6678", "#dce0e8", "#f8fbff"]),
        _mk_preset("tone_portrait_peach_sunkissed", "Peach Sun-Kissed", "Portrait & Skin Glow", _portrait_peach_sunkissed, ["#6b493c", "#e89f82", "#ffe5cf"]),
        _mk_preset("tone_portrait_soft_pastel", "Soft Pastel Dream", "Portrait & Skin Glow", _portrait_soft_pastel, ["#787ea6", "#d9b8cc", "#fff2f8"]),
        _mk_preset("tone_portrait_natural_commercial", "Natural Commercial", "Portrait & Skin Glow", _portrait_natural_commercial, ["#374151", "#c9a68b", "#f9fafb"]),
        _mk_preset("tone_portrait_warm_bronze", "Warm Bronze Glow", "Portrait & Skin Glow", _portrait_warm_bronze, ["#3b291e", "#b57445", "#f5d0a4"]),
        # Cafe & Travel (6)
        _mk_preset("tone_cafe_japanese_minimal", "Japanese Minimal Cafe", "Cafe & Travel", _cafe_japanese_minimal, ["#6b6862", "#c8bfb2", "#f5f2eb"]),
        _mk_preset("tone_travel_chiangmai_earthy", "Chiang Mai Earthy Green", "Cafe & Travel", _travel_chiangmai_earthy, ["#26382b", "#6e7d5a", "#e8d5b7"]),
        _mk_preset("tone_travel_beach_turquoise", "Beach Turquoise Summer", "Cafe & Travel", _travel_beach_turquoise, ["#135b6e", "#2ab7ca", "#ffe9c2"]),
        _mk_preset("tone_travel_autumn_maple", "Autumn Maple Warm", "Cafe & Travel", _travel_autumn_maple, ["#4f2617", "#cc5b27", "#ffd28a"]),
        _mk_preset("tone_travel_rainy_moody", "Rainy Day Moody", "Cafe & Travel", _travel_rainy_moody, ["#1e2b38", "#4d6475", "#b8c7d4"]),
        _mk_preset("tone_travel_european_cream", "European Cream Street", "Cafe & Travel", _travel_european_cream, ["#4f4a45", "#b5a694", "#f5ead8"]),
        # Moody & Fashion (6)
        _mk_preset("tone_moody_dark_emerald", "Dark Emerald Forest", "Moody & Fashion", _moody_dark_emerald, ["#0d261e", "#1f5946", "#a8c7bc"]),
        _mk_preset("tone_moody_matte_charcoal", "Matte Charcoal Editorial", "Moody & Fashion", _moody_matte_charcoal, ["#26292e", "#5b616b", "#c5cad1"]),
        _mk_preset("tone_moody_cyberpunk_neon", "Cyberpunk Neon Night", "Moody & Fashion", _moody_cyberpunk_neon, ["#121c38", "#0ea5e9", "#ec4899"]),
        _mk_preset("tone_moody_teal_amber", "Teal & Amber Cinema", "Moody & Fashion", _moody_teal_amber, ["#0f3b47", "#2b7a85", "#f5a553"]),
        _mk_preset("tone_moody_vintage_70s", "Vintage 70s Warm", "Moody & Fashion", _moody_vintage_70s, ["#4a3a26", "#b8894c", "#f2d6a2"]),
        _mk_preset("tone_moody_high_fashion", "High-Fashion Crisp", "Moody & Fashion", _moody_high_fashion, ["#141821", "#64748b", "#f8fafc"]),
        # Fujifilm (9)
        _mk_preset("film_fuji_classic_chrome", "Fuji Classic Chrome", "Fujifilm", _fuji_classic_chrome, ["#2d3b42", "#7d8c89", "#e8dfd1"]),
        _mk_preset("film_fuji_classic_neg", "Fuji Classic Neg", "Fujifilm", _fuji_classic_neg, ["#1f3b36", "#a66353", "#f0dec6"]),
        _mk_preset("film_fuji_classic_cuban", "Fuji Classic Cuban Neg", "Fujifilm", _fuji_classic_cuban_neg, ["#332a22", "#b87a4b", "#f5d7ab"]),
        _mk_preset("film_fuji_pro_400h", "Fuji Pro 400H", "Fujifilm", _fuji_pro_400h, ["#4d6968", "#a4c2bc", "#f2f5f2"]),
        _mk_preset("film_fuji_provia_100f", "Fuji Provia 100F", "Fujifilm", _fuji_provia_100f, ["#263b52", "#5d8aa8", "#edf4fa"]),
        _mk_preset("film_fuji_nostalgic_neg", "Fuji Nostalgic Neg", "Fujifilm", _fuji_nostalgic_neg, ["#364042", "#c4844e", "#fae0b4"]),
        _mk_preset("film_fuji_superia_400", "Fuji Superia 400", "Fujifilm", _fuji_superia_400, ["#22382f", "#5e8f75", "#e6ebd8"]),
        _mk_preset("film_fuji_velvia_50", "Fuji Velvia 50", "Fujifilm", _fuji_velvia_50, ["#1d2b53", "#2980b9", "#f39c12"]),
        _mk_preset("film_fuji_eterna", "Fuji Eterna Cinema", "Fujifilm", _fuji_eterna_cinema, ["#303840", "#77858c", "#d9dee0"]),
        # Kodak (6)
        _mk_preset("film_kodak_portra_160", "Kodak Portra 160", "Kodak", _kodak_portra_160, ["#574c45", "#d1b39d", "#faf0e6"]),
        _mk_preset("film_kodak_portra_400", "Kodak Portra 400", "Kodak", _kodak_portra_400, ["#4a403a", "#cfa484", "#fcecd9"]),
        _mk_preset("film_kodak_portra_800", "Kodak Portra 800", "Kodak", _kodak_portra_800, ["#3d3530", "#d4986a", "#ffe3b8"]),
        _mk_preset("film_kodak_gold_200", "Kodak Gold 200", "Kodak", _kodak_gold_200, ["#473720", "#d99b38", "#ffdf8c"]),
        _mk_preset("film_kodak_ultramax_400", "Kodak Ultramax 400", "Kodak", _kodak_ultramax_400, ["#253659", "#c97d42", "#fae1a0"]),
        _mk_preset("film_kodak_ektar_100", "Kodak Ektar 100", "Kodak", _kodak_ektar_100, ["#1f2e4d", "#c0392b", "#f5b041"]),
        # Cinema (3)
        _mk_preset("film_cinestill_800t", "CineStill 800T", "Cinema", _cinestill_800t, ["#0f2940", "#1e6f8c", "#ff6b4a"]),
        _mk_preset("film_cinestill_400d", "CineStill 400D", "Cinema", _cinestill_400d, ["#263b47", "#b88a68", "#ffd6a8"]),
        _mk_preset("film_kodak_2383", "Kodak 2383 Teal-Orange", "Cinema", _kodak_2383_teal_orange, ["#0d3642", "#2b6c7a", "#f29d4b"]),
        # Street & Classic (4)
        _mk_preset("film_ricoh_gr_positive", "Ricoh GR Positive Film", "Street & Classic", _ricoh_gr_positive, ["#1a1f26", "#4f6272", "#e0a96d"]),
        _mk_preset("film_kodachrome_64", "Kodachrome 64", "Street & Classic", _kodachrome_64, ["#2e251f", "#a85132", "#ebd3a0"]),
        _mk_preset("film_agfa_vista_200", "Agfa Vista 200", "Street & Classic", _agfa_vista_200, ["#293b36", "#c45b4d", "#f5e3c6"]),
        _mk_preset("film_polaroid_sx70", "Polaroid SX-70", "Street & Classic", _polaroid_sx70, ["#404a42", "#9e9878", "#ede5cc"]),
        # Asian Mood (4)
        _mk_preset("film_tokyo_blue", "Tokyo Blue (Pastel)", "Asian Mood", _tokyo_blue_pastel, ["#364f6b", "#7eb2dd", "#e6f2fa"]),
        _mk_preset("film_kyoto_warm", "Kyoto Warm Film", "Asian Mood", _kyoto_warm_film, ["#4a3c31", "#bd8f6a", "#f7e6ce"]),
        _mk_preset("film_wong_kar_wai", "Wong Kar-Wai 90s", "Asian Mood", _wong_kar_wai_90s, ["#133629", "#3b8c52", "#e8a838"]),
        _mk_preset("film_seoul_soft", "Seoul Soft Portrait", "Asian Mood", _seoul_soft_portrait, ["#6e6469", "#d6b8be", "#faf2f4"]),
        # B&W (4)
        _mk_preset("film_ilford_hp5", "Ilford HP5 Plus 400", "B&W", _ilford_hp5_400, ["#242424", "#787878", "#dedede"]),
        _mk_preset("film_kodak_trix", "Kodak Tri-X 400", "B&W", _kodak_trix_400, ["#121212", "#666666", "#f0f0f0"]),
        _mk_preset("film_fuji_acros", "Fuji Acros 100", "B&W", _fuji_acros_100, ["#171717", "#737373", "#ededed"]),
        _mk_preset("film_leica_monochrom", "Leica Monochrom", "B&W", _leica_monochrom, ["#0a0a0a", "#5c5c5c", "#fafafa"]),
    ]
