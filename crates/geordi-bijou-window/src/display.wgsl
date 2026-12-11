// Display transfer only. The canonical shader has already produced the sRGB code bytes.
@group(0) @binding(0) var canonical: texture_2d<u32>;

@group(0) @binding(1) var<uniform> visible_grid_px: vec2<u32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
    let vertices = array(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
    return vec4(vertices[i], 0.0, 1.0);
}

fn bytes_at(p: vec4<f32>) -> vec4<f32> {
    let xy = vec2<u32>(p.xy);
    if any(xy >= visible_grid_px) || any(xy >= textureDimensions(canonical)) {
        return vec4<f32>(13.0, 17.0, 23.0, 255.0) / 255.0;
    }
    return vec4<f32>(textureLoad(canonical, vec2<i32>(xy), 0)) / 255.0;
}

@fragment fn fs(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    return bytes_at(p);
}

// On an sRGB-only swapchain, undo the hardware transfer before attachment conversion.
@fragment fn fs_srgb(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let c = bytes_at(p);
    let linear = select(pow((c.rgb + 0.055) / 1.055, vec3<f32>(2.4)), c.rgb / 12.92,
                        c.rgb <= vec3<f32>(0.04045));
    return vec4(linear, c.a);
}
