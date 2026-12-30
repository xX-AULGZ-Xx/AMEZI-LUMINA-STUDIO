// AMEZI Lumina Studio — Phase 151 WGSL Compute Shaders:
// 1. cs_denoise_ycbcr  : BT.709 YCbCr Bilateral Color NR + Edge-Gated Luminance NR
// 2. cs_capture_sharpen: Capture One Dual-Radius OLPF Deconvolution in sqrt(luma) space

struct DetailUniforms {
    // denoise: x=luma_nr (0..100), y=luma_detail (0..100), z=color_nr (0..100), w=unused
    denoise: vec4<f32>,
    // sharpen: x=mode (0=off, 1=natural, 2=capture_one, 3=crisp), y=iso, z=width, w=height
    sharpen: vec4<f32>,
};

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var dst_tex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> u: DetailUniforms;

fn luma709(c: vec3<f32>) -> f32 {
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

fn load_clamped(p: vec2<i32>, dims: vec2<i32>) -> vec3<f32> {
    let cp = clamp(p, vec2<i32>(0), dims - vec2<i32>(1));
    return max(textureLoad(src_tex, cp, 0).rgb, vec3<f32>(0.0));
}

@compute @workgroup_size(16, 16, 1)
fn cs_denoise_ycbcr(@builtin(global_invocation_id) gid: vec3<u32>) {
    let dims_u = textureDimensions(src_tex);
    if (gid.x >= dims_u.x || gid.y >= dims_u.y) {
        return;
    }
    let dims = vec2<i32>(dims_u);
    let pos = vec2<i32>(gid.xy);
    let center = clamp(load_clamped(pos, dims), vec3<f32>(0.0), vec3<f32>(1.0));

    let l_amt = clamp(u.denoise.x, 0.0, 100.0);
    let l_detail = clamp(u.denoise.y, 0.0, 100.0) / 100.0;
    let c_amt = clamp(u.denoise.z, 0.0, 100.0);

    if (l_amt <= 1e-4 && c_amt <= 1e-4) {
        textureStore(dst_tex, pos, vec4<f32>(center, 1.0));
        return;
    }

    let y0 = luma709(center);
    let cr0 = center.r - y0;
    let cb0 = center.b - y0;

    let c_str = c_amt / 100.0;
    let l_str = l_amt / 100.0;
    let sigma_c = 0.05 + 0.22 * c_str;
    let sigma_y = (0.025 + 0.135 * l_str) * (1.28 - 0.68 * l_detail);
    let sigma_s = 2.0 + 1.8 * max(c_str, l_str);
    let inv_2sc2 = 0.5 / max(sigma_c * sigma_c, 1e-6);
    let inv_2sy2 = 0.5 / max(sigma_y * sigma_y, 1e-6);
    let inv_2ss2 = 0.5 / max(sigma_s * sigma_s, 1e-6);

    var sum_cr = 0.0;
    var sum_cb = 0.0;
    var w_c = 0.0;
    var sum_y = 0.0;
    var w_y = 0.0;

    // 7x7 bilateral neighborhood (radius 3)
    for (var dy: i32 = -3; dy <= 3; dy = dy + 1) {
        for (var dx: i32 = -3; dx <= 3; dx = dx + 1) {
            let s = clamp(load_clamped(pos + vec2<i32>(dx, dy), dims), vec3<f32>(0.0), vec3<f32>(1.0));
            let ys = luma709(s);
            let crs = s.r - ys;
            let cbs = s.b - ys;

            let dist2 = f32(dx * dx + dy * dy);
            let ws = exp(-dist2 * inv_2ss2);

            if (c_amt > 1e-4) {
                let dcr = crs - cr0;
                let dcb = cbs - cb0;
                let wc = ws * exp(-(dcr * dcr + dcb * dcb) * inv_2sc2);
                sum_cr = sum_cr + crs * wc;
                sum_cb = sum_cb + cbs * wc;
                w_c = w_c + wc;
            }
            if (l_amt > 1e-4) {
                let dyy = ys - y0;
                let wy = ws * exp(-(dyy * dyy) * inv_2sy2);
                sum_y = sum_y + ys * wy;
                w_y = w_y + wy;
            }
        }
    }

    var cr_out = cr0;
    var cb_out = cb0;
    if (c_amt > 1e-4 && w_c > 1e-6) {
        let c_blend = min(1.0, c_str * 1.15);
        cr_out = mix(cr0, sum_cr / w_c, c_blend);
        cb_out = mix(cb0, sum_cb / w_c, c_blend);
    }

    var y_out = y0;
    if (l_amt > 1e-4 && w_y > 1e-6) {
        var y_dn = sum_y / w_y;
        // Edge-gated high-frequency Luminance Detail recovery
        if (l_detail > 1e-4) {
            let gx = luma709(load_clamped(pos + vec2<i32>(1, 0), dims)) - luma709(load_clamped(pos + vec2<i32>(-1, 0), dims));
            let gy = luma709(load_clamped(pos + vec2<i32>(0, 1), dims)) - luma709(load_clamped(pos + vec2<i32>(0, -1), dims));
            let grad = sqrt(gx * gx + gy * gy);
            let edge_gate = clamp((grad - 0.035) / 0.10, 0.0, 1.0);
            y_dn = clamp(y_dn + (y0 - y_dn) * edge_gate * (l_detail * 0.72), 0.0, 1.0);
        }
        y_out = mix(y0, y_dn, l_str * 0.88);
    }

    let r_out = y_out + cr_out;
    let b_out = y_out + cb_out;
    let g_out = (y_out - 0.2126 * r_out - 0.0722 * b_out) * (1.0 / 0.7152);
    textureStore(dst_tex, pos, vec4<f32>(clamp(vec3<f32>(r_out, g_out, b_out), vec3<f32>(0.0), vec3<f32>(1.0)), 1.0));
}

@compute @workgroup_size(16, 16, 1)
fn cs_capture_sharpen(@builtin(global_invocation_id) gid: vec3<u32>) {
    let dims_u = textureDimensions(src_tex);
    if (gid.x >= dims_u.x || gid.y >= dims_u.y) {
        return;
    }
    let dims = vec2<i32>(dims_u);
    let pos = vec2<i32>(gid.xy);
    let center = load_clamped(pos, dims);

    let mode = u.sharpen.x;
    if (mode < 0.5) {
        textureStore(dst_tex, pos, vec4<f32>(center, 1.0));
        return;
    }

    // Gains matching backend/app/pipeline/color_tone.py apply_raw_dual_radius_deconv_f32
    var r1_gain = 0.82;
    var r2_gain = 0.26;
    var max_neg = 0.080;
    var max_pos = 0.058;
    if (mode < 1.5) {
        // natural
        r1_gain = 0.45; r2_gain = 0.14; max_neg = 0.052; max_pos = 0.038;
    } else if (mode > 2.5) {
        // crisp
        r1_gain = 1.12; r2_gain = 0.38; max_neg = 0.105; max_pos = 0.076;
    }

    let y0 = max(luma709(center), 0.0);
    let lc = sqrt(y0);

    // Radius 1: 8-neighbor isotropic 1px ring (4 cardinal * 0.15 + 4 diagonal * 0.10 = 1.0)
    let y_n = sqrt(max(luma709(load_clamped(pos + vec2<i32>(0, -1), dims)), 0.0));
    let y_s = sqrt(max(luma709(load_clamped(pos + vec2<i32>(0, 1), dims)), 0.0));
    let y_e = sqrt(max(luma709(load_clamped(pos + vec2<i32>(1, 0), dims)), 0.0));
    let y_w = sqrt(max(luma709(load_clamped(pos + vec2<i32>(-1, 0), dims)), 0.0));
    let y_ne = sqrt(max(luma709(load_clamped(pos + vec2<i32>(1, -1), dims)), 0.0));
    let y_nw = sqrt(max(luma709(load_clamped(pos + vec2<i32>(-1, -1), dims)), 0.0));
    let y_se = sqrt(max(luma709(load_clamped(pos + vec2<i32>(1, 1), dims)), 0.0));
    let y_sw = sqrt(max(luma709(load_clamped(pos + vec2<i32>(-1, 1), dims)), 0.0));
    let blur_r1 = 0.15 * (y_n + y_s + y_e + y_w) + 0.10 * (y_ne + y_nw + y_se + y_sw);

    // Radius 2: 4-cardinal 2px micro-contrast ring
    let y_n2 = sqrt(max(luma709(load_clamped(pos + vec2<i32>(0, -2), dims)), 0.0));
    let y_s2 = sqrt(max(luma709(load_clamped(pos + vec2<i32>(0, 2), dims)), 0.0));
    let y_e2 = sqrt(max(luma709(load_clamped(pos + vec2<i32>(2, 0), dims)), 0.0));
    let y_w2 = sqrt(max(luma709(load_clamped(pos + vec2<i32>(-2, 0), dims)), 0.0));
    let blur_r2 = 0.25 * (y_n2 + y_s2 + y_e2 + y_w2);

    // ISO-adaptive threshold (never sharpens flat high-ISO grain)
    let iso = max(u.sharpen.y, 100.0);
    let iso_t = clamp((log2(iso / 400.0)) / 4.0, 0.0, 1.0);
    let thr = mix(0.008, 0.032, iso_t);
    let d1 = lc - blur_r1;
    let d2 = lc - blur_r2;
    let edge_w = smoothstep(thr * 0.4, thr * 1.6, abs(d1));

    // Asymmetric anti-halo clamp + backlit highlight guard
    let hi_guard = 1.0 - 0.55 * smoothstep(0.75, 1.15, lc);
    let delta = clamp((d1 * r1_gain + d2 * r2_gain) * edge_w * hi_guard, -max_neg, max_pos);
    let lc_new = max(lc + delta, 0.0);
    let y_new = lc_new * lc_new;
    let ratio = select(1.0, y_new / max(y0, 1e-6), y0 > 1e-6);

    textureStore(dst_tex, pos, vec4<f32>(center * ratio, 1.0));
}
