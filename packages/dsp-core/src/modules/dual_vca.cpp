#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"
#include "mx/simd.hpp"

#include <algorithm>
#include <cmath>

namespace {

struct DualVCAState {
    float gain_a = 0.78f;
    float gain_b = 0.55f;
    float curve = 0.65f;
    bool ring_mod = false;
    bool mute = false;
};

const MxPortSpec kPorts[] = {
    {"in_a", "IN A", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 12.0f, 26.0f, 0.0f},
    {"cv_a", "CV A", MX_PORT_INPUT, MX_SIGNAL_UNIPOLAR_CV, 48.0f, 26.0f, 10.0f},
    {"in_b", "IN B", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 12.0f, 64.0f, 0.0f},
    {"cv_b", "CV B", MX_PORT_INPUT, MX_SIGNAL_UNIPOLAR_CV, 48.0f, 64.0f, 10.0f},
    {"out_a", "OUT A", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 84.0f, 26.0f, 0.0f},
    {"out_b", "OUT B", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 84.0f, 64.0f, 0.0f},
    {"mix_out", "MIX OUT", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 84.0f, 102.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"gain_a", "GAIN A", MX_CONTROL_FADER, 0.0f, 1.0f, 0.78f, 0u, 32.0f, 26.0f, 165.0f},
    {"gain_b", "GAIN B", MX_CONTROL_FADER, 0.0f, 1.0f, 0.55f, 0u, 32.0f, 76.0f, 165.0f},
    {"curve", "CURVE", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.65f, 0u, 36.0f, 52.0f, 118.0f},
    {"ring_mode", "RING", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 22.0f, 118.0f},
    {"mute", "MUTE", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 82.0f, 118.0f}
};

void* create_fn(double) {
    return new DualVCAState();
}

void destroy_fn(void* instance) {
    delete static_cast<DualVCAState*>(instance);
}

void reset_fn(void*) {}

void set_param_fn(void* instance, uint32_t param_idx, float norm) {
    auto* st = static_cast<DualVCAState*>(instance);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (param_idx) {
        case 0: st->gain_a = n; break;
        case 1: st->gain_b = n; break;
        case 2: st->curve = n; break;
        case 3: st->ring_mod = n >= 0.5f; break;
        case 4: st->mute = n >= 0.5f; break;
        default: break;
    }
}

inline float shape_gain(float cv_volts, float fader, float curve, bool ring_mod) {
    if (ring_mod) {
        return (cv_volts / 5.0f) * fader;
    }
    const float lin = mx::clampf(cv_volts * 0.1f, 0.0f, 1.2f) * fader;
    const float exp_v = lin * lin;
    return lin + (exp_v - lin) * curve;
}

void process_fn(
    void* instance,
    const float* const* inputs,
    float* const* outputs,
    const uint8_t* input_poly,
    uint8_t* output_poly,
    uint32_t num_frames,
    const MxProcessContext*
) {
    auto* st = static_cast<DualVCAState*>(instance);
    const bool cv_a_connected = input_poly && input_poly[1] > 0;
    const bool cv_b_connected = input_poly && input_poly[3] > 0;

    uint8_t poly_a = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS,
        input_poly ? std::max(input_poly[0], input_poly[1]) : 1u));
    uint8_t poly_b = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS,
        input_poly ? std::max(input_poly[2], input_poly[3]) : 1u));
    uint8_t poly_mix = std::max(poly_a, poly_b);

    if (output_poly) {
        output_poly[0] = poly_a;
        output_poly[1] = poly_b;
        output_poly[2] = poly_mix;
    }

    const float mute_scale = st->mute ? 0.0f : 1.0f;

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        alignas(16) float buf_a[MX_MAX_POLY_CHANNELS]{};
        alignas(16) float buf_b[MX_MAX_POLY_CHANNELS]{};

        for (uint32_t ch = 0; ch < poly_mix; ++ch) {
            if (ch < poly_a) {
                const float in_a = inputs[0][base + (input_poly && input_poly[0] > 1 ? ch : 0)];
                const float cv_a = cv_a_connected ? inputs[1][base + (input_poly[1] > 1 ? ch : 0)] : 10.0f;
                buf_a[ch] = in_a * shape_gain(cv_a, st->gain_a, st->curve, st->ring_mod) * mute_scale;
            }
            if (ch < poly_b) {
                const float in_b = inputs[2][base + (input_poly && input_poly[2] > 1 ? ch : 0)];
                const float cv_b = cv_b_connected ? inputs[3][base + (input_poly[3] > 1 ? ch : 0)] : 10.0f;
                buf_b[ch] = in_b * shape_gain(cv_b, st->gain_b, st->curve, st->ring_mod) * mute_scale;
            }
        }

        // Vectorized 4-lane SIMD mix + 12V Eurorack headroom saturation
        for (uint32_t lane = 0; lane < MX_MAX_POLY_CHANNELS; lane += MX_SIMD_LANES) {
            const mx::f32x4 va = mx::f32x4::soft_clip_12v(mx::f32x4::load(buf_a + lane));
            const mx::f32x4 vb = mx::f32x4::soft_clip_12v(mx::f32x4::load(buf_b + lane));
            const mx::f32x4 vmix = mx::f32x4::soft_clip_12v(va + vb);
            va.store(outputs[0] + base + lane);
            vb.store(outputs[1] + base + lane);
            vmix.store(outputs[2] + base + lane);
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "DualVCA",
    10u,
    7u,
    kPorts,
    5u,
    kParams,
    create_fn,
    destroy_fn,
    reset_fn,
    set_param_fn,
    process_fn
};

} // namespace

namespace mx {
const MxModuleVTable* get_dual_vca_vtable() { return &kVTable; }
} // namespace mx
