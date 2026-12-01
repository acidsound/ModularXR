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
    {"bipolar_mode", "BIPOLAR", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 158.0f, 102.0f}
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

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        for (int o = 0; o < 4; ++o) {
            const float g_diag = st->row_mix[o];
            const float g_cross = st->cross_tilt * 0.5f;
            for (uint32_t lane = 0; lane < MX_MAX_POLY_CHANNELS; lane += MX_SIMD_LANES) {
                const auto v0 = mx::f32x4::load(inputs[0] + base + lane);
                const auto v1 = mx::f32x4::load(inputs[1] + base + lane);
                const auto v2 = mx::f32x4::load(inputs[2] + base + lane);
                const auto v3 = mx::f32x4::load(inputs[3] + base + lane);
                const auto w0 = mx::f32x4::splat(o == 0 ? g_diag : g_cross);
                const auto w1 = mx::f32x4::splat(o == 1 ? g_diag : g_cross);
                const auto w2 = mx::f32x4::splat(o == 2 ? g_diag : g_cross);
                const auto w3 = mx::f32x4::splat(o == 3 ? g_diag : g_cross);
                const auto sum = mx::f32x4::soft_clip_12v(v0 * w0 + v1 * w1 + v2 * w2 + v3 * w3);
                sum.store(outputs[o] + base + lane);
            }
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "MatrixMixer",
    20u,
    8u,
    kPorts,
    6u,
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
