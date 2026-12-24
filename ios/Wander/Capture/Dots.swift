/// Compiled when a stage opens, which takes a few milliseconds.
let dotShaders = """
#include <metal_stdlib>
using namespace metal;

struct Uniforms {
    float4x4 toCamera;      // world to the sensor's own axes: x along the picture, y up it, looking along -z
    float4 lens;            // fx, fy, cx, cy as parts of the picture's width and height
    float2 fit;             // how much of the upright picture fits the screen
    float2 screen;          // pixels
    float now;
    float size;             // metres across a dot
    float dim;
    float live;
};
struct Quad { float4 at [[position]]; float2 uv; };

// The picture comes off the sensor on its side.
static float4 place(float2 sensor, constant Uniforms &u) {
    float2 upright = float2(1 - sensor.y, sensor.x);
    return float4((upright.x * 2 - 1) * u.fit.x, (1 - upright.y * 2) * u.fit.y, 0, 1);
}
vertex Quad pictureVertex(uint i [[vertex_id]], constant Uniforms &u [[buffer(0)]]) {
    float2 s = float2(i & 1, i >> 1);
    Quad q;
    q.at = place(s, u);
    q.uv = s;
    return q;
}
static float4 shade(float3 rgb, float dim) {
    // Pulled towards the dark brown of the page, so the dots stand out.
    float grey = dot(rgb, float3(0.299, 0.587, 0.114));
    return float4(mix(mix(rgb, float3(grey), 0.55) * float3(1.0, 0.93, 0.84) * dim, float3(0.043, 0.035, 0.027), 0.12), 1);
}
fragment float4 pictureYuv(Quad q [[stage_in]], constant Uniforms &u [[buffer(0)]], texture2d<float> y [[texture(0)]], texture2d<float> c [[texture(1)]]) {
    constexpr sampler s(filter::linear);
    float2 uv = c.sample(s, q.uv).rg - 0.5;
    float l = y.sample(s, q.uv).r;
    return shade(saturate(float3(l + 1.402 * uv.y, l - 0.3441 * uv.x - 0.7141 * uv.y, l + 1.772 * uv.x)), u.dim);
}
fragment float4 pictureRgb(Quad q [[stage_in]], constant Uniforms &u [[buffer(0)]], texture2d<float> t [[texture(0)]]) {
    constexpr sampler s(filter::linear);
    return shade(t.sample(s, q.uv).rgb, u.dim);
}

struct Dot { float4 at [[position]]; float width [[point_size]]; float4 color; };

static Dot dot3(float3 c, float metres, float most, float4 color, constant Uniforms &u) {
    Dot d;
    float z = -c.z;
    float2 sensor = float2(u.lens.x * c.x / z + u.lens.z, -u.lens.y * c.y / z + u.lens.w);
    d.at = z > 0.05 ? place(sensor, u) : float4(2, 2, 0, 1);
    d.width = clamp(metres * u.lens.x * u.fit.y * u.screen.y / z, 2.0, most);
    d.color = color;
    return d;
}

/// Everything scanned so far: x, y, z and when.
vertex Dot cloudVertex(uint i [[vertex_id]], constant Uniforms &u [[buffer(0)]], const device float4 *points [[buffer(1)]], texture2d<ushort> depth [[texture(0)]]) {
    float4 p = points[i];
    float3 c = (u.toCamera * float4(p.xyz, 1)).xyz;
    float age = saturate((u.now - p.w) / 0.7);
    float pop = 1 + 1.1 * (1 - age) * (1 - age);
    float3 color = mix(float3(0.925, 0.910, 0.875), float3(0.878, 0.576, 0.184), age) * clamp(1.15 - 0.13 * -c.z, 0.45, 1.0);
    Dot d = dot3(c, u.size * pop, 15 * pop, float4(color, 1), u);
    // Not through walls.
    float z = -c.z;
    float2 s = float2(u.lens.x * c.x / z + u.lens.z, -u.lens.y * c.y / z + u.lens.w);
    if (z > 0.05 && all(s > 0) && all(s < 1)) {
        float seen = depth.read(uint2(s * float2(depth.get_width(), depth.get_height()))).r / 1000.0;
        if (seen > 0 && z > seen + 0.12 + 0.04 * z) d.width = 0, d.at = float4(2, 2, 0, 1);
    }
    return d;
}
/// What the LiDAR sees this moment, as a relief of dots.
vertex Dot liveVertex(uint i [[vertex_id]], constant Uniforms &u [[buffer(0)]], texture2d<ushort> depth [[texture(0)]]) {
    uint2 step = uint2(3, 3), n = uint2(depth.get_width(), depth.get_height()) / step;
    uint2 cell = uint2(i % n.x, i / n.x) * step + 1;
    float z = depth.read(cell).r / 1000.0;
    float2 s = (float2(cell) + 0.5) / float2(depth.get_width(), depth.get_height());
    Dot d;
    d.at = z > 0 ? place(s, u) : float4(2, 2, 0, 1);
    // Near is large and bright, far is small and dark: the same thing a hand reads from raised dots.
    float near = saturate(1.25 - z / 4.2);
    float gap = 3.0 / depth.get_width() * u.fit.y * u.screen.y;
    d.width = gap * mix(0.22, 0.92, near);
    d.color = float4(mix(float3(0.478, 0.278, 0.075) * 0.75, float3(0.878, 0.576, 0.184), near) + float3(0.05, 0.3, 0.6) * 0.5 * saturate((1.1 - z) / 0.7), 1);
    return d;
}
/// The way to walk.
vertex Dot wayVertex(uint i [[vertex_id]], constant Uniforms &u [[buffer(0)]], const device float4 *points [[buffer(1)]]) {
    float3 c = (u.toCamera * float4(points[i].xyz, 1)).xyz;
    return dot3(c, 0.075, 48, float4(0.925, 0.910, 0.875, 1), u);
}
fragment float4 dotFragment(Dot d [[stage_in]], float2 p [[point_coord]]) {
    float r = length(p - 0.5) * 2;
    float edge = fwidth(r);
    float a = 1 - smoothstep(1 - edge * 1.5, 1.0, r);
    if (a < 0.02) discard_fragment();
    return float4(d.color.rgb, a);
}
"""
