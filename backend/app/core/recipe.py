"""Core non-destructive EditRecipe, Preset, and BatchExport models."""

from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class BasicSettings(BaseModel):
    temperature: float = Field(default=0.0, ge=-100.0, le=100.0)
    tint: float = Field(default=0.0, ge=-100.0, le=100.0)
    exposure: float = Field(default=0.0, ge=-5.0, le=5.0)
    contrast: float = Field(default=0.0, ge=-100.0, le=100.0)
    brightness: float = Field(default=0.0, ge=-100.0, le=100.0)
    highlights: float = Field(default=0.0, ge=-100.0, le=100.0)
    shadows: float = Field(default=0.0, ge=-100.0, le=100.0)
    whites: float = Field(default=0.0, ge=-100.0, le=100.0)
    blacks: float = Field(default=0.0, ge=-100.0, le=100.0)
    texture: float = Field(default=0.0, ge=-100.0, le=100.0)
    clarity: float = Field(default=0.0, ge=-100.0, le=100.0)
    structure: float = Field(default=0.0, ge=-100.0, le=100.0)
    dehaze: float = Field(default=0.0, ge=-100.0, le=100.0)
    vibrance: float = Field(default=0.0, ge=-100.0, le=100.0)
    saturation: float = Field(default=0.0, ge=-100.0, le=100.0)


class ToneCurveSettings(BaseModel):
    luma: list[list[float]] = Field(default_factory=lambda: [[0.0, 0.0], [1.0, 1.0]])
    rgb: list[list[float]] = Field(default_factory=lambda: [[0.0, 0.0], [1.0, 1.0]])
    r: list[list[float]] = Field(default_factory=lambda: [[0.0, 0.0], [1.0, 1.0]])
    g: list[list[float]] = Field(default_factory=lambda: [[0.0, 0.0], [1.0, 1.0]])
    b: list[list[float]] = Field(default_factory=lambda: [[0.0, 0.0], [1.0, 1.0]])


class HSLChannels(BaseModel):
    red: float = 0.0
    orange: float = 0.0
    yellow: float = 0.0
    green: float = 0.0
    aqua: float = 0.0
    blue: float = 0.0
    purple: float = 0.0
    magenta: float = 0.0


class HSLSettings(BaseModel):
    hue: HSLChannels = Field(default_factory=HSLChannels)
    saturation: HSLChannels = Field(default_factory=HSLChannels)
    luminance: HSLChannels = Field(default_factory=HSLChannels)


class ColorWheel(BaseModel):
    hue: float = Field(default=0.0, ge=0.0, le=360.0)
    sat: float = Field(default=0.0, ge=0.0, le=100.0)
    lum: float = Field(default=0.0, ge=-100.0, le=100.0)


class ColorGradingSettings(BaseModel):
    shadows: ColorWheel = Field(default_factory=ColorWheel)
    midtones: ColorWheel = Field(default_factory=ColorWheel)
    highlights: ColorWheel = Field(default_factory=ColorWheel)
    globalWheel: ColorWheel = Field(default_factory=ColorWheel)
    blending: float = Field(default=50.0, ge=0.0, le=100.0)
    balance: float = Field(default=0.0, ge=-100.0, le=100.0)


class DetailSettings(BaseModel):
    sharpening: float = Field(default=0.0, ge=0.0, le=100.0)
    sharpeningRadius: float = Field(default=1.0, ge=0.5, le=3.0)
    sharpeningThreshold: float = Field(default=12.0, ge=0.0, le=100.0)
    haloSuppression: float = Field(default=35.0, ge=0.0, le=100.0)
    noiseReduction: float = Field(default=0.0, ge=0.0, le=100.0)
    noiseReductionDetail: float = Field(default=50.0, ge=0.0, le=100.0)
    colorNoiseReduction: float = Field(default=0.0, ge=0.0, le=100.0)


class CropSettings(BaseModel):
    x: float = Field(default=0.0, ge=0.0, le=1.0)
    y: float = Field(default=0.0, ge=0.0, le=1.0)
    w: float = Field(default=1.0, ge=0.05, le=1.0)
    h: float = Field(default=1.0, ge=0.05, le=1.0)
    angleDeg: float = Field(default=0.0, ge=-45.0, le=45.0)
    rotate90: int = Field(default=0, ge=0, le=3)
    flipH: bool = False
    flipV: bool = False
    aspectRatio: str = "original"


