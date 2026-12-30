// AMEZI Lumina Studio — Phase 152 WGSL Compute Shader: Local Masks
// Supports Linear Gradient, Radial Gradient, and Luminance Range Masking
// with Phase 148 Capture One Classic monotonic Highlight & White recovery.

struct LocalMaskUniforms {
    // shape0: x=type (0=linear, 1=radial), y=invert (0/1), z=feather (0..1), w=opacity (0..1)
    shape0: vec4<f32>,
    // linear: xy=start (0..1), zw=end (0..1)
    // radial: xy=center (0..1), zw=radii (rx, ry)
    coords: vec4<f32>,
    // adj0: x=exposure, y=highlights, z=shadows, w=whites
    adj0: vec4<f32>,
    // adj1: x=blacks, y=contrast, z=saturation, w=unused
    adj1: vec4<f32>,
    // luma_range: x=low, y=high, z=softness, w=enabled (0/1)
    luma_range: vec4<f32>,
};

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var dst_tex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> u: LocalMaskUniforms;

fn luma709(c: vec3<f32>) -> f32 {
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

fn compute_mask_weight(uv: vec2<f32>, src_luma: f32) -> f32 {
    let mtype = u.shape0.x;
    let invert = u.shape0.y > 0.5;
    let feather = clamp(u.shape0.z, 0.02, 1.0);
    let opacity = clamp(u.shape0.w, 0.0, 1.0);

    var w = 0.0;
    if (mtype < 0.5) {
        // Linear gradient: 1.0 at start, smoothly fades to 0.0 at end
        let a = u.coords.xy;
        let b = u.coords.zw;
        let ab = b - a;
        let len2 = max(dot(ab, ab), 1e-6);
        let t = clamp(dot(uv - a, ab) / len2, 0.0, 1.0);
        w = 1.0 - smoothstep(0.0, 1.0, t);
    } else {
        // Radial elliptical gradient: 1.0 inside core, fades through feather to 0.0
        let center = u.coords.xy;
        let r = max(u.coords.zw, vec2<f32>(1e-4));
        let d = length((uv - center) / r);
        let inner = max(0.0, 1.0 - feather);
        w = 1.0 - smoothstep(inner, 1.0, d);
    }

    if (invert) {
        w = 1.0 - w;
    }

    if (u.luma_range.w > 0.5) {
        let lo = u.luma_range.x;
        let hi = u.luma_range.y;
        let soft = max(u.luma_range.z, 0.02);
        let lr = smoothstep(lo - soft, lo + soft, src_luma) * (1.0 - smoothstep(hi - soft, hi + soft, src_luma));
        w = w * lr;
    }

    return clamp(w * opacity, 0.0, 1.0);
}

@compute @workgroup_size(16, 16, 1)
fn cs_local_mask(@builtin(global_invocation_id) gid: vec3<u32>) {
    let dims = textureDimensions(src_tex);
    if (gid.x >= dims.x || gid.y >= dims.y) {
        return;
    }
    let pos = vec2<i32>(gid.xy);
    let src = max(textureLoad(src_tex, pos, 0).rgb, vec3<f32>(0.0));
    let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) / vec2<f32>(dims);

    let y_src = luma709(src);
    let w = compute_mask_weight(uv, y_src);
    if (w <= 1e-4) {
        textureStore(dst_tex, pos, vec4<f32>(src, 1.0));
        return;
    }

    let exposure = u.adj0.x;
    let highlights = u.adj0.y;
    let shadows = u.adj0.z;
    let whites = u.adj0.w;
    let blacks = u.adj1.x;
    let contrast = u.adj1.y;
    let saturation = u.adj1.z;

    var lin = pow(clamp(src, vec3<f32>(0.0), vec3<f32>(4.0)), vec3<f32>(2.2));
    if (abs(exposure) > 1e-4) {
        lin = lin * pow(2.0, exposure);
    }

    var y = max(luma709(lin), 1e-6);
    var p = y / (y + 0.5);

    // Phase 148 Capture One Classic Local Highlight & White (Strictly Monotonic C1 Rational Shoulder)
    if (highlights < -1e-4 || whites < -1e-4) {
        let y0 = y;
        if (highlights < -1e-4) {
            let h_amt = clamp(-highlights / 100.0, 0.0, 1.0);
            let xh = max(0.0, y - 0.16);
            y = min(y, 0.16) + xh / (1.0 + 1.85 * h_amt * xh);
        }
        if (whites < -1e-4) {
            let w_amt = clamp(-whites / 100.0, 0.0, 1.0);
            let xw = max(0.0, y - 0.12);
            y = min(y, 0.12) + xw * (1.0 - 0.44 * w_amt) / (1.0 + 0.42 * w_amt * xw);
        }
        lin = lin * (y / y0);
        p = y / (y + 0.5);
    }

    var ev = 0.0;
    if (highlights > 1e-4) {
        ev = ev + (highlights / 100.0) * 1.15 * smoothstep(0.30, 0.85, p);
    }
    if (whites > 1e-4) {
        ev = ev + (whites / 100.0) * 1.25 * smoothstep(0.38, 0.85, p);
    }
    if (abs(shadows) > 1e-4) {
        ev = ev + (shadows / 100.0) * 1.55 * (1.0 - smoothstep(0.05, 0.40, p));
    }
    if (abs(blacks) > 1e-4) {
        ev = ev + (blacks / 100.0) * 1.10 * (1.0 - smoothstep(0.0, 0.16, p));
    }
    lin = lin * pow(2.0, ev);

    var adj = pow(clamp(lin, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));

    if (abs(contrast) > 1e-4) {
        let c = clamp(contrast / 100.0, -1.0, 1.0);
        let k = 1.0 + c * 0.45;
        adj = clamp((adj - vec3<f32>(0.5)) * k + vec3<f32>(0.5), vec3<f32>(0.0), vec3<f32>(1.0));
    }
    if (abs(saturation) > 1e-4) {
        let ys = luma709(adj);
        let s_scale = 1.0 + (saturation / 100.0);
        adj = clamp(vec3<f32>(ys) + (adj - vec3<f32>(ys)) * s_scale, vec3<f32>(0.0), vec3<f32>(1.0));
    }

    let out_rgb = mix(src, adj, w);
    textureStore(dst_tex, pos, vec4<f32>(out_rgb, 1.0));
}
