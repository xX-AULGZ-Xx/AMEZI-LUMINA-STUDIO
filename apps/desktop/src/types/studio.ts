export interface BasicSettings {
  temperature: number;
  tint: number;
  exposure: number;
  contrast: number;
  brightness?: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  texture: number;
  clarity: number;
  structure?: number;
  dehaze: number;
  vibrance: number;
  saturation: number;
}

export interface ToneCurveSettings {
  luma?: [number, number][];
  rgb: [number, number][];
  r: [number, number][];
  g: [number, number][];
  b: [number, number][];
}

export interface HSLChannels {
  red: number;
  orange: number;
  yellow: number;
  green: number;
  aqua: number;
  blue: number;
  purple: number;
  magenta: number;
}

export interface ColorWheel {
  hue: number;
  sat: number;
  lum: number;
}

export interface FaceReshapeSettings {
  enabled: boolean;
  faceSlim: number;
  jawline: number;
  cheekbone: number;
  eyeEnlarge: number;
  noseSlim: number;
  smile: number;
  chinLength: number;
}

export interface BodyReshapeSettings {
  enabled: boolean;
  slimWaist: number;
  slimArms: number;
  slimLegs: number;
  headSize: number;
  heightStretch: number;
  protectBackground: boolean;
}

export interface BackdropReplaceSettings {
  enabled: boolean;
  mode: "solid" | "gradient" | "image";
  colorPrimary: string;
  colorSecondary: string;
  imagePath: string | null;
  backdropBlur: number;
  edgeFeather: number;
  edgeShift: number;
  spillSuppress: number;
}

export interface ColorTransferSettings {
  enabled: boolean;
  referencePath: string | null;
  strength: number;
  lumaMatch: number;
  protectSkin: boolean;
}

export interface RawSettings {
  processVersion?: "v7" | "v6" | "v5";
  profile: string;
  baseCurve?: "film_standard" | "film_high_contrast" | "film_extra_shadow" | "linear";
  profileAmount?: number;
  wbPreset: "as_shot" | "daylight" | "cloudy" | "shade" | "tungsten" | "fluorescent" | "flash" | "custom";
  highlightMode: "clip" | "blend" | "rebuild";
  chromaticAberration: boolean;
  hotPixelClean: boolean;
  captureSharpening?: "off" | "natural" | "capture_one" | "crisp";
}

export interface CameraProfileEntry {
  id: string;
  name: string;
  group: string;
  cameraRestriction?: string | null;
  path?: string;
}

export interface EditRecipe {
  version: string;
  raw?: RawSettings;
  basic: BasicSettings;
  toneCurve: ToneCurveSettings;
  hsl: {
    hue: HSLChannels;
    saturation: HSLChannels;
    luminance: HSLChannels;
  };
  colorGrading: {
    shadows: ColorWheel;
    midtones: ColorWheel;
    highlights: ColorWheel;
    globalWheel?: ColorWheel;
    blending?: number;
    balance?: number;
  };
  detail: {
    sharpening: number;
    sharpeningRadius?: number;
    sharpeningThreshold?: number;
    haloSuppression?: number;
    noiseReduction: number;
    noiseReductionDetail?: number;
    colorNoiseReduction: number;
  };
  crop: {
    x: number;
    y: number;
    w: number;
    h: number;
    angleDeg: number;
    rotate90?: number;
    flipH?: boolean;
    flipV?: boolean;
    aspectRatio?: string;
  };
  lut: {
    path: string | null;
    intensity: number;
  };
  retouch: {
    enabled: boolean;
    masterStrength?: number;
    beautyPreset?: string;
    skinSmooth: number;
    texturePreserve: number;
    skinWhiten?: number;
    skinRosy?: number;
    blemishRemoval: number;
    evenSkinTone: number;
    darkCircleRemoval?: number;
    eyeBrighten: number;
    teethWhiten: number;
    backdropClean?: number;
    backdropWhiten?: number;
    clothingDeWrinkle?: number;
    eyeglassGlare?: number;
    strayHairCleanup?: number;
  };
  faceReshape?: FaceReshapeSettings;
  bodyReshape?: BodyReshapeSettings;
  backdropReplace?: BackdropReplaceSettings;
  aiDenoise?: AiDenoiseSettings;
  lensBlur?: LensBlurSettings;
  makeup?: MakeupSettings;
  relighting?: RelightingSettings;
  skyReplace?: SkyReplaceSettings;
  colorTransfer?: ColorTransferSettings;
  masks?: LocalMaskLayer[];
  healSpots?: HealSpot[];
  effects?: EffectsSettings;
  calibration?: CalibrationSettings;
  pointColor?: PointColorSwatch[];
  lensTransform?: LensTransformSettings;
}