class LutSettings(BaseModel):
    path: str | None = None
    intensity: float = Field(default=1.0, ge=0.0, le=1.0)


class RetouchSettings(BaseModel):
    enabled: bool = False
    masterStrength: float = Field(default=1.0, ge=0.0, le=1.0)
    beautyPreset: str = "custom"
    skinSmooth: float = Field(default=0.45, ge=0.0, le=1.0)
    texturePreserve: float = Field(default=0.70, ge=0.0, le=1.0)
    skinWhiten: float = Field(default=0.0, ge=0.0, le=1.0)
    skinRosy: float = Field(default=0.0, ge=0.0, le=1.0)
    blemishRemoval: float = Field(default=0.50, ge=0.0, le=1.0)
    evenSkinTone: float = Field(default=0.30, ge=0.0, le=1.0)
    darkCircleRemoval: float = Field(default=0.25, ge=0.0, le=1.0)
    eyeBrighten: float = Field(default=0.20, ge=0.0, le=1.0)
    teethWhiten: float = Field(default=0.25, ge=0.0, le=1.0)
    backdropClean: float = Field(default=0.0, ge=0.0, le=1.0)
    backdropWhiten: float = Field(default=0.0, ge=0.0, le=1.0)
    clothingDeWrinkle: float = Field(default=0.0, ge=0.0, le=1.0)
    eyeglassGlare: float = Field(default=0.0, ge=0.0, le=1.0)
    strayHairCleanup: float = Field(default=0.0, ge=0.0, le=1.0)


class BodyReshapeSettings(BaseModel):
    enabled: bool = False
    slimWaist: float = Field(default=0.0, ge=0.0, le=1.0)
    slimArms: float = Field(default=0.0, ge=0.0, le=1.0)
    slimLegs: float = Field(default=0.0, ge=0.0, le=1.0)
    headSize: float = Field(default=0.0, ge=-0.5, le=0.5)
    heightStretch: float = Field(default=0.0, ge=0.0, le=1.0)
    protectBackground: bool = True


class BackdropReplaceSettings(BaseModel):
    enabled: bool = False
    mode: Literal["solid", "gradient", "image"] = "gradient"
    colorPrimary: str = "#d8dce3"
    colorSecondary: str = "#6b7280"
    imagePath: str | None = None
    backdropBlur: float = Field(default=20.0, ge=0.0, le=100.0)
    edgeFeather: float = Field(default=1.5, ge=0.0, le=8.0)
    edgeShift: float = Field(default=0.0, ge=-5.0, le=5.0)
    spillSuppress: float = Field(default=0.45, ge=0.0, le=1.0)


class FaceReshapeSettings(BaseModel):
    enabled: bool = False
    faceSlim: float = Field(default=0.0, ge=0.0, le=1.0)
    jawline: float = Field(default=0.0, ge=0.0, le=1.0)
    cheekbone: float = Field(default=0.0, ge=0.0, le=1.0)
    eyeEnlarge: float = Field(default=0.0, ge=0.0, le=1.0)
    noseSlim: float = Field(default=0.0, ge=0.0, le=1.0)
    smile: float = Field(default=0.0, ge=0.0, le=1.0)
    chinLength: float = Field(default=0.0, ge=-1.0, le=1.0)


class ColorTransferSettings(BaseModel):
    enabled: bool = False
    referencePath: str | None = None
    strength: float = Field(default=0.65, ge=0.0, le=1.0)
    lumaMatch: float = Field(default=0.45, ge=0.0, le=1.0)
    protectSkin: bool = True


class RawSettings(BaseModel):
    processVersion: Literal["v7", "v6", "v5"] = "v7"
    profile: str = "pro_standard"
    baseCurve: Literal["film_standard", "film_high_contrast", "film_extra_shadow", "linear"] = "film_standard"
    profileAmount: float = Field(default=1.0, ge=0.0, le=1.5)
    wbPreset: Literal["as_shot", "daylight", "cloudy", "shade", "tungsten", "fluorescent", "flash", "custom"] = "as_shot"
    highlightMode: Literal["clip", "blend", "rebuild"] = "blend"
    chromaticAberration: bool = True
    hotPixelClean: bool = False
    captureSharpening: Literal["off", "natural", "capture_one", "crisp"] = "capture_one"


