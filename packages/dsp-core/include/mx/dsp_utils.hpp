#pragma once

#include "MxPluginAPI.h"
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace mx {

inline float clampf(float x, float lo, float hi) {
    return std::max(lo, std::min(hi, x));
}

inline float voct_to_freq(float volts) {
    const float v = clampf(volts, -10.0f, 10.0f);
    return MX_C4_HZ * std::exp2(v);
}

inline float sanitize_float(float x) {
    return std::isfinite(x) ? x : 0.0f;
}

inline float poly_blep(float t, float dt) {
    if (dt <= 0.0f) return 0.0f;
    if (t < dt) {
        float x = t / dt;
        return x + x - x * x - 1.0f;
    }
    if (t > 1.0f - dt) {
        float x = (t - 1.0f) / dt;
        return x * x + x + x + 1.0f;
    }
    return 0.0f;
}

inline float fast_tanh(float x) {
    float c = clampf(x, -3.5f, 3.5f);
    float x2 = c * c;
    return c * (27.0f + x2) / (27.0f + 9.0f * x2);
}

struct SchmittTrigger {
    bool high = false;

    bool process(float voltage) {
        if (!high) {
            if (voltage >= MX_GATE_HIGH_V) {
                high = true;
                return true;
            }
        } else {
            if (voltage <= MX_GATE_LOW_V) {
                high = false;
            }
        }
        return false;
    }

    void reset() { high = false; }
};

struct PulseGenerator {
    float remaining_sec = 0.0f;

    void trigger(float duration_sec = MX_TRIGGER_PULSE_SEC) {
        remaining_sec = duration_sec;
    }

    bool process(float dt_sec) {
        if (remaining_sec > 0.0f) {
            remaining_sec -= dt_sec;
            if (remaining_sec < 0.0f) remaining_sec = 0.0f;
            return true;
        }
        return false;
    }

    void reset() { remaining_sec = 0.0f; }
};

struct OnePoleSmoother {
    float value = 0.0f;
    float target = 0.0f;
    float coeff = 0.01f;

    void set_time_ms(float ms, double sample_rate) {
        float samples = std::max(1.0f, static_cast<float>(sample_rate) * (ms * 0.001f));
        coeff = 1.0f - std::exp(-1.0f / samples);
    }

    void snap(float v) {
        value = v;
        target = v;
    }

    float next() {
        value += (target - value) * coeff;
        return value;
    }
};

struct XorShift32 {
    uint32_t state = 0x12345678u;

    void seed(uint32_t s) { state = s ? s : 0x12345678u; }

    uint32_t next_u32() {
        uint32_t x = state;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        state = x;
        return x;
    }

    float next_bipolar() {
        return (static_cast<float>(next_u32() & 0x00FFFFFFu) / 8388608.0f) - 1.0f;
    }
};

} // namespace mx