export interface CullInfo {
  sharpness: number;
  status: "sharp" | "soft" | "blink";
  eyesClosed: boolean;
  faceCount: number;
  burstGroup: number | null;
  burstRank: number;
  burstSize: number;
}

export interface AiDenoiseSettings {
  enabled: boolean;
  luminance: number;
  color: number;
  detailRecovery: number;
}

export const defaultAiDenoise = (): AiDenoiseSettings => ({
  enabled: false,
  luminance: 0.45,
  color: 0.5,
  detailRecovery: 0.35,
});

export interface LensBlurSettings {
  enabled: boolean;
  blurAmount: number;
  focusX: number;
  focusY: number;
  focalRange: number;
  bokehBoost: number;
  visualizeDepth: boolean;
}

export const defaultLensBlur = (): LensBlurSettings => ({
  enabled: false,
  blurAmount: 0.45,
  focusX: 0.5,
  focusY: 0.42,
  focalRange: 0.25,
  bokehBoost: 0.35,
  visualizeDepth: false,
});

export interface MakeupSettings {
  enabled: boolean;
  preset: string;
  lipAmount: number;
  lipColor: string;
  lipGloss: number;
  blushAmount: number;
  blushColor: string;
  eyeshadowAmount: number;
  eyeshadowColor: string;
  eyebrowAmount: number;
  contourAmount: number;
}

export const defaultMakeup = (): MakeupSettings => ({
  enabled: false,
  preset: "custom",
  lipAmount: 0,
  lipColor: "#c84b5c",
  lipGloss: 0,
  blushAmount: 0,
  blushColor: "#e87a7a",
  eyeshadowAmount: 0,
  eyeshadowColor: "#8a5a44",
  eyebrowAmount: 0,
  contourAmount: 0,
});

export interface RelightingSettings {
  enabled: boolean;
  preset: string;
  lightX: number;
  lightY: number;
  keyIntensity: number;
  keyColor: string;
  softness: number;
  rimIntensity: number;
  rimColor: string;
  fillIntensity: number;
}

export const defaultRelighting = (): RelightingSettings => ({
  enabled: false,
  preset: "custom",
  lightX: 0.28,
  lightY: 0.25,
  keyIntensity: 0.45,
  keyColor: "#fff4e6",
  softness: 0.55,
  rimIntensity: 0,
  rimColor: "#ffd9a8",
  fillIntensity: 0,
});

export interface SkyReplaceSettings {
  enabled: boolean;
  preset:
    | "clear_blue"
    | "golden_hour"
    | "dramatic_sunset"
    | "soft_clouds"
    | "pink_dusk"
    | "starry_night"
    | "custom";
  imagePath: string | null;
  opacity?: number;
  skyScale?: number;
  horizonShift: number;
  horizonBlend?: number;
  flipHorizontal: boolean;
  skyDefocus: number;
  skyBrightness: number;
  skyTemp: number;
  foregroundRelight: number;
  relightColor?: number;
  relightExposure?: number;
  edgeSpillFix?: number;
  skyThreshold?: number;
  edgeFeather: number;
  edgeShift: number;
  visualizeMask?: boolean;
}

export const defaultSkyReplace = (): SkyReplaceSettings => ({
  enabled: false,
  preset: "golden_hour",
  imagePath: null,
  opacity: 1.0,
  skyScale: 1.0,
  horizonShift: 0,
  horizonBlend: 0.3,
  flipHorizontal: false,
  skyDefocus: 0.15,
  skyBrightness: 0,
  skyTemp: 0,
  foregroundRelight: 0.35,
  relightColor: 0.35,
  relightExposure: 0.25,
  edgeSpillFix: 0.45,
  skyThreshold: 0.5,
  edgeFeather: 0.3,
  edgeShift: 0,
  visualizeMask: false,
});

export interface PointColorSwatch {
  id: string;
  srcHue: number;
  srcSat: number;
  srcLum: number;
  hueShift: number;
  satShift: number;
  lumShift: number;
  range: number;
  enabled: boolean;
}