class MaskAdjustments(BaseModel):
    exposure: float = Field(default=0.0, ge=-4.0, le=4.0)
    contrast: float = Field(default=0.0, ge=-100.0, le=100.0)
    highlights: float = Field(default=0.0, ge=-100.0, le=100.0)
    shadows: float = Field(default=0.0, ge=-100.0, le=100.0)
    whites: float = Field(default=0.0, ge=-100.0, le=100.0)
    blacks: float = Field(default=0.0, ge=-100.0, le=100.0)
    temperature: float = Field(default=0.0, ge=-100.0, le=100.0)
    tint: float = Field(default=0.0, ge=-100.0, le=100.0)
    saturation: float = Field(default=0.0, ge=-100.0, le=100.0)
    dehaze: float = Field(default=0.0, ge=-100.0, le=100.0)
    clarity: float = Field(default=0.0, ge=-100.0, le=100.0)
    texture: float = Field(default=0.0, ge=-100.0, le=100.0)
    sharpness: float = Field(default=0.0, ge=-100.0, le=100.0)


class MaskRadialGeometry(BaseModel):
    cx: float = Field(default=0.5, ge=0.0, le=1.0)
    cy: float = Field(default=0.5, ge=0.0, le=1.0)
    rx: float = Field(default=0.25, ge=0.02, le=1.5)
    ry: float = Field(default=0.25, ge=0.02, le=1.5)
    angleDeg: float = Field(default=0.0, ge=-180.0, le=180.0)


class MaskLinearGeometry(BaseModel):
    x0: float = Field(default=0.5, ge=0.0, le=1.0)
    y0: float = Field(default=0.15, ge=0.0, le=1.0)
    x1: float = Field(default=0.5, ge=0.0, le=1.0)
    y1: float = Field(default=0.65, ge=0.0, le=1.0)


class MaskBrushStroke(BaseModel):
    points: list[list[float]] = Field(default_factory=list)
    radius: float = Field(default=0.05, ge=0.005, le=0.5)
    feather: float = Field(default=0.5, ge=0.0, le=1.0)
    erase: bool = False
    flow: float = Field(default=1.0, ge=0.05, le=1.0)
    density: float = Field(default=1.0, ge=0.05, le=1.0)
    autoMask: bool = False
    autoMaskSensitivity: float = Field(default=55.0, ge=0.0, le=100.0)


class MaskRangeSettings(BaseModel):
    mode: Literal["off", "luminance", "color"] = "off"
    lumaMin: float = Field(default=0.0, ge=0.0, le=1.0)
    lumaMax: float = Field(default=1.0, ge=0.0, le=1.0)
    lumaSmooth: float = Field(default=0.15, ge=0.01, le=0.5)
    colorHue: float = Field(default=30.0, ge=0.0, le=360.0)
    colorSat: float = Field(default=0.5, ge=0.0, le=1.0)
    colorTolerance: float = Field(default=0.35, ge=0.05, le=1.0)
    colorSmooth: float = Field(default=0.20, ge=0.01, le=0.5)


class MaskObjectBox(BaseModel):
    x: float = Field(default=0.0, ge=0.0, le=1.0)
    y: float = Field(default=0.0, ge=0.0, le=1.0)
    w: float = Field(default=0.0, ge=0.0, le=1.0)
    h: float = Field(default=0.0, ge=0.0, le=1.0)


class LocalMaskLayer(BaseModel):
    id: str
    name: str = "Mask"
    type: Literal[
        "radial",
        "linear",
        "brush",
        "ai_subject",
        "ai_background",
        "ai_sky",
        "ai_skin",
        "ai_face_skin",
        "ai_eyes",
        "ai_eyebrows",
        "ai_lips",
        "ai_teeth",
        "ai_hair",
        "ai_clothing",
        "ai_depth",
        "ai_object",
        "color_range",
        "luminance_range",
    ] = "radial"
    enabled: bool = True
    invert: bool = False
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)
    feather: float = Field(default=0.5, ge=0.0, le=1.0)
    edgeShift: float = Field(default=0.0, ge=-1.0, le=1.0)
    personIndex: int = Field(default=-1, ge=-1, le=15)
    radial: MaskRadialGeometry = Field(default_factory=MaskRadialGeometry)
    linear: MaskLinearGeometry = Field(default_factory=MaskLinearGeometry)
    objectBox: MaskObjectBox = Field(default_factory=MaskObjectBox)
    strokes: list[MaskBrushStroke] = Field(default_factory=list)
    rangeMask: MaskRangeSettings = Field(default_factory=MaskRangeSettings)
    adjustments: MaskAdjustments = Field(default_factory=MaskAdjustments)


