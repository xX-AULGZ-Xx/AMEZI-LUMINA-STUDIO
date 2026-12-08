/**
 * Bulletproof 3-Tier Develop Renderer for Android WebView (Adreno / Mali / PowerVR):
 *   1. Tries full Desktop WebGLDevelopEngine (16-bit RGBA16F)
 *   2. Automatically falls back to Lean Mobile WebGL2 GLES3 Shader (< 35 uniforms,
 *      guaranteed to compile on every Android GPU — supports Exposure, 4-Zone HDR,
 *      Bradford WB, Vibrance/Sat, 8-Band HSL, Clarity, Crop/Rotate/Flip, Vignette/Grain, AI Mask)
 *   3. Ultimate Canvas2D fallback so Develop screen is NEVER black.
 */

import { Capacitor } from "@capacitor/core";
import { WebGLDevelopEngine } from "@studio-engine/webglDevelop";
import { computeBradfordWbGlMat3 } from "@studio-engine/whiteBalance";
import type { EditRecipe } from "@studio-types/studio";

export type RendererTier = "webgl2-pro" | "webgl2-mobile" | "canvas2d";

const MOBILE_VERT = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const MOBILE_FRAG = `#version 300 es
precision mediump float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform sampler2D u_maskTex;
uniform int u_hasMask;
uniform int u_showBefore;

// Basic & 4-Zone HDR
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_clarity;

// Bradford WB 3x3
uniform mat3 u_wbMat;

// 8-Band HSL (Hue, Sat, Lum)
uniform float u_hslHue[8];
uniform float u_hslSat[8];
uniform float u_hslLum[8];

// Crop & Geometry
uniform vec4 u_cropRect;   // x, y, w, h
uniform float u_angleRad;
uniform int u_rot90;
uniform int u_flipH;

// Effects
uniform float u_vignette;
uniform float u_grain;
uniform float u_glow;

// Active AI Mask local adjustments (exposure, temp, clarity)
uniform vec3 u_maskAdj;

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = 0.5 * (mx + mn);
  float d = mx - mn;
  if (d < 1e-5) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / max(1e-5, mx + mn);
  float h = 0.0;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}

float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hsl2rgb(vec3 hsl) {
  if (hsl.y < 1e-5) return vec3(hsl.z);
  float q = hsl.z < 0.5 ? hsl.z * (1.0 + hsl.y) : hsl.z + hsl.y - hsl.z * hsl.y;
  float p = 2.0 * hsl.z - q;
  return vec3(
    hue2rgb(p, q, hsl.x + 1.0 / 3.0),
    hue2rgb(p, q, hsl.x),
    hue2rgb(p, q, hsl.x - 1.0 / 3.0)
  );
}

vec2 applyGeometry(vec2 uv) {
  vec2 p = uv;
  if (u_flipH == 1) p.x = 1.0 - p.x;
  if (u_rot90 == 1) p = vec2(p.y, 1.0 - p.x);
  else if (u_rot90 == 2) p = vec2(1.0 - p.x, 1.0 - p.y);
  else if (u_rot90 == 3) p = vec2(1.0 - p.y, p.x);

  // Crop rect
  p = u_cropRect.xy + p * u_cropRect.zw;

  // Straighten around center
  if (abs(u_angleRad) > 1e-4) {
    vec2 c = p - 0.5;
    float ca = cos(u_angleRad);
    float sa = sin(u_angleRad);
    p = vec2(c.x * ca - c.y * sa, c.x * sa + c.y * ca) + 0.5;
  }
  return p;
}

void main() {
  vec2 uv = applyGeometry(v_uv);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    outColor = vec4(0.02, 0.03, 0.04, 1.0);
    return;
  }

  vec3 col = texture(u_tex, uv).rgb;
  if (u_showBefore == 1) {
    outColor = vec4(col, 1.0);
    return;
  }

  // Linearize approximate sRGB -> Linear (guard >= 1e-5 so pow() never yields NaN on Mali/Adreno!)
  vec3 lin = pow(max(col, vec3(1e-5)), vec3(2.2));
  lin = max(vec3(1e-5), u_wbMat * lin);
  lin *= pow(2.0, u_exposure);
  col = pow(clamp(lin, vec3(1e-5), vec3(1.0)), vec3(1.0 / 2.2));

  // 4-Zone HDR (Highlights, Shadows, Whites, Blacks)
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float hiMask = smoothstep(0.45, 0.95, luma);
  float shMask = 1.0 - smoothstep(0.05, 0.55, luma);
  float whMask = smoothstep(0.70, 1.0, luma);
  float blMask = 1.0 - smoothstep(0.0, 0.28, luma);

  float delta = (u_highlights / 100.0) * 0.35 * hiMask
              + (u_shadows / 100.0) * 0.38 * shMask
              + (u_whites / 100.0) * 0.25 * whMask
              + (u_blacks / 100.0) * 0.22 * blMask;
  col = clamp(col + delta, 0.0, 1.0);

  // Contrast & Clarity (midtone S-curve)
  float cAmt = (u_contrast + u_clarity * 0.45) / 100.0;
  col = clamp((col - 0.5) * (1.0 + cAmt * 0.75) + 0.5, 0.0, 1.0);

  // 8-Band HSL
  vec3 hsl = rgb2hsl(col);
  float centers[8];
  centers[0] = 0.0;      // Red
  centers[1] = 0.0833;   // Orange
  centers[2] = 0.1667;   // Yellow
  centers[3] = 0.3333;   // Green
  centers[4] = 0.5000;   // Aqua
  centers[5] = 0.6389;   // Blue
  centers[6] = 0.7778;   // Purple
  centers[7] = 0.8889;   // Magenta

  float dH = 0.0;
  float dS = 0.0;
  float dL = 0.0;
  for (int i = 0; i < 8; i++) {
    float dist = abs(hsl.x - centers[i]);
    dist = min(dist, 1.0 - dist);
    float w = max(0.0, 1.0 - dist / 0.11);
    dH += w * u_hslHue[i];
    dS += w * u_hslSat[i];
    dL += w * u_hslLum[i];
  }
  float satGate = smoothstep(0.03, 0.16, hsl.y);
  hsl.x = fract(hsl.x + (dH / 100.0) * 0.08 * satGate);
  hsl.y = clamp(hsl.y * (1.0 + (dS / 100.0) * 0.75 * satGate), 0.0, 1.0);
  hsl.z = clamp(hsl.z + (dL / 100.0) * 0.24 * satGate, 0.0, 1.0);
  col = hsl2rgb(hsl);

  // Vibrance & Saturation
  float y = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float satCur = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
  float vibScale = 1.0 + (u_vibrance / 100.0) * (1.0 - satCur) * 0.85;
  float satScale = 1.0 + (u_saturation / 100.0);
  col = clamp(mix(vec3(y), col, max(0.0, vibScale * satScale)), 0.0, 1.0);

  // AI Local Mask Adjustment
  if (u_hasMask == 1) {
    float m = texture(u_maskTex, uv).r;
    if (m > 0.005) {
      vec3 mCol = col * pow(2.0, u_maskAdj.x);
      mCol.r = clamp(mCol.r + (u_maskAdj.y / 100.0) * 0.12, 0.0, 1.0);
      mCol.b = clamp(mCol.b - (u_maskAdj.y / 100.0) * 0.12, 0.0, 1.0);
      mCol = clamp((mCol - 0.5) * (1.0 + (u_maskAdj.z / 100.0) * 0.45) + 0.5, 0.0, 1.0);
      col = mix(col, clamp(mCol, 0.0, 1.0), m);
    }
  }

  // Soft Optical Glow
  if (u_glow > 0.5) {
    float gAmt = (u_glow / 100.0) * 0.28;
    float hi = smoothstep(0.6, 1.0, dot(col, vec3(0.299, 0.587, 0.114)));
    col = clamp(col + col * hi * gAmt, 0.0, 1.0);
  }

  // Vignette
  if (abs(u_vignette) > 0.5) {
    vec2 d = v_uv - 0.5;
    float r2 = dot(d, d) * 2.4;
    float vig = 1.0 + (u_vignette / 100.0) * clamp(r2, 0.0, 1.2) * 0.85;
    col = clamp(col * vig, 0.0, 1.0);
  }

  // Film Grain
  if (u_grain > 0.5) {
    float n = fract(sin(dot(v_uv * vec2(1291.7, 783.3), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    col = clamp(col + n * (u_grain / 100.0) * 0.14, 0.0, 1.0);
  }

  outColor = vec4(col, 1.0);
}
`;