export interface LensTransformSettings {
  profileEnabled?: boolean;
  profileId?: string;
  profileDistortion?: number;
  profileVignette?: number;
  distortion: number;
  vertical: number;
  horizontal: number;
  aspect: number;
  scale: number;
  vignetteFix: number;
}

export const defaultLensTransform = (): LensTransformSettings => ({
  profileEnabled: false,
  profileId: "auto",
  profileDistortion: 100,
  profileVignette: 100,
  distortion: 0,
  vertical: 0,
  horizontal: 0,
  aspect: 0,
  scale: 100,
  vignetteFix: 0,
});

export interface SnapshotItem {
  id: string;
  virtualCopyId: string;
  name: string;
  recipe: EditRecipe;
  createdAt: string;
}

export interface CalibrationSettings {
  shadowsTint: number;
  redHue: number;
  redSat: number;
  greenHue: number;
  greenSat: number;
  blueHue: number;
  blueSat: number;
}

export const defaultCalibration = (): CalibrationSettings => ({
  shadowsTint: 0,
  redHue: 0,
  redSat: 0,
  greenHue: 0,
  greenSat: 0,
  blueHue: 0,
  blueSat: 0,
});

export interface EffectsSettings {
  vignetteAmount: number;
  vignetteMidpoint: number;
  vignetteRoundness: number;
  vignetteFeather: number;
  grainStyle?: "fine" | "silver_rich" | "soft" | "cubic" | "harsh" | "color_negative";
  grainAmount: number;
  grainSize: number;
  grainRoughness: number;
  grainColor?: number;
  glowStyle?: "bloom" | "diffusion" | "gentle_aura" | "cinematic_glow" | "directional";
  glowAmount: number;
  glowRadius: number;
  glowThreshold: number;
  glowHue?: number;
  glowSat?: number;
  glowDirection?: number;
  halationAmount: number;
  halationSpread: number;
  halationThreshold: number;
  halationHue: number;
  flareStyle: "sunburst" | "anamorphic" | "backlight";
  flareAmount: number;
  flareSize: number;
  flareAngle: number;
  flareWarmth: number;
  flareX: number;
  flareY: number;
}

export const defaultEffects = (): EffectsSettings => ({
  vignetteAmount: 0,
  vignetteMidpoint: 50,
  vignetteRoundness: 0,
  vignetteFeather: 50,
  grainStyle: "cubic",
  grainAmount: 0,
  grainSize: 25,
  grainRoughness: 50,
  grainColor: 0,
  glowStyle: "bloom",
  glowAmount: 0,
  glowRadius: 50,
  glowThreshold: 65,
  glowHue: 38,
  glowSat: 0,
  glowDirection: 0,
  halationAmount: 0,
  halationSpread: 45,
  halationThreshold: 78,
  halationHue: 0,
  flareStyle: "sunburst",
  flareAmount: 0,
  flareSize: 55,
  flareAngle: 0,
  flareWarmth: 25,
  flareX: 0.82,
  flareY: 0.18,
});

export interface HealSpot {
  id: string;
  mode: "heal" | "clone" | "erase";
  points: [number, number][];
  srcOffset: [number, number];
  radius: number;
  feather: number;
  opacity: number;
  autoSource?: boolean;
}

export interface LocalMaskAdjustments {
  exposure: number;
  contrast: number;
  brightness?: number;
  highlights: number;
  shadows: number;
  whites?: number;
  blacks?: number;
  temperature: number;
  tint: number;
  saturation: number;
  dehaze: number;
  clarity?: number;
  texture?: number;
  sharpness?: number;
}

export interface LocalMaskBrushStroke {
  points: [number, number][];
  radius: number;
  feather: number;
  erase: boolean;
  flow?: number;
  density?: number;
  autoMask?: boolean;
  autoMaskSensitivity?: number;
}

export interface LocalMaskRangeSettings {
  mode: "off" | "luminance" | "color";
  lumaMin: number;
  lumaMax: number;
  lumaSmooth: number;
  colorHue: number;
  colorSat: number;
  colorTolerance: number;
  colorSmooth: number;
}

export const defaultMaskRange = (): LocalMaskRangeSettings => ({
  mode: "off",
  lumaMin: 0.0,
  lumaMax: 1.0,
  lumaSmooth: 0.15,
  colorHue: 30.0,
  colorSat: 0.5,
  colorTolerance: 0.35,
  colorSmooth: 0.2,
});

