#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#define MX_SIMD_WASM 1
#elif defined(__ARM_NEON) || defined(__aarch64__)
#include <arm_neon.h>
#define MX_SIMD_NEON 1
#else
#define MX_SIMD_SCALAR 1
#endif

namespace mx {

struct alignas(16) f32x4 {
#if defined(MX_SIMD_WASM)
    v128_t v;
    f32x4() : v(wasm_f32x4_splat(0.0f)) {}
    explicit f32x4(v128_t vec) : v(vec) {}
    static f32x4 splat(float s) { return f32x4(wasm_f32x4_splat(s)); }
    static f32x4 load(const float* ptr) { return f32x4(wasm_v128_load(ptr)); }
    void store(float* ptr) const { wasm_v128_store(ptr, v); }
    f32x4 operator+(const f32x4& o) const { return f32x4(wasm_f32x4_add(v, o.v)); }
    f32x4 operator-(const f32x4& o) const { return f32x4(wasm_f32x4_sub(v, o.v)); }
    f32x4 operator*(const f32x4& o) const { return f32x4(wasm_f32x4_mul(v, o.v)); }
    f32x4 operator/(const f32x4& o) const { return f32x4(wasm_f32x4_div(v, o.v)); }
    static f32x4 min(const f32x4& a, const f32x4& b) { return f32x4(wasm_f32x4_pmin(a.v, b.v)); }
    static f32x4 max(const f32x4& a, const f32x4& b) { return f32x4(wasm_f32x4_pmax(a.v, b.v)); }
#elif defined(MX_SIMD_NEON)
    float32x4_t v;
    f32x4() : v(vdupq_n_f32(0.0f)) {}
    explicit f32x4(float32x4_t vec) : v(vec) {}
    static f32x4 splat(float s) { return f32x4(vdupq_n_f32(s)); }
    static f32x4 load(const float* ptr) { return f32x4(vld1q_f32(ptr)); }
    void store(float* ptr) const { vst1q_f32(ptr, v); }
    f32x4 operator+(const f32x4& o) const { return f32x4(vaddq_f32(v, o.v)); }
    f32x4 operator-(const f32x4& o) const { return f32x4(vsubq_f32(v, o.v)); }
    f32x4 operator*(const f32x4& o) const { return f32x4(vmulq_f32(v, o.v)); }
    f32x4 operator/(const f32x4& o) const { return f32x4(vdivq_f32(v, o.v)); }
    static f32x4 min(const f32x4& a, const f32x4& b) { return f32x4(vminq_f32(a.v, b.v)); }
    static f32x4 max(const f32x4& a, const f32x4& b) { return f32x4(vmaxq_f32(a.v, b.v)); }
#else
    float d[4]{0.0f, 0.0f, 0.0f, 0.0f};
    f32x4() = default;
    f32x4(float a, float b, float c, float e) : d{a, b, c, e} {}
    static f32x4 splat(float s) { return f32x4(s, s, s, s); }
    static f32x4 load(const float* ptr) { return f32x4(ptr[0], ptr[1], ptr[2], ptr[3]); }
    void store(float* ptr) const {
        ptr[0] = d[0];
        ptr[1] = d[1];
        ptr[2] = d[2];
        ptr[3] = d[3];
    }
    f32x4 operator+(const f32x4& o) const { return f32x4(d[0] + o.d[0], d[1] + o.d[1], d[2] + o.d[2], d[3] + o.d[3]); }
    f32x4 operator-(const f32x4& o) const { return f32x4(d[0] - o.d[0], d[1] - o.d[1], d[2] - o.d[2], d[3] - o.d[3]); }
    f32x4 operator*(const f32x4& o) const { return f32x4(d[0] * o.d[0], d[1] * o.d[1], d[2] * o.d[2], d[3] * o.d[3]); }
    f32x4 operator/(const f32x4& o) const { return f32x4(d[0] / o.d[0], d[1] / o.d[1], d[2] / o.d[2], d[3] / o.d[3]); }
    static f32x4 min(const f32x4& a, const f32x4& b) {
        return f32x4(std::min(a.d[0], b.d[0]), std::min(a.d[1], b.d[1]), std::min(a.d[2], b.d[2]), std::min(a.d[3], b.d[3]));
    }
    static f32x4 max(const f32x4& a, const f32x4& b) {
        return f32x4(std::max(a.d[0], b.d[0]), std::max(a.d[1], b.d[1]), std::max(a.d[2], b.d[2]), std::max(a.d[3], b.d[3]));
    }
#endif

    static f32x4 clamp(const f32x4& x, const f32x4& lo, const f32x4& hi) {
        return max(lo, min(x, hi));
    }

    // Smooth 12V Eurorack headroom saturation via Padé tanh(x/12) * 12
    static f32x4 soft_clip_12v(const f32x4& v_in) {
        const f32x4 inv12 = splat(1.0f / 12.0f);
        const f32x4 c27 = splat(27.0f);
        const f32x4 c9 = splat(9.0f);
        f32x4 x = clamp(v_in * inv12, splat(-3.0f), splat(3.0f));
        f32x4 x2 = x * x;
        f32x4 t = x * (c27 + x2) / (c27 + c9 * x2);
        return t * splat(12.0f);
    }
};

} // namespace mx