class HealSpot(BaseModel):
    id: str
    mode: Literal["heal", "clone", "erase"] = "heal"
    points: list[list[float]] = Field(default_factory=list)
    srcOffset: list[float] = Field(default_factory=lambda: [0.06, 0.0])
    radius: float = Field(default=0.018, ge=0.003, le=0.18)
    feather: float = Field(default=0.45, ge=0.0, le=1.0)
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)
    autoSource: bool = False


class EffectsSettings(BaseModel):
    vignetteAmount: float = Field(default=0.0, ge=-100.0, le=100.0)
    vignetteMidpoint: float = Field(default=50.0, ge=0.0, le=100.0)
    vignetteRoundness: float = Field(default=0.0, ge=-100.0, le=100.0)
    vignetteFeather: float = Field(default=50.0, ge=0.0, le=100.0)
    grainStyle: Literal["fine", "silver_rich", "soft", "cubic", "harsh", "color_negative"] = "cubic"
    grainAmount: float = Field(default=0.0, ge=0.0, le=100.0)
    grainSize: float = Field(default=25.0, ge=1.0, le=100.0)
    grainRoughness: float = Field(default=50.0, ge=0.0, le=100.0)
    grainColor: float = Field(default=0.0, ge=0.0, le=100.0)
    glowStyle: Literal["bloom", "diffusion", "gentle_aura", "cinematic_glow", "directional"] = "bloom"
    glowAmount: float = Field(default=0.0, ge=0.0, le=100.0)
    glowRadius: float = Field(default=50.0, ge=5.0, le=100.0)
    glowThreshold: float = Field(default=65.0, ge=10.0, le=98.0)
    glowHue: float = Field(default=38.0, ge=0.0, le=360.0)
    glowSat: float = Field(default=0.0, ge=0.0, le=100.0)
    glowDirection: float = Field(default=0.0, ge=0.0, le=180.0)
    halationAmount: float = Field(default=0.0, ge=0.0, le=100.0)
    halationSpread: float = Field(default=45.0, ge=5.0, le=100.0)
    halationThreshold: float = Field(default=78.0, ge=25.0, le=99.0)
    halationHue: float = Field(default=0.0, ge=-30.0, le=30.0)
    flareStyle: Literal["sunburst", "anamorphic", "backlight"] = "sunburst"
    flareAmount: float = Field(default=0.0, ge=0.0, le=100.0)
    flareSize: float = Field(default=55.0, ge=10.0, le=100.0)
    flareAngle: float = Field(default=0.0, ge=-180.0, le=180.0)
    flareWarmth: float = Field(default=25.0, ge=-100.0, le=100.0)
    flareX: float = Field(default=0.82, ge=-0.25, le=1.25)
    flareY: float = Field(default=0.18, ge=-0.25, le=1.25)


class CalibrationSettings(BaseModel):
    shadowsTint: float = Field(default=0.0, ge=-100.0, le=100.0)
    redHue: float = Field(default=0.0, ge=-100.0, le=100.0)
    redSat: float = Field(default=0.0, ge=-100.0, le=100.0)
    greenHue: float = Field(default=0.0, ge=-100.0, le=100.0)
    greenSat: float = Field(default=0.0, ge=-100.0, le=100.0)
    blueHue: float = Field(default=0.0, ge=-100.0, le=100.0)
    blueSat: float = Field(default=0.0, ge=-100.0, le=100.0)


class PointColorSwatch(BaseModel):
    id: str = "pc_1"
    srcHue: float = Field(default=0.0, ge=0.0, le=360.0)
    srcSat: float = Field(default=0.5, ge=0.0, le=1.0)
    srcLum: float = Field(default=0.5, ge=0.0, le=1.0)
    hueShift: float = Field(default=0.0, ge=-100.0, le=100.0)
    satShift: float = Field(default=0.0, ge=-100.0, le=100.0)
    lumShift: float = Field(default=0.0, ge=-100.0, le=100.0)
    range: float = Field(default=50.0, ge=10.0, le=100.0)
    enabled: bool = True