export interface LocalMaskLayer {
  id: string;
  name: string;
  type:
    | "radial"
    | "linear"
    | "brush"
    | "ai_subject"
    | "ai_background"
    | "ai_sky"
    | "ai_skin"
    | "ai_face_skin"
    | "ai_eyes"
    | "ai_eyebrows"
    | "ai_lips"
    | "ai_teeth"
    | "ai_hair"
    | "ai_clothing"
    | "ai_depth"
    | "ai_object"
    | "color_range"
    | "luminance_range";
  enabled: boolean;
  invert: boolean;
  opacity: number;
  feather: number;
  edgeShift?: number;
  personIndex?: number;
  radial: { cx: number; cy: number; rx: number; ry: number; angleDeg: number };
  linear: { x0: number; y0: number; x1: number; y1: number };
  objectBox?: { x: number; y: number; w: number; h: number };
  strokes: LocalMaskBrushStroke[];
  rangeMask?: LocalMaskRangeSettings;
  adjustments: LocalMaskAdjustments;
}

export const defaultMaskAdjustments = (): LocalMaskAdjustments => ({
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  dehaze: 0,
  clarity: 0,
  texture: 0,
  sharpness: 0,
});

export interface CatalogItem {
  id: string;
  assetId: string;
  copyName: string;
  isMaster: boolean;
  rating: number;
  colorLabel: string;
  pickFlag: "pick" | "reject" | "unflagged";
  recipe: EditRecipe;
  updatedAt: string;
  filePath: string;
  fileName: string;
  fileHash: string;
  captureTime: string | null;
  cameraModel: string | null;
  lensModel: string | null;
  iso: number | null;
  shutter: string | null;
  aperture: number | null;
  focalLength: number | null;
  width: number;
  height: number;
  keywords: string[];
  cullInfo?: CullInfo | null;
  clientNote?: string;
}

export type TetherSourceMode =
  | "folder"
  | "usb_wpd"
  | "digicamcontrol"
  | "canon_edsdk"
  | "wifi_ftp"
  | "wifi_ccapi"
  | "wifi_ptpip";

export interface CanonToolsInfo {
  edsdkFound: boolean;
  edsdkPath: string | null;
  eosUtilityFound: boolean;
  eosUtilityPath: string | null;
}
export type TetherCopyMode = "none" | "preset" | "last_shot" | "active_photo";
export type TetherFileFilter = "all" | "raw_only" | "jpeg_only";

export interface DiscoveredWifiCamera {
  ip: string;
  port: number;
  brand: string;
  name: string;
  protocol: "wifi_ptpip" | "wifi_ccapi";
  source: string;
}

export interface TetherWifiInfo {
  lanIps: string[];
  ftpActive: boolean;
  ftpPort: number;
  ftpUser: string;
  ftpFilesReceived: number;
  ccapiIp: string | null;
  ccapiPort: number;
  ptpipIp?: string | null;
  ptpipPort?: number;
  sdioReady?: boolean;
}

export interface ConnectedCamera {
  id: string;
  name: string;
  brand: string;
  connection: "wpd" | "image";
  instanceId: string;
}

export interface DigiCamControlInfo {
  installed: boolean;
  cmdPath: string | null;
  remoteCmdPath: string | null;
  downloadUrl: string;
}

export interface TetherShotSummary {
  id: string;
  fileName: string;
  cameraModel?: string | null;
  lensModel?: string | null;
  iso?: number | null;
  shutter?: string | null;
  aperture?: number | null;
  focalLength?: number | null;
  width?: number;
  height?: number;
  importedAt?: string;
}

export interface TetherStatus {
  active: boolean;
  paused?: boolean;
  sourceMode?: TetherSourceMode;
  cameraName?: string | null;
  folder: string | null;
  sessionName?: string | null;
  collectionId?: string | null;
  copyMode?: TetherCopyMode;
  presetId: string | null;
  activeSourceId?: string | null;
  fileFilter?: TetherFileFilter;
  includeSubfolders?: boolean;
  autoJump: boolean;
  importedCount: number;
  lastFile: string | null;
  lastShot?: TetherShotSummary | null;
  recentShots?: TetherShotSummary[];
  wpdAutoPoll?: boolean;
  edsdkConnected?: boolean;
  wifiInfo?: TetherWifiInfo;
}

