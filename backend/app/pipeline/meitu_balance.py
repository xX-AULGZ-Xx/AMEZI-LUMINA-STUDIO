"""Meitu-Balanced Perceptual Response Curves & Portrait Master Strength Helpers.

Provides non-linear perceptual response curves (t^1.35) so portrait sliders offer
silky, ultra-fine control across the 0-60% sweet spot while clamping 100% strictly
within anatomically realistic, natural-glow ceilings.
"""

from __future__ import annotations

from app.core.recipe import EditRecipe


def meitu_curve(value: float, power: float = 1.35, max_scale: float = 1.0) -> float:
    """Map [0..1] slider through a perceptual non-linear curve scaled to max_scale."""
    v = float(value)
    if v <= 1e-6:
        return 0.0
    if v >= 1.0:
        return float(max_scale)
    return float((v ** power) * max_scale)


def meitu_signed_curve(value: float, power: float = 1.35, max_scale: float = 1.0) -> float:
    """Map signed [-1..1] (or [-0.5..0.5]) slider symmetrically through perceptual curve."""
    v = float(value)
    if abs(v) <= 1e-6:
        return 0.0
    sign = 1.0 if v >= 0.0 else -1.0
    mag = min(1.0, abs(v))
    return float(sign * (mag ** power) * max_scale)


def get_portrait_master_strength(recipe: EditRecipe) -> float:
    """Read global Portrait AI Master Beauty multiplier [0..1] (default 1.0 for legacy recipes)."""
    rt = getattr(recipe, "retouch", None)
    if rt is None:
        return 1.0
    val = getattr(rt, "masterStrength", 1.0)
    if val is None:
        return 1.0
    return float(max(0.0, min(1.0, float(val))))
