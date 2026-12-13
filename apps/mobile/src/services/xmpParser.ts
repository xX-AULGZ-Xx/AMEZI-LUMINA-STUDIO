/**
 * Pure-TypeScript Adobe Lightroom Classic (.xmp) Preset Parser for AMEZI Lumina Mobile.
 * Maps CRS Basic & 8-Band HSL tags directly onto the shared EditRecipe schema.
 */

import { defaultRecipe, type HSLChannels } from "@studio-types/studio";
import type { MobilePreset } from "../types/mobile";

function readAttr(xml: string, key: string): number | null {
  // Matches either crs:Key="value" or <crs:Key>value</crs:Key>
  const attrRe = new RegExp(`crs:${key}="([^"]+)"`, "i");
  const m1 = xml.match(attrRe);
  if (m1) {
    const v = Number(m1[1].replace(/^\+/, ""));
    return Number.isFinite(v) ? v : null;
  }
  const tagRe = new RegExp(`<crs:${key}>([^<]+)</crs:${key}>`, "i");
  const m2 = xml.match(tagRe);
  if (m2) {
    const v = Number(m2[1].trim().replace(/^\+/, ""));
    return Number.isFinite(v) ? v : null;
  }
  return null;
}

const HSL_MAP: Array<[keyof HSLChannels, string]> = [
  ["red", "Red"],
  ["orange", "Orange"],
  ["yellow", "Yellow"],
  ["green", "Green"],
  ["aqua", "Aqua"],
  ["blue", "Blue"],
  ["purple", "Purple"],
  ["magenta", "Magenta"],
];