export interface TetherStartOptions {
  folder: string;
  sourceMode?: TetherSourceMode;
  cameraName?: string | null;
  sessionName?: string | null;
  autoCollection?: boolean;
  copyMode?: TetherCopyMode;
  presetId?: string | null;
  activeSourceId?: string | null;
  fileFilter?: TetherFileFilter;
  includeSubfolders?: boolean;
  autoJump?: boolean;
  importExisting?: boolean;
  ftpPort?: number;
  ftpUser?: string | null;
  ftpPass?: string | null;
  ccapiIp?: string | null;
  ccapiPort?: number;
  ptpipIp?: string | null;
  ptpipPort?: number;
  sdioReady?: boolean;
}

export interface TetherConfigPatch {
  paused?: boolean;
  autoJump?: boolean;
  copyMode?: TetherCopyMode;
  presetId?: string | null;
  activeSourceId?: string | null;
  fileFilter?: TetherFileFilter;
  includeSubfolders?: boolean;
}

export interface ProofingGallery {
  id: string;
  token: string;
  title: string;
  hasPin: boolean;
  watermarkText: string;
  itemIds: string[];
  itemCount: number;
  createdAt: string;
}

export interface CollectionItem {
  id: string;
  name: string;
  isSmart: boolean;
  rules: Record<string, unknown> | null;
}

export interface PresetItem {
  id: string;
  name: string;
  category: string;
  swatch?: string[];
  recipe: EditRecipe;
}

export interface ExportSettings {
  outputDir: string;
  sameFolderAsOriginal?: boolean;
  openFolderWhenDone?: boolean;
  gpuAccelerate?: boolean;
  recipeLabel?: string | null;
  subfolder?: string | null;
  conflictMode?: "unique" | "overwrite" | "skip";
  seqStart?: number;
  format: "jpeg" | "webp" | "png" | "png16" | "tiff8" | "tiff16";
  quality: number;
  limitFileSizeKb?: number | null;
  filenameTemplate: string;
  resizeMode?: "none" | "long_edge" | "short_edge" | "fit" | "megapixels";
  resizeLongEdge: number | null;
  resizeWidth?: number | null;
  resizeHeight?: number | null;
  resizeMegapixels?: number | null;
  dontEnlarge?: boolean;
  aiUpscale?: "off" | "2x";
  concurrency?: number;
  dpi?: number;
  outputSharpening: "none" | "screen" | "print" | "matte" | "glossy";
  sharpeningAmount?: "low" | "standard" | "high";
  colorSpace: "sRGB" | "DisplayP3" | "AdobeRGB" | "ProPhotoRGB";
  metadataMode?: "all" | "copyright" | "strip";
  copyright?: string;
  creator?: string;
  watermark: {
    enabled: boolean;
    mode: "text" | "image";
    text: string;
    imagePath: string | null;
    opacity: number;
    position:
      | "top-left"
      | "top-center"
      | "top-right"
      | "center-left"
      | "center"
      | "center-right"
      | "bottom-left"
      | "bottom-center"
      | "bottom-right";
    scale: number;
    marginPct?: number;
    offsetXPct?: number;
    offsetYPct?: number;
  };
}

export interface BatchJobState {
  jobId: string;
  status: string;
  current: number;
  total: number;
  filename: string;
  etaMs: number;
  outputs: string[];
  errors: { id: string; error: string }[];
}

export interface ImportOptions {
  skipDuplicates: boolean;
  presetId: string | null;
  keywords: string[];
  importMode?: "add" | "copy" | "move";
  destinationDir?: string | null;
  organizeBy?: "flat" | "date_ymd" | "date_flat" | "source_folder" | "custom";
  customSubfolder?: string | null;
  renameMode?: "original" | "custom";
  renameTemplate?: string;
  customName?: string;
  conflictMode?: "unique" | "skip" | "overwrite";
  backupDir?: string | null;
  autoBuildRaw16?: boolean;
  rawSettings?: RawSettings | null;
}

export interface ImportJobState {
  jobId: string;
  status: "queued" | "running" | "completed" | "completed_with_errors";
  current: number;
  total: number;
  importedCount: number;
  skippedDuplicates: number;
  currentFile: string;
  errors: { file: string; error: string }[];
}

export const defaultFaceReshape = (): FaceReshapeSettings => ({
  enabled: false,
  faceSlim: 0,
  jawline: 0,
  cheekbone: 0,
  eyeEnlarge: 0,
  noseSlim: 0,
  smile: 0,
  chinLength: 0,
});

