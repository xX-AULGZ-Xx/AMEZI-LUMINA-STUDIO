// AMEZI Lumina Studio — Phase 150 WGSL Compute Shader: Real-Time 256-Bin Histogram
// Uses workgroup shared memory atomics to minimize global atomic contention on 20MP-60MP images.

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> hist: array<atomic<u32>, 1024>;
// Layout: [0..255] = R, [256..511] = G, [512..767] = B, [768..1023] = Rec.709 Luma

var<workgroup> local_r: array<atomic<u32>, 256>;
var<workgroup> local_g: array<atomic<u32>, 256>;
var<workgroup> local_b: array<atomic<u32>, 256>;
var<workgroup> local_y: array<atomic<u32>, 256>;

fn to_bin(v: f32) -> u32 {
    return u32(clamp(v, 0.0, 1.0) * 255.0 + 0.5);
}

@compute @workgroup_size(16, 16, 1)
fn cs_histogram(
    @builtin(global_invocation_id) gid: vec3<u32>,
    @builtin(local_invocation_index) lid: u32,
) {
    // 1. Zero workgroup-local bins (256 threads == 256 bins)
    atomicStore(&local_r[lid], 0u);
    atomicStore(&local_g[lid], 0u);
    atomicStore(&local_b[lid], 0u);
    atomicStore(&local_y[lid], 0u);
    workgroupBarrier();

    // 2. Accumulate pixel into workgroup-local bins
    let dims = textureDimensions(src_tex);
    if (gid.x < dims.x && gid.y < dims.y) {
        let px = clamp(textureLoad(src_tex, vec2<i32>(gid.xy), 0).rgb, vec3<f32>(0.0), vec3<f32>(1.0));
        let y = 0.2126 * px.r + 0.7152 * px.g + 0.0722 * px.b;
        atomicAdd(&local_r[to_bin(px.r)], 1u);
        atomicAdd(&local_g[to_bin(px.g)], 1u);
        atomicAdd(&local_b[to_bin(px.b)], 1u);
        atomicAdd(&local_y[to_bin(y)], 1u);
    }
    workgroupBarrier();

    // 3. Flush workgroup-local bins into global storage buffer
    let vr = atomicLoad(&local_r[lid]);
    let vg = atomicLoad(&local_g[lid]);
    let vb = atomicLoad(&local_b[lid]);
    let vy = atomicLoad(&local_y[lid]);
    if (vr > 0u) { atomicAdd(&hist[lid], vr); }
    if (vg > 0u) { atomicAdd(&hist[256u + lid], vg); }
    if (vb > 0u) { atomicAdd(&hist[512u + lid], vb); }
    if (vy > 0u) { atomicAdd(&hist[768u + lid], vy); }
}