class LensTransformSettings(BaseModel):
    profileEnabled: bool = False
    profileId: str = "auto"
    profileDistortion: float = Field(default=100.0, ge=0.0, le=200.0)
    profileVignette: float = Field(default=100.0, ge=0.0, le=200.0)
    distortion: float = Field(default=0.0, ge=-100.0, le=100.0)
    vertical: float = Field(default=0.0, ge=-100.0, le=100.0)
    horizontal: float = Field(default=0.0, ge=-100.0, le=100.0)
    aspect: float = Field(default=0.0, ge=-100.0, le=100.0)
    scale: float = Field(default=100.0, ge=50.0, le=150.0)
    vignetteFix: float = Field(default=0.0, ge=-100.0, le=100.0)


class AiDenoiseSettings(BaseModel):
    enabled: bool = False
    luminance: float = Field(default=0.45, ge=0.0, le=1.0)
    color: float = Field(default=0.5, ge=0.0, le=1.0)
    detailRecovery: float = Field(default=0.35, ge=0.0, le=1.0)


class LensBlurSettings(BaseModel):
    enabled: bool = False
    blurAmount: float = Field(default=0.45, ge=0.0, le=1.0)
    focusX: float = Field(default=0.5, ge=0.0, le=1.0)
    focusY: float = Field(default=0.42, ge=0.0, le=1.0)
    focalRange: float = Field(default=0.25, ge=0.05, le=1.0)
    bokehBoost: float = Field(default=0.35, ge=0.0, le=1.0)
    visualizeDepth: bool = False


class MakeupSettings(BaseModel):
    enabled: bool = False
    preset: str = "custom"
    lipAmount: float = Field(default=0.0, ge=0.0, le=1.0)
    lipColor: str = "#c84b5c"
    lipGloss: float = Field(default=0.0, ge=0.0, le=1.0)
    blushAmount: float = Field(default=0.0, ge=0.0, le=1.0)
    blushColor: str = "#e87a7a"
    eyeshadowAmount: float = Field(default=0.0, ge=0.0, le=1.0)
    eyeshadowColor: str = "#8a5a44"
    eyebrowAmount: float = Field(default=0.0, ge=0.0, le=1.0)
    contourAmount: float = Field(default=0.0, ge=0.0, le=1.0)


class RelightingSettings(BaseModel):
    enabled: bool = False
    preset: str = "custom"
    lightX: float = Field(default=0.28, ge=0.0, le=1.0)
    lightY: float = Field(default=0.25, ge=0.0, le=1.0)
    keyIntensity: float = Field(default=0.45, ge=0.0, le=1.0)
    keyColor: str = "#fff4e6"
    softness: float = Field(default=0.55, ge=0.1, le=1.0)
    rimIntensity: float = Field(default=0.0, ge=0.0, le=1.0)
    rimColor: str = "#ffd9a8"
    fillIntensity: float = Field(default=0.0, ge=-0.5, le=0.5)


class SkyReplaceSettings(BaseModel):
    enabled: bool = False
    preset: Literal[
        "clear_blue",
        "golden_hour",
        "dramatic_sunset",
        "soft_clouds",
        "pink_dusk",
        "starry_night",
        "custom",
    ] = "golden_hour"
    imagePath: str | None = None
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)
    skyScale: float = Field(default=1.0, ge=1.0, le=2.5)
    horizonShift: float = Field(default=0.0, ge=-0.5, le=0.5)
    horizonBlend: float = Field(default=0.3, ge=0.0, le=1.0)
    flipHorizontal: bool = False
    skyDefocus: float = Field(default=0.15, ge=0.0, le=1.0)
    skyBrightness: float = Field(default=0.0, ge=-1.0, le=1.0)
    skyTemp: float = Field(default=0.0, ge=-1.0, le=1.0)
    foregroundRelight: float = Field(default=0.35, ge=0.0, le=1.0)
    relightColor: float = Field(default=0.35, ge=0.0, le=1.0)
    relightExposure: float = Field(default=0.25, ge=0.0, le=1.0)
    edgeSpillFix: float = Field(default=0.45, ge=0.0, le=1.0)
    skyThreshold: float = Field(default=0.5, ge=0.1, le=0.9)
    edgeFeather: float = Field(default=0.3, ge=0.0, le=1.0)
    edgeShift: float = Field(default=0.0, ge=-1.0, le=1.0)
    visualizeMask: bool = False