export const defaultColorTransfer = (): ColorTransferSettings => ({
  enabled: false,
  referencePath: null,
  strength: 0.65,
  lumaMatch: 0.45,
  protectSkin: true,
});

export const defaultBodyReshape = (): BodyReshapeSettings => ({
  enabled: false,
  slimWaist: 0,
  slimArms: 0,
  slimLegs: 0,
  headSize: 0,
  heightStretch: 0,
  protectBackground: true,
});

export const defaultBackdropReplace = (): BackdropReplaceSettings => ({
  enabled: false,
  mode: "gradient",
  colorPrimary: "#d8dce3",
  colorSecondary: "#6b7280",
  imagePath: null,
  backdropBlur: 20,
  edgeFeather: 1.5,
  edgeShift: 0,
  spillSuppress: 0.45,
});

export const defaultRawSettings = (): RawSettings => ({
  profile: "camera_match",
  profileAmount: 1.0,
  wbPreset: "as_shot",
  highlightMode: "blend",
  chromaticAberration: true,
  hotPixelClean: false,
  captureSharpening: "capture_one",
});

export const defaultRecipe = (): EditRecipe => ({
  version: "1.0",
  raw: defaultRawSettings(),
  basic: {
    temperature: 0,
    tint: 0,
    exposure: 0,
    contrast: 0,
    brightness: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    texture: 0,
    clarity: 0,
    structure: 0,
    dehaze: 0,
    vibrance: 0,
    saturation: 0,
  },
  toneCurve: {
    luma: [
      [0, 0],
      [1, 1],
    ],
    rgb: [
      [0, 0],
      [1, 1],
    ],
    r: [
      [0, 0],
      [1, 1],
    ],
    g: [
      [0, 0],
      [1, 1],
    ],
    b: [
      [0, 0],
      [1, 1],
    ],
  },
  hsl: {
    hue: { red: 0, orange: 0, yellow: 0, green: 0, aqua: 0, blue: 0, purple: 0, magenta: 0 },
    saturation: { red: 0, orange: 0, yellow: 0, green: 0, aqua: 0, blue: 0, purple: 0, magenta: 0 },
    luminance: { red: 0, orange: 0, yellow: 0, green: 0, aqua: 0, blue: 0, purple: 0, magenta: 0 },
  },
  colorGrading: {
    shadows: { hue: 0, sat: 0, lum: 0 },
    midtones: { hue: 0, sat: 0, lum: 0 },
    highlights: { hue: 0, sat: 0, lum: 0 },
    globalWheel: { hue: 0, sat: 0, lum: 0 },
    blending: 50,
    balance: 0,
  },
  detail: {
    sharpening: 0,
    sharpeningRadius: 1.0,
    sharpeningThreshold: 12,
    haloSuppression: 35,
    noiseReduction: 0,
    noiseReductionDetail: 50,
    colorNoiseReduction: 0,
  },
  crop: {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    angleDeg: 0,
    rotate90: 0,
    flipH: false,
    flipV: false,
    aspectRatio: "original",
  },
  lut: { path: null, intensity: 1 },
  retouch: {
    enabled: false,
    masterStrength: 1.0,
    beautyPreset: "custom",
    skinSmooth: 0.45,
    texturePreserve: 0.7,
    skinWhiten: 0.0,
    skinRosy: 0.0,
    blemishRemoval: 0.5,
    evenSkinTone: 0.3,
    darkCircleRemoval: 0.25,
    eyeBrighten: 0.2,
    teethWhiten: 0.25,
    backdropClean: 0,
    backdropWhiten: 0,
    clothingDeWrinkle: 0,
    eyeglassGlare: 0,
    strayHairCleanup: 0,
  },
  faceReshape: defaultFaceReshape(),
  bodyReshape: defaultBodyReshape(),
  backdropReplace: defaultBackdropReplace(),
  aiDenoise: defaultAiDenoise(),
  lensBlur: defaultLensBlur(),
  makeup: defaultMakeup(),
  relighting: defaultRelighting(),
  skyReplace: defaultSkyReplace(),
  colorTransfer: defaultColorTransfer(),
  masks: [],
  healSpots: [],
  effects: defaultEffects(),
  calibration: defaultCalibration(),
  pointColor: [],
  lensTransform: defaultLensTransform(),
});