export function parseXmpPreset(xmlText: string, fileName: string): MobilePreset {
  const fresh = defaultRecipe();
  const basic = { ...fresh.basic };

  const exp = readAttr(xmlText, "Exposure2012");
  if (exp !== null) basic.exposure = Math.max(-4, Math.min(4, exp));
  const con = readAttr(xmlText, "Contrast2012");
  if (con !== null) basic.contrast = con;
  const hi = readAttr(xmlText, "Highlights2012");
  if (hi !== null) basic.highlights = hi;
  const sh = readAttr(xmlText, "Shadows2012");
  if (sh !== null) basic.shadows = sh;
  const wh = readAttr(xmlText, "Whites2012");
  if (wh !== null) basic.whites = wh;
  const bl = readAttr(xmlText, "Blacks2012");
  if (bl !== null) basic.blacks = bl;
  const tex = readAttr(xmlText, "Texture");
  if (tex !== null) basic.texture = tex;
  const cla = readAttr(xmlText, "Clarity2012");
  if (cla !== null) basic.clarity = cla;
  const deh = readAttr(xmlText, "Dehaze");
  if (deh !== null) basic.dehaze = deh;
  const vib = readAttr(xmlText, "Vibrance");
  if (vib !== null) basic.vibrance = vib;
  const sat = readAttr(xmlText, "Saturation");
  if (sat !== null) basic.saturation = sat;

  const temp = readAttr(xmlText, "IncrementalTemperature") ?? readAttr(xmlText, "Temperature");
  if (temp !== null) {
    // Convert Kelvin if > 1000, otherwise relative -100..+100
    basic.temperature = temp > 1000 ? Math.max(-100, Math.min(100, Math.round((temp - 5500) / 45))) : temp;
  }
  const tint = readAttr(xmlText, "IncrementalTint") ?? readAttr(xmlText, "Tint");
  if (tint !== null) basic.tint = Math.max(-100, Math.min(100, tint));

  const hue = { ...fresh.hsl.hue };
  const hslSat = { ...fresh.hsl.saturation };
  const lum = { ...fresh.hsl.luminance };
  for (const [k, label] of HSL_MAP) {
    const hv = readAttr(xmlText, `HueAdjustment${label}`);
    if (hv !== null) hue[k] = hv;
    const sv = readAttr(xmlText, `SaturationAdjustment${label}`);
    if (sv !== null) hslSat[k] = sv;
    const lv = readAttr(xmlText, `LuminanceAdjustment${label}`);
    if (lv !== null) lum[k] = lv;
  }

  const cleanName = fileName.replace(/\.xmp$/i, "").replace(/[_-]+/g, " ").trim() || "Imported XMP";
  const detail = { ...defaultRecipe().detail };
  const lumaNr = readAttr(xmlText, "LuminanceSmoothing");
  if (lumaNr !== null) detail.noiseReduction = Math.max(0, Math.min(100, lumaNr));
  const lumaDetail = readAttr(xmlText, "LuminanceNoiseReductionDetail");
  if (lumaDetail !== null) detail.noiseReductionDetail = Math.max(0, Math.min(100, lumaDetail));
  const colorNr = readAttr(xmlText, "ColorNoiseReduction");
  if (colorNr !== null) detail.colorNoiseReduction = Math.max(0, Math.min(100, colorNr));

  return {
    id: `xmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    category: "XMP",
    source: "user",
    recipePatch: {
      basic,
      hsl: { hue, saturation: hslSat, luminance: lum },
      detail,
    },
  };
}

function fmtSigned(v: number, decimals = 0): string {
  const s = decimals > 0 ? v.toFixed(decimals) : String(Math.round(v));
  return v > 0 ? `+${s}` : s;
}

/**
 * Serializes an AMEZI EditRecipe into standard Adobe Lightroom Classic (.xmp) XML
 * so mobile-created presets can be imported directly into Lightroom or AMEZI Desktop.
 */
export function serializeRecipeToXmp(
  presetName: string,
  recipePatch: Partial<ReturnType<typeof defaultRecipe>>
): string {
  const base = defaultRecipe();
  const b = { ...base.basic, ...(recipePatch.basic ?? {}) };
  const det = { ...base.detail, ...(recipePatch.detail ?? {}) };
  const hsl = {
    hue: { ...base.hsl.hue, ...(recipePatch.hsl?.hue ?? {}) },
    saturation: { ...base.hsl.saturation, ...(recipePatch.hsl?.saturation ?? {}) },
    luminance: { ...base.hsl.luminance, ...(recipePatch.hsl?.luminance ?? {}) },
  };
  const safeName = presetName.replace(/[<>&"]/g, "");

  const hslLines = HSL_MAP.flatMap(([k, label]) => [
    `   crs:HueAdjustment${label}="${fmtSigned(hsl.hue[k])}"`,
    `   crs:SaturationAdjustment${label}="${fmtSigned(hsl.saturation[k])}"`,
    `   crs:LuminanceAdjustment${label}="${fmtSigned(hsl.luminance[k])}"`,
  ]).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="AMEZI Lumina Mobile">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal"
   crs:Version="15.0"
   crs:ProcessVersion="11.0"
   crs:Name="${safeName}"
   crs:Exposure2012="${fmtSigned(b.exposure, 2)}"
   crs:Contrast2012="${fmtSigned(b.contrast)}"
   crs:Highlights2012="${fmtSigned(b.highlights)}"
   crs:Shadows2012="${fmtSigned(b.shadows)}"
   crs:Whites2012="${fmtSigned(b.whites)}"
   crs:Blacks2012="${fmtSigned(b.blacks)}"
   crs:Texture="${fmtSigned(b.texture)}"
   crs:Clarity2012="${fmtSigned(b.clarity)}"
   crs:Dehaze="${fmtSigned(b.dehaze)}"
   crs:Vibrance="${fmtSigned(b.vibrance)}"
   crs:Saturation="${fmtSigned(b.saturation)}"
   crs:IncrementalTemperature="${fmtSigned(b.temperature)}"
   crs:IncrementalTint="${fmtSigned(b.tint)}"
   crs:LuminanceSmoothing="${Math.round(det.noiseReduction ?? 0)}"
   crs:LuminanceNoiseReductionDetail="${Math.round(det.noiseReductionDetail ?? 50)}"
   crs:ColorNoiseReduction="${Math.round(det.colorNoiseReduction ?? 0)}"
${hslLines}
   crs:HasSettings="True" />
 </rdf:RDF>
</x:xmpmeta>
`;
}