class EditRecipe(BaseModel):
    version: str = "1.0"
    raw: RawSettings = Field(default_factory=RawSettings)
    basic: BasicSettings = Field(default_factory=BasicSettings)
    toneCurve: ToneCurveSettings = Field(default_factory=ToneCurveSettings)
    hsl: HSLSettings = Field(default_factory=HSLSettings)
    colorGrading: ColorGradingSettings = Field(default_factory=ColorGradingSettings)
    detail: DetailSettings = Field(default_factory=DetailSettings)
    crop: CropSettings = Field(default_factory=CropSettings)
    lut: LutSettings = Field(default_factory=LutSettings)
    retouch: RetouchSettings = Field(default_factory=RetouchSettings)
    faceReshape: FaceReshapeSettings = Field(default_factory=FaceReshapeSettings)
    bodyReshape: BodyReshapeSettings = Field(default_factory=BodyReshapeSettings)
    backdropReplace: BackdropReplaceSettings = Field(default_factory=BackdropReplaceSettings)
    aiDenoise: AiDenoiseSettings = Field(default_factory=AiDenoiseSettings)
    lensBlur: LensBlurSettings = Field(default_factory=LensBlurSettings)
    makeup: MakeupSettings = Field(default_factory=MakeupSettings)
    relighting: RelightingSettings = Field(default_factory=RelightingSettings)
    skyReplace: SkyReplaceSettings = Field(default_factory=SkyReplaceSettings)
    colorTransfer: ColorTransferSettings = Field(default_factory=ColorTransferSettings)
    masks: list[LocalMaskLayer] = Field(default_factory=list)
    healSpots: list[HealSpot] = Field(default_factory=list)
    effects: EffectsSettings = Field(default_factory=EffectsSettings)
    calibration: CalibrationSettings = Field(default_factory=CalibrationSettings)
    pointColor: list[PointColorSwatch] = Field(default_factory=list)
    lensTransform: LensTransformSettings = Field(default_factory=LensTransformSettings)


class WatermarkSettings(BaseModel):
    enabled: bool = False
    mode: Literal["text", "image"] = "text"
    text: str = "AMEZI Lumina Studio"
    imagePath: str | None = None
    opacity: float = Field(default=0.5, ge=0.0, le=1.0)
    position: Literal[
        "top-left",
        "top-center",
        "top-right",
        "center-left",
        "center",
        "center-right",
        "bottom-left",
        "bottom-center",
        "bottom-right",
    ] = "bottom-right"
    scale: float = Field(default=0.15, ge=0.005, le=1.5)
    marginPct: float = Field(default=3.0, ge=0.0, le=25.0)
    offsetXPct: float = Field(default=0.0, ge=-50.0, le=50.0)
    offsetYPct: float = Field(default=0.0, ge=-50.0, le=50.0)


class ExportSettings(BaseModel):
    outputDir: str
    sameFolderAsOriginal: bool = False
    openFolderWhenDone: bool = False
    recipeLabel: str | None = None
    subfolder: str | None = None
    conflictMode: Literal["unique", "overwrite", "skip"] = "unique"
    seqStart: int = Field(default=1, ge=0, le=999999)
    format: Literal["jpeg", "webp", "png", "png16", "tiff8", "tiff16"] = "jpeg"
    quality: int = Field(default=92, ge=1, le=100)
    limitFileSizeKb: int | None = Field(default=None, ge=20, le=50000)
    filenameTemplate: str = "{orig}_{seq}"
    resizeMode: Literal["none", "long_edge", "short_edge", "fit", "megapixels"] = "none"
    resizeLongEdge: int | None = Field(default=None, ge=256, le=16000)
    resizeWidth: int | None = Field(default=None, ge=64, le=16000)
    resizeHeight: int | None = Field(default=None, ge=64, le=16000)
    resizeMegapixels: float | None = Field(default=None, ge=0.5, le=150.0)
    dontEnlarge: bool = True
    aiUpscale: Literal["off", "2x"] = "off"
    concurrency: int = Field(default=3, ge=1, le=4)
    dpi: int = Field(default=300, ge=36, le=1200)
    outputSharpening: Literal["none", "screen", "print", "matte", "glossy"] = "screen"
    sharpeningAmount: Literal["low", "standard", "high"] = "standard"
    colorSpace: Literal["sRGB", "DisplayP3", "AdobeRGB", "ProPhotoRGB"] = "sRGB"
    metadataMode: Literal["all", "copyright", "strip"] = "all"
    copyright: str = ""
    creator: str = ""
    watermark: WatermarkSettings = Field(default_factory=WatermarkSettings)
