#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>
#include <vector>

namespace {

constexpr uint32_t kPannerDelayMax = 128u;

struct SpatialPanner3DState {
    double sample_rate = 48000.0;
    float pos_x = 0.0f;   // [-1..1]
    float pos_y = 0.0f;   // [-1..1]
    float pos_z = -0.5f;  // [-1..1]
    float spread = 0.75f;
    bool orbit_auto = false;

    double orbit_phase = 0.0;
    std::vector<float> buf;
    uint32_t write_idx = 0u;
    float lp_rear = 0.0f;
};

const MxPortSpec kPorts[] = {
    {"in", "IN", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 14.0f, 30.0f, 0.0f},
    {"x_cv", "X CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 50.0f, 30.0f, 0.0f},
    {"y_cv", "Y CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 14.0f, 68.0f, 0.0f},
    {"z_cv", "Z CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 50.0f, 68.0f, 0.0f},
    {"out_l", "OUT L", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 14.0f, 106.0f, 0.0f},
    {"out_r", "OUT R", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 50.0f, 106.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"pos_x", "POS X", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.5f, 0u, 48.0f, 34.0f, 184.0f},
    {"pos_y", "POS Y", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.5f, 0u, 36.0f, 108.0f, 184.0f},
    {"pos_z", "POS Z", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.25f, 0u, 36.0f, 34.0f, 128.0f},
    {"spread", "WIDTH", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.75f, 0u, 36.0f, 108.0f, 128.0f},
    {"orbit_auto", "ORBIT", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 70.0f, 154.0f}
};

void* create_fn(double sr) {
    auto* st = new SpatialPanner3DState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    st->buf.assign(kPannerDelayMax, 0.0f);
    return st;
}

void destroy_fn(void* inst) { delete static_cast<SpatialPanner3DState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<SpatialPanner3DState*>(inst);
    std::fill(st->buf.begin(), st->buf.end(), 0.0f);
    st->write_idx = 0u;
    st->lp_rear = 0.0f;
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<SpatialPanner3DState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->pos_x = (n - 0.5f) * 2.0f; break;
        case 1: st->pos_y = (n - 0.5f) * 2.0f; break;
        case 2: st->pos_z = (n - 0.5f) * 2.0f; break;
        case 3: st->spread = n; break;
        case 4: st->orbit_auto = n >= 0.5f; break;
        default: break;
    }
}

void process_fn(
    void* inst,
    const float* const* inputs,
    float* const* outputs,
    const uint8_t*,
    uint8_t* output_poly,
    uint32_t num_frames,
    const MxProcessContext* ctx
) {
    auto* st = static_cast<SpatialPanner3DState*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float max_itd_samps = static_cast<float>(0.00068 * sr); // ~0.68ms head width ITD
    if (output_poly) {
        output_poly[0] = 1u;
        output_poly[1] = 1u;
    }

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        st->orbit_phase = std::fmod(st->orbit_phase + 0.35 / sr, 1.0);
        const float auto_x = st->orbit_auto ? std::sin(2.0f * std::numbers::pi_v<float> * static_cast<float>(st->orbit_phase)) : 0.0f;

        const float x = mx::clampf(st->pos_x + inputs[1][base] * 0.2f + auto_x * 0.7f, -1.0f, 1.0f) * st->spread;
        const float y = mx::clampf(st->pos_y + inputs[2][base] * 0.2f, -1.0f, 1.0f);
        const float z = mx::clampf(st->pos_z + inputs[3][base] * 0.2f, -1.0f, 1.0f);

        const float dist = std::sqrt(x * x + y * y + z * z);
        const float atten = 1.0f / (1.0f + 0.32f * dist);

        // Pinna/rear damping when sound moves behind head (z > 0)
        const float dry = inputs[0][base];
        st->lp_rear = st->lp_rear * 0.65f + dry * 0.35f;
        const float rear_mix = mx::clampf(z * 0.5f + 0.25f, 0.0f, 0.65f);
        const float src = dry * (1.0f - rear_mix) + st->lp_rear * rear_mix;

        st->buf[st->write_idx] = src;

        // ILD + ITD micro-delay
        const float pan = 0.5f * (x + 1.0f);
        const float gain_l = std::cos(pan * std::numbers::pi_v<float> * 0.5f) * atten;
        const float gain_r = std::sin(pan * std::numbers::pi_v<float> * 0.5f) * atten;

        const uint32_t dly_l = static_cast<uint32_t>(std::max(0.0f, x) * max_itd_samps);
        const uint32_t dly_r = static_cast<uint32_t>(std::max(0.0f, -x) * max_itd_samps);

        const float tap_l = st->buf[(st->write_idx + kPannerDelayMax - dly_l) % kPannerDelayMax];
        const float tap_r = st->buf[(st->write_idx + kPannerDelayMax - dly_r) % kPannerDelayMax];

        outputs[0][base] = tap_l * gain_l;
        outputs[1][base] = tap_r * gain_r;
        st->write_idx = (st->write_idx + 1u) % kPannerDelayMax;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "SpatialPanner3D",
    10u,
    6u,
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
const MxModuleVTable* get_spatial_panner_3d_vtable() { return &kVTable; }
} // namespace mx
