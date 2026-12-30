// AMEZI Lumina Studio — Phase 149 Native wgpu 32-bit Float Develop Shader
// 1:1 mathematical parity with Phase 148 Capture One Classic Highlight Engine
// (apps/desktop/src/engine/webglDevelop.ts & backend/app/pipeline/color_tone.py)

struct DevelopUniforms {
    // Row 0: exposure, contrast, brightness, highlights
    tone0: vec4<f32>,
    // Row 1: shadows, whites, blacks, dehaze
    tone1: vec4<f32>,
    // Row 2: vibrance, saturation, temperature, tint
    color0: vec4<f32>,
    // Row 3: is_linear, base_curve_mode (0=linear, 1=standard, 2=high_contrast, 3=extra_shadow), profile_amount, has_profile_lut
    flags0: vec4<f32>,
    // Row 4: zoom, pan_x, pan_y, aspect_ratio (img_w/img_h / vp_w*vp_h)
    view0: vec4<f32>,
    // Row 5: output_is_p3, output_is_10bit, src_w, src_h
    out0: vec4<f32>,
    // Bradford White Balance 3x3 matrix (columns stored in vec4.xyz)
    wb_col0: vec4<f32>,
    wb_col1: vec4<f32>,
    wb_col2: vec4<f32>,
};

@group(0) @binding(0) var u_tex: texture_2d<f32>;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_curve_lut: texture_2d<f32>;
@group(0) @binding(3) var u_profile_lut: texture_2d<f32>;
@group(0) @binding(4) var<uniform> u: DevelopUniforms;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VsOut {
    // Fullscreen triangle covering [-1, 1] x [-1, 1]
    let p = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -1.0),
        vec2<f32>(3.0, -1.0),
        vec2<f32>(-1.0, 3.0),
    );
    let pos = p[vid];
    let uv_raw = vec2<f32>(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);

    let zoom = max(u.view0.x, 0.05);
    let pan = u.view0.yz;
    let ratio = max(u.view0.w, 1e-4);

    // Fit image inside viewport preserving aspect ratio, then apply pan & zoom
    var centered = uv_raw - vec2<f32>(0.5, 0.5);
    if (ratio > 1.0) {
        centered.y = centered.y * ratio;
    } else {
        centered.x = centered.x / ratio;
    }
    let uv = (centered - pan) / zoom + vec2<f32>(0.5, 0.5);

    var out: VsOut;
    out.pos = vec4<f32>(pos, 0.0, 1.0);
    out.uv = uv;
    return out;
}

