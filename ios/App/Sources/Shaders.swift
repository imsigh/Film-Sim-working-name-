import ProcessCore

/// Metal shaders, compiled at launch. Uniform blocks are plain runs of floats so the Swift side can pass [Float].
enum Shaders {
    static let source = """
#include <metal_stdlib>
using namespace metal;

constexpr sampler lin(filter::linear, mip_filter::linear, address::clamp_to_edge);

struct VOut { float4 pos [[position]]; float2 uv; };

vertex VOut vsFull(uint vid [[vertex_id]]) {
    float2 p = float2((vid << 1) & 2, vid & 2);
    VOut o; o.pos = float4(p * 2.0 - 1.0, 0.0, 1.0); o.uv = float2(p.x, 1.0 - p.y); return o;
}

static float log10f(float x) { return log(x) * 0.4342945; }
static float pow10(float x) { return exp(x * 2.3025851); }

// Response table over (log10 latent atoms on a 1 um^2 crystal, development dose).
static float4 lut(texture2d<float> t, float x, float dose) {
    float u = (clamp((x - (\(K.xMin))) / \(K.xMax - K.xMin), 0.0, 1.0) * \(K.lutW - 1).0 + 0.5) / \(K.lutW).0;
    float v = (sqrt(clamp(dose / \(K.aMax), 0.0, 1.0)) * \(K.lutH - 1).0 + 0.5) / \(K.lutH).0;
    return t.sample(lin, float2(u, v), level(0.0));
}

static float4 blur4(texture2d<float> t, float2 uv, float lod) {
    float2 px = exp2(lod) / float2(t.get_width(), t.get_height()) * 0.75 * smoothstep(0.0, 1.0, lod);
    float4 s = t.sample(lin, uv, level(lod)) * 0.36;
    s += 0.16 * (t.sample(lin, uv + px, level(lod)) + t.sample(lin, uv - px, level(lod))
               + t.sample(lin, uv + px * float2(1.0, -1.0), level(lod)) + t.sample(lin, uv + px * float2(-1.0, 1.0), level(lod)));
    return s;
}

static float hash(int2 q) {
    uint n = uint(q.x) * 1597334677u ^ uint(q.y) * 3812015801u;
    n = (n ^ (n >> 15)) * 2246822519u; n ^= n >> 13; n *= 3266489917u; n ^= n >> 16;
    return float(n >> 8) * (2.0 / 16777216.0) - 1.0;
}
static float vnoise(float2 p) {
    float2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); int2 q = int2(i);
    return mix(mix(hash(q), hash(q + int2(1, 0)), f.x), mix(hash(q + int2(0, 1)), hash(q + int2(1, 1)), f.x), f.y);
}
static float grain(float2 p) { return (vnoise(p) + vnoise(p * 1.93 + 31.7) + 0.5 * vnoise(p * 0.53 + 11.3)) * 1.57; }
static float3 encode(float3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(12.92 * c, 1.055 * pow(c, float3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
static float radius2(float2 uv, float asp) {
    float2 q = (uv - 0.5) * float2(asp, 1.0);
    return dot(q, q) / (0.25 * (asp * asp + 1.0));
}

// Pass 1: scene through filter and lens geometry onto the film plane, as relative exposure.
struct SceneU { float wr, wg, wb, ca, dist, vig, head, asp; };
fragment float4 fsScene(VOut in [[stage_in]], texture2d<float> src [[texture(0)]], constant SceneU &u [[buffer(0)]]) {
    float2 d = in.uv - 0.5; float r2 = radius2(in.uv, u.asp);
    float2 dd = d * (1.0 + u.dist * (r2 - 1.0));
    float3 c;
    c.r = src.sample(lin, 0.5 + dd * (1.0 + u.ca * r2)).r;
    c.g = src.sample(lin, 0.5 + dd).g;
    c.b = src.sample(lin, 0.5 + dd * (1.0 - u.ca * r2)).b;
    c = max(c, 0.0);
    float m = max(c.r, max(c.g, c.b)); float e = smoothstep(0.8, 1.0, m);
    c *= 1.0 + (exp2(u.head) - 1.0) * e * e;
    float h = dot(c, float3(u.wr, u.wg, u.wb)); float cv = 1.0 / (1.0 + u.vig * r2);
    return float4(max(h * cv * cv, 0.0), 0.0, 0.0, 1.0);
}

// Pass 2: aberration blur and flare, scatter and halation in the film, then photons to latent silver atoms
// (mean count on a 1 um^2 crystal) with reciprocity loss.
struct FilmU { float asp, flare, glow, glowLod, field, hal, halLod, scatter, q, recA, recT, pad; };
fragment float4 fsFilm(VOut in [[stage_in]], texture2d<float> h [[texture(0)]], constant FilmU &u [[buffer(0)]]) {
    float r2 = radius2(in.uv, u.asp);
    float hs = blur4(h, in.uv, u.field * r2).r;
    float glow = 0.6 * blur4(h, in.uv, u.glowLod).r + 0.4 * blur4(h, in.uv, u.glowLod + 1.6).r;
    float avg = h.sample(lin, in.uv, level(20.0)).r;
    float hl = (1.0 - u.glow - u.flare) * hs + u.glow * glow + u.flare * avg;
    hl = mix(hl, blur4(h, in.uv, 1.0).r, u.scatter * 0.6);
    float hal = 0.55 * blur4(h, in.uv, u.halLod).r + 0.45 * blur4(h, in.uv, u.halLod + 1.3).r;
    float m1 = u.q * (hl + u.hal * hal);
    m1 *= 1.0 - exp(-(m1 * u.recA + 2.0) * u.recT);
    return float4(m1, 0.0, 0.0, 1.0);
}

// Development step. State per cell of emulsion: r reducing capacity left (eq/L), g bromide and acid released (mol/L),
// b accumulated development dose, a accumulated fog dose.
struct DevU { float dt, kr, kp, sr, sp, mixv, lodR, lodP, rb, pb, r0, ph0, br0, beta, ks, k1, pka1, n1, k2, pka2, kbr, kbrF, kT, ag; };
fragment float4 fsDevelop(VOut in [[stage_in]], texture2d<float> film [[texture(0)]], texture2d<float> state [[texture(1)]],
                          texture2d<float> table [[texture(2)]], constant DevU &u [[buffer(0)]]) {
    float4 s = state.sample(lin, in.uv, level(0.0));
    float R = mix(s.r, u.rb, u.mixv), P = mix(s.g, u.pb, u.mixv), A = s.b, Af = s.a;
    float Rn = mix(blur4(state, in.uv, u.lodR).r, u.rb, u.mixv), Pn = mix(blur4(state, in.uv, u.lodP).g, u.pb, u.mixv);
    float Rl = mix(u.rb, Rn, u.sr), Pl = mix(u.pb, Pn, u.sp);
    R = Rl + (R - Rl) * exp(-u.kr * u.dt); P = Pl + (P - Pl) * exp(-u.kp * u.dt);
    float pH = max(u.ph0 - (P - u.br0) / u.beta, 5.0), rho = max(R / u.r0, 0.0), sat = rho * (1.0 + u.ks) / (rho + u.ks);
    float base = sat * (u.k1 * (u.n1 + (1.0 - u.n1) / (1.0 + pow10(u.pka1 - pH))) + u.k2 / (1.0 + pow10(u.pka2 - pH)));
    float dA = base / (1.0 + u.kbr * P) * u.kT * u.dt;
    float dAf = base * (1.0 + pow10(pH - 11.5)) / (1.0 + u.kbrF * P) * u.kT * u.dt;
    float x = log10f(max(film.sample(lin, in.uv, level(1.0)).r, 1e-8));
    float dAg = u.ag * (lut(table, x, A + dA).b - lut(table, x, A).b);
    if (dAg > R) { float sc = R / max(dAg, 1e-9); dA *= sc; dAf *= sc; dAg = R; }
    return float4(R - dAg, P + dAg, A + dA, Af + dAf);
}

// Final pass: developed silver from latent image and dose, grain from crystal statistics, stain, then print or negative.
struct FinalU { float mode, cx, cy, zoom, umX, umY, dmax, tauF, phiG, stain, soft, cell, apert, anchor, ps, pm, pe, pdmax,
                baseR, baseG, baseB, exR, exG, exB; };
fragment float4 fsFinal(VOut in [[stage_in]], texture2d<float> film [[texture(0)]], texture2d<float> state [[texture(1)]],
                        texture2d<float> table [[texture(2)]], constant FinalU &u [[buffer(0)]]) {
    float2 uv = float2(u.cx, u.cy) + (in.uv - 0.5) / u.zoom;
    float4 cs = state.sample(lin, uv, level(0.0));
    float x = log10f(max(film.sample(lin, uv, level(u.soft)).r, 1e-8));
    float4 L = lut(table, x, cs.b);
    float fog = 1.0 - exp(-pow(cs.a / u.tauF, 2.0)), F = L.r + (1.0 - L.r) * fog;
    float D = u.dmax * F;
    // Siedentopf: variance of density = 0.434 D a / A, with a the mean developed-grain area and A the area one pixel sees
    float cell = max(u.cell, u.apert);
    float n = grain(uv * float2(u.umX, u.umY) / cell);
    float Dg = max(D + n * sqrt(0.434 * D * L.g * u.phiG) / cell, 0.0);
    float Dp = Dg + u.stain * D;
    if (u.mode > 0.5) {
        float3 t = float3(pow10(-(Dg + 0.22))) * pow(float3(0.93, 0.8, 0.55), float3(u.stain * D * 2.2));
        return float4(encode(t * 1.5), 1.0);
    }
    float lE = -(Dp - u.anchor) + u.pe * 0.30103;
    float dp = u.pdmax / (1.0 + exp(-u.ps * (lE - u.pm)));
    float3 col = float3(u.baseR, u.baseG, u.baseB) * pow(float3(pow10(-dp)), float3(u.exR, u.exG, u.exB));
    return float4(encode(col), 1.0);
}

// Viewfinder: spectral response, falloff and the large-area tone curve of the current process. No local chemistry.
struct PrevU { float wr, wg, wb, vig, asp, lo, hi, cell, sigma, seed, baseR, baseG, baseB, exR, exG, exB; };
fragment float4 fsPreview(VOut in [[stage_in]], texture2d<float> frame [[texture(0)]], texture2d<float> tone [[texture(1)]],
                          constant PrevU &u [[buffer(0)]]) {
    float3 c = frame.sample(lin, in.uv).rgb;
    float cv = 1.0 / (1.0 + u.vig * radius2(in.uv, u.asp));
    float h = max(dot(c, float3(u.wr, u.wg, u.wb)) * cv * cv, 1e-6);
    float t = clamp((log10f(h) - u.lo) / (u.hi - u.lo), 0.0, 1.0);
    float refl = tone.sample(lin, float2((t * 255.0 + 0.5) / 256.0, 0.5), level(0.0)).r;
    float2 px = in.uv * float2(frame.get_width(), frame.get_height());
    float dp = max(-log10f(max(refl, 1e-4)) + grain(px / u.cell + u.seed) * u.sigma * sqrt(clamp(refl * 4.0, 0.0, 1.0)), 0.0);
    float3 col = float3(u.baseR, u.baseG, u.baseB) * pow(float3(pow10(-dp)), float3(u.exR, u.exG, u.exB));
    return float4(encode(col), 1.0);
}
"""
}
