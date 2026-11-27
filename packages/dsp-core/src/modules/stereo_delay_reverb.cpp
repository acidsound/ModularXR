#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>
#include <vector>

namespace {

constexpr uint32_t kMaxDelaySamples = 96000u;

struct StereoDelayReverbState {
    double sample_rate = 48000.0;
    float delay_sec = 0.28f;
    float feedback = 0.42f;
    float reverb_size = 0.55f;
    float mix = 0.34f;
    bool ping_pong = true;
    bool freeze = false;

    std::vector<float> dly_l;
    std::vector<float> dly_r;
    uint32_t dly_idx = 0u;

    // 4-channel FDN diffuser tank
    std::vector<float> tank[4];
    uint32_t tank_len[4]{1483u, 1993u, 2677u, 3323u};
    uint32_t tank_idx[4]{};
    float lp_state[4]{};
};

const MxPortSpec kPorts[] = {
    {"in_l", "IN L", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 14.0f, 30.0f, 0.0f},
    {"in_r", "IN R", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 52.0f, 30.0f, 0.0f},
    {"time_cv", "TIME CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 90.0f, 30.0f, 0.0f},
    {"mix_cv", "MIX CV", MX_PORT_INPUT, MX_SIGNAL_UNIPOLAR_CV, 128.0f, 30.0f, 0.0f},
    {"out_l", "OUT L", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 52.0f, 70.0f, 0.0f},
    {"out_r", "OUT R", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 90.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"delay_time", "TIME", MX_CONTROL_DIAL, 0.02f, 1.2f, 0.38f, 0u, 50.0f, 34.0f, 182.0f},
    {"feedback", "FDBK", MX_CONTROL_DIAL, 0.0f, 0.94f, 0.45f, 0u, 36.0f, 114.0f, 182.0f},
    {"reverb_size", "SPACE", MX_CONTROL_DIAL, 0.0f, 0.95f, 0.58f, 0u, 36.0f, 34.0f, 118.0f},
    {"mix", "MIX", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.34f, 0u, 36.0f, 114.0f, 118.0f},
    {"ping_pong", "PINGPONG", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 22.0f, 152.0f, 148.0f},
    {"freeze", "FREEZE", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 152.0f, 100.0f}
};

void* create_fn(double sr) {
    auto* st = new StereoDelayReverbState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    st->dly_l.assign(kMaxDelaySamples, 0.0f);
    st->dly_r.assign(kMaxDelaySamples, 0.0f);
    for (int t = 0; t < 4; ++t) {
        st->tank[t].assign(st->tank_len[t], 0.0f);
    }
    return st;
}

void destroy_fn(void* inst) { delete static_cast<StereoDelayReverbState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<StereoDelayReverbState*>(inst);
    std::fill(st->dly_l.begin(), st->dly_l.end(), 0.0f);
    std::fill(st->dly_r.begin(), st->dly_r.end(), 0.0f);
    for (int t = 0; t < 4; ++t) {
        std::fill(st->tank[t].begin(), st->tank[t].end(), 0.0f);
        st->tank_idx[t] = 0u;
        st->lp_state[t] = 0.0f;
    }
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<StereoDelayReverbState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->delay_sec = 0.02f + n * 1.15f; break;
        case 1: st->feedback = n * 0.92f; break;
        case 2: st->reverb_size = 0.25f + n * 0.72f; break;
        case 3: st->mix = n; break;
        case 4: st->ping_pong = n >= 0.5f; break;
        case 5: st->freeze = n >= 0.5f; break;
        default: break;
    }
}

void process_fn(
    void* inst,
    const float* const* inputs,
    float* const* outputs,
    const uint8_t* input_poly,
    uint8_t* output_poly,
    uint32_t num_frames,
    const MxProcessContext* ctx
) {
    auto* st = static_cast<StereoDelayReverbState*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const bool has_r = input_poly && input_poly[1] > 0;
    const bool has_mix_cv = input_poly && input_poly[3] > 0;
    if (output_poly) {
        output_poly[0] = 1u;
        output_poly[1] = 1u;
    }

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        const float dry_l = inputs[0][base] / MX_AUDIO_NOMINAL_V;
        const float dry_r = has_r ? (inputs[1][base] / MX_AUDIO_NOMINAL_V) : dry_l;

        const float dly_sec = mx::clampf(st->delay_sec + inputs[2][base] * 0.05f, 0.01f, 1.8f);
        const uint32_t dly_samps = std::min<uint32_t>(kMaxDelaySamples - 2u, std::max<uint32_t>(1u, static_cast<uint32_t>(dly_sec * sr)));
        const uint32_t read_idx = (st->dly_idx + kMaxDelaySamples - dly_samps) % kMaxDelaySamples;

        const float tap_l = st->dly_l[read_idx];
        const float tap_r = st->dly_r[read_idx];

        const float fb = st->freeze ? 0.995f : st->feedback;
        if (!st->freeze) {
            if (st->ping_pong) {
                st->dly_l[st->dly_idx] = mx::fast_tanh(dry_l * 0.8f + dry_r * 0.35f + tap_r * fb);
                st->dly_r[st->dly_idx] = mx::fast_tanh(tap_l * fb);
            } else {
                st->dly_l[st->dly_idx] = mx::fast_tanh(dry_l + tap_l * fb);
                st->dly_r[st->dly_idx] = mx::fast_tanh(dry_r + tap_r * fb);
            }
        }
        st->dly_idx = (st->dly_idx + 1u) % kMaxDelaySamples;

        // 4x4 Hadamard FDN Reverb fed from dry + delay taps
        float t_out[4];
        for (int t = 0; t < 4; ++t) {
            const float raw = st->tank[t][st->tank_idx[t]];
            st->lp_state[t] = st->lp_state[t] * 0.35f + raw * 0.65f;
            t_out[t] = st->lp_state[t];
        }
        const float s0 = t_out[0] + t_out[1];
        const float s1 = t_out[0] - t_out[1];
        const float s2 = t_out[2] + t_out[3];
        const float s3 = t_out[2] - t_out[3];
        const float had[4] = {0.5f * (s0 + s2), 0.5f * (s1 + s3), 0.5f * (s0 - s2), 0.5f * (s1 - s3)};
        const float rv_gain = st->freeze ? 0.998f : st->reverb_size;
        const float inj_l = (dry_l * 0.35f + tap_l * 0.55f);
        const float inj_r = (dry_r * 0.35f + tap_r * 0.55f);

        for (int t = 0; t < 4; ++t) {
            if (!st->freeze) {
                const float inj = (t & 1) ? inj_r : inj_l;
                st->tank[t][st->tank_idx[t]] = mx::fast_tanh(inj * 0.35f + had[t] * rv_gain);
            }
            st->tank_idx[t] = (st->tank_idx[t] + 1u) % st->tank_len[t];
        }

        const float wet_l = tap_l * 0.65f + (t_out[0] + t_out[2]) * 0.55f;
        const float wet_r = tap_r * 0.65f + (t_out[1] + t_out[3]) * 0.55f;
        const float m = mx::clampf(st->mix + (has_mix_cv ? inputs[3][base] * 0.1f : 0.0f), 0.0f, 1.0f);

        outputs[0][base] = mx::fast_tanh(dry_l * (1.0f - m * 0.45f) + wet_l * m) * MX_AUDIO_NOMINAL_V;
        outputs[1][base] = mx::fast_tanh(dry_r * (1.0f - m * 0.45f) + wet_r * m) * MX_AUDIO_NOMINAL_V;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "StereoDelayReverb",
    20u,
    6u,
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
const MxModuleVTable* get_stereo_delay_reverb_vtable() { return &kVTable; }
} // namespace mx