fn luma709(c: vec3<f32>) -> f32 {
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

fn smoothstep_f(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = clamp((x - edge0) / max(1e-6, edge1 - edge0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

fn pivoted_power_scurve_f(x: f32, pivot: f32, k: f32) -> f32 {
    let xc = clamp(x, 0.0, 1.0);
    if (xc <= pivot) {
        return pivot * pow(max(xc / pivot, 0.0), k);
    }
    return 1.0 - (1.0 - pivot) * pow(max((1.0 - xc) / (1.0 - pivot), 0.0), k);
}

fn pivoted_power_scurve_v(c: vec3<f32>, pivot: f32, k: f32) -> vec3<f32> {
    return vec3<f32>(
        pivoted_power_scurve_f(c.r, pivot, k),
        pivoted_power_scurve_f(c.g, pivot, k),
        pivoted_power_scurve_f(c.b, pivot, k),
    );
}

fn srgb_to_p3(lin_srgb: vec3<f32>) -> vec3<f32> {
    // Bradford D65 Linear sRGB -> Linear Display P3
    return vec3<f32>(
        0.8224621 * lin_srgb.r + 0.1775380 * lin_srgb.g,
        0.0331941 * lin_srgb.r + 0.9668058 * lin_srgb.g,
        0.0170827 * lin_srgb.r + 0.0723974 * lin_srgb.g + 0.9105199 * lin_srgb.b,
    );
}

fn ign_dither(frag_xy: vec2<f32>) -> f32 {
    // Interleaved Gradient Noise TPDF dither
    return fract(52.9829189 * fract(dot(frag_xy, vec2<f32>(0.06711056, 0.00583715)))) - 0.5;
}

fn develop_pixel(src_rgb: vec3<f32>) -> vec3<f32> {
    let exposure = u.tone0.x;
    let contrast = u.tone0.y;
    let brightness = u.tone0.z;
    let highlights = u.tone0.w;

    let shadows = u.tone1.x;
    let whites = u.tone1.y;
    let blacks = u.tone1.z;
    let dehaze = u.tone1.w;

    let vibrance = u.color0.x;
    let saturation = u.color0.y;

    let is_linear = u.flags0.x > 0.5;
    let base_curve_mode = u.flags0.y;
    let profile_amount = u.flags0.z;
    let has_profile_lut = u.flags0.w > 0.5;

    let wb_mat = mat3x3<f32>(u.wb_col0.xyz, u.wb_col1.xyz, u.wb_col2.xyz);

    // 1. Decode to scene-linear float32
    var lin = select(
        pow(max(src_rgb, vec3<f32>(0.0)), vec3<f32>(2.2)),
        max(src_rgb, vec3<f32>(0.0)),
        is_linear,
    );

    // Apply Bradford White Balance
    lin = max(wb_mat * lin, vec3<f32>(0.0));

    // Pre-exposure sensor state (Phase 146/148: genuine unclipped highlights pushed by +EV are NEVER blocked)
    let raw_lin = lin;
    let raw_min_ch = min(raw_lin.r, min(raw_lin.g, raw_lin.b));
    let raw_max_ch = max(raw_lin.r, max(raw_lin.g, raw_lin.b));

    // Phase 156/157: Process v7 Capture One Natural -0.75 EV Linear Baseline + Shadow-Toe Protection
    let proc_ver = u.out0.z;
    if (is_linear && (proc_ver < 0.5 || proc_ver >= 6.5)) {
        let y_base = max(luma709(lin), 0.0);
        let base_sh_cushion = 1.0 - 0.28 * (1.0 - smoothstep_f(0.002, 0.035, y_base));
        lin = lin * pow(2.0, -0.75 * base_sh_cushion);
    }

    // 2. Exposure in linear space
    if (abs(exposure) > 1e-4) {
        lin = lin * pow(2.0, exposure);
    }

    // 3. Stage 1A: Partial-Channel Highlight Reconstruction (warm skin / lantern hue preservation)
    if (is_linear && (highlights < -1e-4 || whites < -1e-4)) {
        let p_mask = smoothstep_f(0.85, 1.45, raw_max_ch) * (1.0 - smoothstep_f(1.25, 2.40, raw_min_ch));
        if (p_mask > 1e-4) {
            let max_c = max(lin.r, max(lin.g, lin.b));
            let min_c = min(lin.r, min(lin.g, lin.b));
            let mid_c = (lin.r + lin.g + lin.b) - max_c - min_c;
            let rec_t = clamp(max(-highlights, -whites) / 100.0, 0.0, 1.0) * p_mask * 0.45;
            if (max_c > mid_c + 1e-4) {
                let rec_target = mid_c + (max_c - mid_c) * (1.0 - rec_t * 0.65);
                let scale = select(1.0, rec_target / max(max_c, 1e-5), max_c > 0.72);
                lin = vec3<f32>(
                    select(lin.r, lin.r * scale, lin.r >= max_c - 1e-4),
                    select(lin.g, lin.g * scale, lin.g >= max_c - 1e-4),
                    select(lin.b, lin.b * scale, lin.b >= max_c - 1e-4),
                );
            }
        }
    }

    var lin_luma = max(luma709(lin), 0.0);
    var p_luma = lin_luma / (lin_luma + 0.5);
    let p_guide = p_luma;

    // 4. Zone 1 & Zone 2: Phase 148 Capture One Classic Highlight Engine
    // Strictly monotonic C1 rational shoulder: g'(x) = 1 / (1 + a*x)^2 > 0 everywhere!
    if (highlights < -1e-4 || whites < -1e-4) {
        let y0 = max(lin_luma, 1e-6);
        var y_cur = y0;
        if (highlights < -1e-4) {
            let h_amt = clamp(-highlights / 100.0, 0.0, 1.0);
            var ev_bonus = 0.0;
            if (is_linear && exposure > 0.25) {
                ev_bonus = min(0.55, (exposure - 0.25) * 0.25);
            }
            let xh = max(0.0, y_cur - 0.20);
            let ah = select(0.90, 1.10 + ev_bonus, is_linear) * h_amt;
            y_cur = min(y_cur, 0.20) + xh / (1.0 + ah * xh);
        }
        if (whites < -1e-4) {
            // Stronger smooth monotonic white ceiling pull
            let w_amt = clamp(-whites / 100.0, 0.0, 1.0);
            let xw = max(0.0, y_cur - 0.12);
            y_cur = min(y_cur, 0.12) + xw * (1.0 - 0.44 * w_amt) / (1.0 + 0.42 * w_amt * xw);
        }
        lin = lin * (y_cur / y0);
        lin_luma = y_cur;
        p_luma = lin_luma / (lin_luma + 0.5);
    }

    var ev = 0.0;
    if (highlights > 1e-4) {
        ev = ev + (highlights / 100.0) * 1.35 * smoothstep_f(0.30, 0.82, p_luma);
    }
    if (whites > 1e-4) {
        ev = ev + (whites / 100.0) * 1.40 * smoothstep_f(0.38, 0.82, p_luma);
    }

    // 5. Zone 3: Shadows (-100..+100) — Filmic black-toe anchored lift
    if (abs(shadows) > 1e-4) {
        let black_anchor = select(
            0.14 + 0.86 * smoothstep_f(0.0005, 0.008, p_luma),
            0.03 + 0.97 * smoothstep_f(0.002, 0.025, p_luma),
            shadows > 0.0,
        );
        let sh_w = (1.0 - smoothstep_f(0.05, 0.38, p_guide)) * black_anchor;
        let sh_gain = select(1.45, select(1.95, 2.25, is_linear), shadows > 0.0);
        ev = ev + (shadows / 100.0) * sh_gain * sh_w;
    }

    // 6. Zone 4: Blacks (-100..+100)
    if (abs(blacks) > 1e-4) {
        let bl_w = 1.0 - smoothstep_f(0.0, 0.14, p_luma);
        ev = ev + (blacks / 100.0) * 1.35 * bl_w;
    }

    lin = lin * pow(2.0, ev);

    if (abs(blacks) > 1e-4) {
        if (blacks < 0.0) {
            let toe_cut = (-blacks / 100.0) * 0.018 * (1.0 - smoothstep_f(0.0, 0.24, p_luma));
            lin = max(lin - vec3<f32>(toe_cut), vec3<f32>(0.0));
        } else {
            let toe_lift = (blacks / 100.0) * 0.014 * (1.0 - smoothstep_f(0.0, 0.22, p_luma));
            lin = lin + vec3<f32>(toe_lift);
        }
    }

    // 7. Delicate Chroma-Gated Highlight Saturation (Phase 148)
    if (highlights < -5.0 || whites < -15.0) {
        let rec_str = clamp(max(-highlights - 5.0, (-whites - 15.0) * 0.7) / 95.0, 0.0, 1.0);
        let hi_ch_w = smoothstep_f(0.36, 0.78, p_luma) * (1.0 - 0.65 * smoothstep_f(0.84, 0.96, p_luma));
        let lin_y2 = max(luma709(lin), 0.0);
        let max_v = max(lin.r, max(lin.g, lin.b));
        let min_v = min(lin.r, min(lin.g, lin.b));
        let chroma_span = (max_v - min_v) / max(lin_y2, 1e-4);
        let chroma_gate = smoothstep_f(0.06, 0.28, chroma_span);
        let sat_boost = 1.0 + 0.16 * rec_str * hi_ch_w * chroma_gate;
        lin = max(vec3<f32>(lin_y2) + (lin - vec3<f32>(lin_y2)) * sat_boost, vec3<f32>(0.0));
    }

    // 8. Deep-shadow chroma stabilization
    var sh_noise_str = 0.0;
    if (shadows > 10.0) {
        sh_noise_str = max(sh_noise_str, min(1.0, (shadows - 10.0) / 90.0));
    }
    if (is_linear && exposure > 0.6) {
        sh_noise_str = max(sh_noise_str, min(0.75, (exposure - 0.6) / 2.4));
    }
    if (sh_noise_str > 1e-3) {
        let sh_ch_w = 1.0 - smoothstep_f(0.002, 0.055, p_luma);
        let lin_ys = max(luma709(lin), 0.0);
        lin = mix(lin, vec3<f32>(lin_ys), 0.26 * sh_noise_str * sh_ch_w);
    }

    // 9. Phase 157: Process Version Filmic Shoulder (v7=0.66, v6=0.74, v5=0.80)
    var knee = 0.66;
    var s0 = 1.15;
    var s1 = 3.20;
    if (proc_ver > 4.5 && proc_ver < 5.5) {
        knee = 0.80; s0 = 1.60; s1 = 4.00;
    } else if (proc_ver >= 5.5 && proc_ver < 6.5) {
        knee = 0.74; s0 = 1.40; s1 = 3.80;
    }
    let span = 1.0 - knee;
    let lin_pos = max(lin, vec3<f32>(0.0));
    let over_c = max(lin_pos - vec3<f32>(knee), vec3<f32>(0.0));
    let rgb_chan = select(
        lin_pos,
        vec3<f32>(knee) + span * (over_c / (over_c + vec3<f32>(span))),
        lin_pos > vec3<f32>(knee),
    );
    let max_ch = max(max(lin_pos.r, max(lin_pos.g, lin_pos.b)), 1e-6);
    let over_m = max(max_ch - knee, 0.0);
    let m_mapped = select(max_ch, knee + span * (over_m / (over_m + span)), max_ch > knee);
    let rgb_hue_exact = lin_pos * (m_mapped / max_ch);
    let w_spec = clamp(smoothstep_f(s0, s1, max_ch), 0.0, 1.0);
    lin = mix(rgb_hue_exact, rgb_chan, w_spec);

    var img = pow(clamp(lin, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));

    // 10. Base Curve (auto-relaxes upward highlight boost on -Hi / -Wh)
    let hi_relax = clamp(max(-highlights, -whites) / 100.0, 0.0, 1.0);
    if (is_linear && !has_profile_lut && profile_amount > 1e-4 && base_curve_mode > 0.5) {
        let c0 = clamp(img, vec3<f32>(0.0), vec3<f32>(1.0));
        var bc = c0;
        if (base_curve_mode > 1.5 && base_curve_mode < 2.5) {
            // film_high_contrast
            bc = pow(c0, vec3<f32>(0.90));
            bc = clamp(bc + 0.115 * sin(3.14159265 * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), vec3<f32>(0.0), vec3<f32>(1.0));
        } else if (base_curve_mode >= 2.5) {
            // film_extra_shadow
            bc = pow(c0, vec3<f32>(0.84));
            let sw = vec3<f32>(
                smoothstep_f(0.01, 0.12, bc.r) * (1.0 - smoothstep_f(0.18, 0.52, bc.r)),
                smoothstep_f(0.01, 0.12, bc.g) * (1.0 - smoothstep_f(0.18, 0.52, bc.g)),
                smoothstep_f(0.01, 0.12, bc.b) * (1.0 - smoothstep_f(0.18, 0.52, bc.b)),
            );
            bc = clamp(bc + 0.075 * sw, vec3<f32>(0.0), vec3<f32>(1.0));
            bc = clamp(bc + 0.030 * sin(3.14159265 * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), vec3<f32>(0.0), vec3<f32>(1.0));
        } else {
            // film_standard
            bc = pow(c0, vec3<f32>(0.88));
            bc = clamp(bc + 0.055 * sin(3.14159265 * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), vec3<f32>(0.0), vec3<f32>(1.0));
        }
        if (hi_relax > 1e-3) {
            let bc_up = max(bc - c0, vec3<f32>(0.0));
            let relax_w = vec3<f32>(
                smoothstep_f(0.52, 0.88, c0.r),
                smoothstep_f(0.52, 0.88, c0.g),
                smoothstep_f(0.52, 0.88, c0.b),
            );
            bc = bc - bc_up * (0.60 * hi_relax * relax_w);
        }
        img = bc;
    }

    // 11. Camera Match 1D LUT (256x1)
    if (has_profile_lut && profile_amount > 1e-4) {
        let pre_prof = img;
        let lut_col = vec3<f32>(
            textureSampleLevel(u_profile_lut, u_sampler, vec2<f32>(clamp(img.r, 0.0, 1.0), 0.5), 0.0).r,
            textureSampleLevel(u_profile_lut, u_sampler, vec2<f32>(clamp(img.g, 0.0, 1.0), 0.5), 0.0).g,
            textureSampleLevel(u_profile_lut, u_sampler, vec2<f32>(clamp(img.b, 0.0, 1.0), 0.5), 0.0).b,
        );
        img = mix(pre_prof, lut_col, clamp(profile_amount, 0.0, 1.0));
        if (hi_relax > 1e-3) {
            let prof_up = max(img - pre_prof, vec3<f32>(0.0));
            let relax_w = vec3<f32>(
                smoothstep_f(0.52, 0.88, pre_prof.r),
                smoothstep_f(0.52, 0.88, pre_prof.g),
                smoothstep_f(0.52, 0.88, pre_prof.b),
            );
            img = clamp(img - prof_up * (0.60 * hi_relax * relax_w), vec3<f32>(0.0), vec3<f32>(1.0));
        }
    }

    // 12. Brightness (luminance-preserving midtone power curve)
    if (abs(brightness) > 1e-4) {
        let bn = clamp(brightness / 100.0, -1.0, 1.0);
        let gamma = pow(2.0, -bn * 0.72);
        let y = luma709(img);
        let y_new = pow(clamp(y, 0.0, 1.0), gamma);
        let rgb_new = pow(clamp(img, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(gamma));
        let lum_col = clamp(img * (y_new / max(y, 1e-4)), vec3<f32>(0.0), vec3<f32>(1.0));
        let l_w = 0.85 * smoothstep_f(0.004, 0.03, y);
        img = clamp(mix(rgb_new, lum_col, l_w), vec3<f32>(0.0), vec3<f32>(1.0));
    }

    // 13. Contrast (Capture One Film-Standard 18% middle-grey pivot = 0.46)
    if (abs(contrast) > 1e-4) {
        let c = clamp(contrast / 100.0, -1.0, 1.0);
        let pivot = 0.46;
        let k = pow(2.0, c * 0.90);
        let y = luma709(img);
        let y_new = pivoted_power_scurve_f(y, pivot, k);
        let rgb_col = pivoted_power_scurve_v(img, pivot, k);
        let lum_col = clamp(img * (y_new / max(y, 1e-4)), vec3<f32>(0.0), vec3<f32>(1.0));
        let lum_w = 0.90 * smoothstep_f(0.004, 0.025, y);
        let contrast_col = mix(rgb_col, lum_col, lum_w);
        let protect = smoothstep_f(0.012, 0.07, y) * (1.0 - smoothstep_f(0.92, 0.99, y));
        let blend = 0.28 + 0.72 * protect;
        img = clamp(mix(img, contrast_col, blend), vec3<f32>(0.0), vec3<f32>(1.0));
    }

    // 14. Dehaze
    if (abs(dehaze) > 1e-4) {
        let dh = dehaze / 100.0;
        img = clamp((img - vec3<f32>(dh * 0.08)) * (1.0 + dh * 0.22), vec3<f32>(0.0), vec3<f32>(1.0));
    }

    // 15. Vibrance & Saturation
    if (abs(vibrance) > 1e-4 || abs(saturation) > 1e-4) {
        let y = luma709(img);
        if (abs(vibrance) > 1e-4) {
            let max_c = max(img.r, max(img.g, img.b));
            let min_c = min(img.r, min(img.g, img.b));
            let vib_amt = (vibrance / 100.0) * (1.0 - (max_c - min_c));
            img = clamp(vec3<f32>(y) + (img - vec3<f32>(y)) * (1.0 + vib_amt), vec3<f32>(0.0), vec3<f32>(1.0));
        }
        if (abs(saturation) > 1e-4) {
            let sat_scale = 1.0 + (saturation / 100.0);
            img = clamp(vec3<f32>(y) + (img - vec3<f32>(y)) * sat_scale, vec3<f32>(0.0), vec3<f32>(1.0));
        }
    }

    // 16. Tone Curve LUT (1024x1 RGBA16F/RGBA32F: rgb = master/channel)
    img = vec3<f32>(
        textureSampleLevel(u_curve_lut, u_sampler, vec2<f32>(clamp(img.r, 0.0, 1.0), 0.5), 0.0).r,
        textureSampleLevel(u_curve_lut, u_sampler, vec2<f32>(clamp(img.g, 0.0, 1.0), 0.5), 0.0).g,
        textureSampleLevel(u_curve_lut, u_sampler, vec2<f32>(clamp(img.b, 0.0, 1.0), 0.5), 0.0).b,
    );

    return clamp(img, vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    if (in.uv.x < 0.0 || in.uv.x > 1.0 || in.uv.y < 0.0 || in.uv.y > 1.0) {
        return vec4<f32>(0.06, 0.065, 0.075, 1.0);
    }

    let src = textureSample(u_tex, u_sampler, in.uv).rgb;
    var out_col = develop_pixel(src);

    // Display P3 color space transform when enabled
    if (u.out0.x > 0.5) {
        let lin_srgb = pow(out_col, vec3<f32>(2.2));
        let lin_p3 = max(srgb_to_p3(lin_srgb), vec3<f32>(0.0));
        out_col = pow(clamp(lin_p3, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));
    }

    // Bit-depth-aware IGN TPDF dither (prevents 8-bit / 10-bit gradient banding)
    let dither_amp = select(1.0 / 255.0, 1.0 / 1023.0, u.out0.y > 0.5);
    out_col = clamp(out_col + vec3<f32>(ign_dither(in.pos.xy) * dither_amp), vec3<f32>(0.0), vec3<f32>(1.0));

    return vec4<f32>(out_col, 1.0);
}
