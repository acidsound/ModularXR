#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"
#include "mx/simd.hpp"

#include <algorithm>
#include <cmath>

namespace {

struct MatrixMixerState {
    float row_norm[4]{0.78f, 0.65f, 0.60f, 0.60f};
    float row_mix[4]{0.78f, 0.65f, 0.60f, 0.60f};
    float cross_tilt = 0.0f;
    bool bipolar = false;
    bool muted[4]{false, false, false, false};
};

const MxPortSpec kPorts[] = {
    {"in_1", "IN 1", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 14.0f, 28.0f, 0.0f},
    {"in_2", "IN 2", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 50.0f, 28.0f, 0.0f},
    {"in_3", "IN 3", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 86.0f, 28.0f, 0.0f},
    {"in_4", "IN 4", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 122.0f, 28.0f, 0.0f},
    {"out_a", "OUT A", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 14.0f, 68.0f, 0.0f},
    {"out_b", "OUT B", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 50.0f, 68.0f, 0.0f},
    {"out_c", "OUT C", MX_PORT_OUTPUT, MX_SIGNAL_BIPOLAR_CV, 86.0f, 68.0f, 0.0f},
    {"out_d", "OUT D", MX_PORT_OUTPUT, MX_SIGNAL_BIPOLAR_CV, 122.0f, 68.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"row1_mix", "ROW A", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.78f, 0u, 36.0f, 28.0f, 184.0f},
    {"row2_mix", "ROW B", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.65f, 0u, 36.0f, 96.0f, 184.0f},
    {"row3_mix", "ROW C", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.60f, 0u, 36.0f, 28.0f, 118.0f},
    {"row4_mix", "ROW D", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.60f, 0u, 36.0f, 96.0f, 118.0f},
    {"cross_tilt", "CROSS", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.5f, 0u, 48.0f, 158.0f, 156.0f},
    {"bipolar_mode", "BIPOLAR", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 158.0f, 102.0f},
    {"mute_1", "M1", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 18.0f, 144.0f, 76.0f},
    {"mute_2", "M2", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 18.0f, 172.0f, 76.0f},
    {"mute_3", "M3", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 18.0f, 144.0f, 48.0f},
    {"mute_4", "M4", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 18.0f, 172.0f, 48.0f}
};

void* create_fn(double) { return new MatrixMixerState(); }
void destroy_fn(void* inst) { delete static_cast<MatrixMixerState*>(inst); }
void reset_fn(void*) {}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<MatrixMixerState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    if (idx < 4u) {
        st->row_norm[idx] = n;
        st->row_mix[idx] = st->bipolar ? (n - 0.5f) * 2.0f : n;
    } else if (idx == 4u) {
        st->cross_tilt = (n - 0.5f) * 2.0f;
    } else if (idx == 5u) {
        st->bipolar = n >= 0.5f;
        for (uint32_t r = 0; r < 4u; ++r) {
            st->row_mix[r] = st->bipolar ? (st->row_norm[r] - 0.5f) * 2.0f : st->row_norm[r];
        }
    } else if (idx >= 6u && idx < 10u) {
        st->muted[idx - 6u] = n >= 0.5f;
    }
}

void process_fn(
    void* inst,
    const float* const* inputs,
    float* const* outputs,
    const uint8_t* input_poly,
    uint8_t* output_poly,
    uint32_t num_frames,
    const MxProcessContext*
) {
    auto* st = static_cast<MatrixMixerState*>(inst);
    uint8_t poly = 1u;
    if (input_poly) {
        poly = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS,
            std::max({input_poly[0], input_poly[1], input_poly[2], input_poly[3]})));
    }
    for (int o = 0; o < 4; ++o) {
        if (output_poly) output_poly[o] = poly;
    }

    // Channel fader & mute apply pre-matrix so -inf (0.0) or M1..M4 silences that channel on ALL outputs
    const auto g0 = mx::f32x4::splat(st->muted[0] ? 0.0f : st->row_mix[0]);
    const auto g1 = mx::f32x4::splat(st->muted[1] ? 0.0f : st->row_mix[1]);
    const auto g2 = mx::f32x4::splat(st->muted[2] ? 0.0f : st->row_mix[2]);
    const auto g3 = mx::f32x4::splat(st->muted[3] ? 0.0f : st->row_mix[3]);
    const auto gc = mx::f32x4::splat(st->cross_tilt * 0.85f);
    const auto one = mx::f32x4::splat(1.0f);

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        for (uint32_t lane = 0; lane < MX_MAX_POLY_CHANNELS; lane += MX_SIMD_LANES) {
            const auto s0 = mx::f32x4::load(inputs[0] + base + lane) * g0;
            const auto s1 = mx::f32x4::load(inputs[1] + base + lane) * g1;
            const auto s2 = mx::f32x4::load(inputs[2] + base + lane) * g2;
            const auto s3 = mx::f32x4::load(inputs[3] + base + lane) * g3;

            mx::f32x4::soft_clip_12v(s0 * one + (s1 + s2 + s3) * gc).store(outputs[0] + base + lane);
            mx::f32x4::soft_clip_12v(s1 * one + (s0 + s2 + s3) * gc).store(outputs[1] + base + lane);
            mx::f32x4::soft_clip_12v(s2 * one + (s0 + s1 + s3) * gc).store(outputs[2] + base + lane);
            mx::f32x4::soft_clip_12v(s3 * one + (s0 + s1 + s2) * gc).store(outputs[3] + base + lane);
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "MatrixMixer",
    38u,
    8u,
    kPorts,
    10u,
    kParams,
    create_fn,
    destroy_fn,
    reset_fn,
    set_param_fn,
    process_fn
};

} // namespace

namespace mx {
const MxModuleVTable* get_matrix_mixer_vtable() { return &kVTable; }
} // namespace mx