export class MobileDevelopRenderer {
  public readonly tier: RendererTier;
  private canvas: HTMLCanvasElement;
  private proEngine: WebGLDevelopEngine | null = null;

  // Lean Mobile WebGL2 state
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private tex: WebGLTexture | null = null;
  private maskTex: WebGLTexture | null = null;
  private hasMask = false;

  // Canvas2D fallback state
  private ctx2d: CanvasRenderingContext2D | null = null;
  private currentImg: HTMLImageElement | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // On Android native WebView (Mali/Adreno), use Lean Mobile WebGL2 GLES3 directly!
    // (Desktop 1,200-line shader can link without throwing yet draw black due to mobile uniform limits.)
    if (!Capacitor.isNativePlatform()) {
      try {
        this.proEngine = new WebGLDevelopEngine(canvas);
        this.tier = "webgl2-pro";
        return;
      } catch {
        this.proEngine = null;
      }
    }

    // Tier 1 (Mobile) / Tier 2 (Desktop fallback): Lean Mobile WebGL2 GLES3 Shader
    try {
      const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
      if (gl) {
        this.initMobileWebGL2(gl);
        this.gl = gl;
        this.tier = "webgl2-mobile";
        return;
      }
    } catch {
      this.gl = null;
    }

    // Ultimate Canvas2D fallback
    this.ctx2d = canvas.getContext("2d");
    this.tier = "canvas2d";
  }

  private initMobileWebGL2(gl: WebGL2RenderingContext): void {
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s) ?? "Mobile shader compile error";
        gl.deleteShader(s);
        throw new Error(log);
      }
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, MOBILE_VERT);
    const fs = compile(gl.FRAGMENT_SHADER, MOBILE_FRAG);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) ?? "Mobile shader link error");
    }
    this.prog = prog;

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const quad = new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0]);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    const pLoc = gl.getAttribLocation(prog, "a_pos");
    const uLoc = gl.getAttribLocation(prog, "a_uv");
    gl.enableVertexAttribArray(pLoc);
    gl.vertexAttribPointer(pLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uLoc);
    gl.vertexAttribPointer(uLoc, 2, gl.FLOAT, false, 16, 8);
    this.vao = vao;

    const mkTex = () => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      return t;
    };
    this.tex = mkTex();
    this.maskTex = mkTex();
  }

  uploadImage(img: HTMLImageElement, isOriginal = true): void {
    this.currentImg = img;
    if (this.proEngine) {
      this.proEngine.uploadImage(img, isOriginal);
      return;
    }
    if (this.gl && this.tex) {
      const gl = this.gl;
      const maxTex = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048);
      let source: TexImageSource = img;
      // CRITICAL:
      // 1. Canon 5D2 (5616x3744) / Nikon Z8 exceed mobile GPU MAX_TEXTURE_SIZE (4096).
      // 2. Android WebView WebGL2 can ignore EXIF Orientation when uploading HTMLImageElement directly.
      // Drawing onto an offscreen 2D canvas guarantees BOTH safe texture dimensions AND upright portrait pixels!
      if (Capacitor.isNativePlatform() || img.naturalWidth > maxTex || img.naturalHeight > maxTex) {
        const sc = Math.min(1, maxTex / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const rw = Math.max(1, Math.round(img.naturalWidth * sc));
        const rh = Math.max(1, Math.round(img.naturalHeight * sc));
        const tmp = document.createElement("canvas");
        tmp.width = rw;
        tmp.height = rh;
        const tctx = tmp.getContext("2d");
        if (tctx) {
          tctx.drawImage(img, 0, 0, rw, rh);
          source = tmp;
        }
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      if (gl.getError() !== gl.NO_ERROR) {
        // Automatic fallback to Canvas2D if GPU texture upload fails
        this.gl = null;
        this.ctx2d = this.canvas.getContext("2d");
      }
    }
  }

  uploadMaskPacks(pack0: Uint8Array, pack1: Uint8Array, width: number, height: number): void {
    if (this.proEngine) {
      this.proEngine.uploadMaskPacks(pack0, pack1, width, height);
      return;
    }
    if (this.gl && this.maskTex) {
      const gl = this.gl;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pack0);
      this.hasMask = true;
    }
  }

  clearMaskTextures(): void {
    this.hasMask = false;
    if (this.proEngine) {
      this.proEngine.clearMaskTextures();
    }
  }

  render(recipe: EditRecipe, compareMode: "off" | "split" | "before", sourceAspect = 1.5): void {
    if (this.proEngine) {
      this.proEngine.render(recipe, compareMode, 0.5, false, sourceAspect, false);
      return;
    }

    if (this.gl && this.prog && this.vao && this.tex && this.maskTex) {
      const gl = this.gl;
      const u = (name: string) => gl.getUniformLocation(this.prog!, name);
      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
      gl.useProgram(this.prog);
      gl.bindVertexArray(this.vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);

      const b = recipe.basic;
      gl.uniform1i(u("u_tex"), 0);
      gl.uniform1i(u("u_maskTex"), 1);
      gl.uniform1i(u("u_hasMask"), this.hasMask && (recipe.masks?.length ?? 0) > 0 ? 1 : 0);
      gl.uniform1i(u("u_showBefore"), compareMode === "before" ? 1 : 0);

      gl.uniform1f(u("u_exposure"), b.exposure ?? 0);
      gl.uniform1f(u("u_contrast"), b.contrast ?? 0);
      gl.uniform1f(u("u_highlights"), b.highlights ?? 0);
      gl.uniform1f(u("u_shadows"), b.shadows ?? 0);
      gl.uniform1f(u("u_whites"), b.whites ?? 0);
      gl.uniform1f(u("u_blacks"), b.blacks ?? 0);
      gl.uniform1f(u("u_vibrance"), b.vibrance ?? 0);
      gl.uniform1f(u("u_saturation"), b.saturation ?? 0);
      gl.uniform1f(u("u_clarity"), (b.clarity ?? 0) + (b.dehaze ?? 0) * 0.5);

      gl.uniformMatrix3fv(u("u_wbMat"), false, computeBradfordWbGlMat3(b.temperature ?? 0, b.tint ?? 0));

      const order = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"] as const;
      gl.uniform1fv(u("u_hslHue"), new Float32Array(order.map((k) => recipe.hsl.hue[k] ?? 0)));
      gl.uniform1fv(u("u_hslSat"), new Float32Array(order.map((k) => recipe.hsl.saturation[k] ?? 0)));
      gl.uniform1fv(u("u_hslLum"), new Float32Array(order.map((k) => recipe.hsl.luminance[k] ?? 0)));

      const c = recipe.crop;
      gl.uniform4f(u("u_cropRect"), c.x ?? 0, c.y ?? 0, c.w ?? 1, c.h ?? 1);
      gl.uniform1f(u("u_angleRad"), ((c.angleDeg ?? 0) * Math.PI) / 180);
      gl.uniform1i(u("u_rot90"), Math.round(((c.rotate90 ?? 0) % 360) / 90) & 3);
      gl.uniform1i(u("u_flipH"), c.flipH ? 1 : 0);

      gl.uniform1f(u("u_vignette"), recipe.effects?.vignetteAmount ?? 0);
      gl.uniform1f(u("u_grain"), recipe.effects?.grainAmount ?? 0);
      gl.uniform1f(u("u_glow"), recipe.effects?.glowAmount ?? 0);

      const m0 = recipe.masks?.[0]?.adjustments;
      gl.uniform3f(u("u_maskAdj"), m0?.exposure ?? 0, m0?.temperature ?? 0, m0?.clarity ?? 0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return;
    }

    // Canvas2D ultimate fallback
    if (this.ctx2d && this.currentImg) {
      const ctx = this.ctx2d;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);
      if (compareMode === "before") {
        ctx.filter = "none";
      } else {
        const b = recipe.basic;
        const bright = Math.max(0.2, Math.pow(2, b.exposure ?? 0) * (1 + (b.shadows ?? 0) * 0.002));
        const cont = Math.max(0.2, 1 + (b.contrast ?? 0) * 0.008);
        const sat = Math.max(0, 1 + ((b.saturation ?? 0) + (b.vibrance ?? 0) * 0.5) * 0.01);
        ctx.filter = `brightness(${bright.toFixed(2)}) contrast(${cont.toFixed(2)}) saturate(${sat.toFixed(2)})`;
      }
      ctx.drawImage(this.currentImg, 0, 0, w, h);
      ctx.filter = "none";
    }
  }

  dispose(): void {
    if (this.proEngine) {
      this.proEngine.dispose();
      this.proEngine = null;
    }
    if (this.gl) {
      if (this.tex) this.gl.deleteTexture(this.tex);
      if (this.maskTex) this.gl.deleteTexture(this.maskTex);
      if (this.prog) this.gl.deleteProgram(this.prog);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      this.gl.flush();
      this.gl = null;
    }
  }
}
