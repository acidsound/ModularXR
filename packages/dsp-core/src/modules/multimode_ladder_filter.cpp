#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>

namespace {

struct LadderFilterState {
    double sample_rate = 48000.0;
    float cutoff_hz = 1400.0f;
    float res = 0.38f;
    float drive = 0.25f;
    float env_amt = 0.55f;
    int mode = 0; // 0: LP24, 1: LP12, 2: BP12, 3: HP24

    float s1[MX_MAX_POLY_CHANNELS]{};
    float s2[MX_MAX_POLY_CHANNELS]{};
    float s3[MX_MAX_POLY_CHANNELS]{};
    float s4[MX_MAX_POLY_CHANNELS]{};
};

const MxPortSpec kPorts[] = {
    {"in", "IN", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 12.0f, 26.0f, 0.0f},
    {"cutoff_cv", "1V/OCT", MX_PORT_INPUT, MX_SIGNAL_PITCH_1VOCT, 48.0f, 26.0f, 0.0f},
    {"env_cv", "ENV CV", MX_PORT_INPUT, MX_SIGNAL_UNIPOLAR_CV, 84.0f, 26.0f, 0.0f},
    {"res_cv", "RES CV", MX_PORT_INPUT, MX_SIGNAL_UNIPOLAR_CV, 12.0f, 64.0f, 0.0f},
    {"out", "OUT", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 84.0f, 64.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"cutoff", "CUTOFF", MX_CONTROL_DIAL, 20.0f, 18000.0f, 0.62f, 0u, 54.0f, 36.0f, 178.0f},
    {"res", "RES", MX_CONTROL_DIAL, 0.0f, 1.05f, 0.36f, 0u, 36.0f, 114.0f, 178.0f},
    {"drive", "DRIVE", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.25f, 0u, 36.0f, 36.0f, 102.0f},
    {"env_amt", "ENV AMT", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.775f, 0u, 36.0f, 104.0f, 102.0f},
    {"mode", "MODE", MX_CONTROL_LED_BUTTON, 0.0f, 3.0f, 0.0f, 4u, 22.0f, 126.0f, 138.0f}
};

void* create_fn(double sample_rate) {
    auto* st = new LadderFilterState();
    st->sample_rate = sample_rate > 1000.0 ? sample_rate : 48000.0;
    return st;
}

void destroy_fn(void* instance) {
    delete static_cast<LadderFilterState*>(instance);
}

void reset_fn(void* instance) {
    auto* st = static_cast<LadderFilterState*>(instance);
    for (uint32_t c = 0; c < MX_MAX_POLY_CHANNELS; ++c) {
        st->s1[c] = st->s2[c] = st->s3[c] = st->s4[c] = 0.0f;
    }
}

void set_param_fn(void* instance, uint32_t param_idx, float norm) {
    auto* st = static_cast<LadderFilterState*>(instance);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (param_idx) {
        case 0: st->cutoff_hz = 20.0f * std::pow(900.0f, n); break;
        case 1: st->res = n * 1.05f; break;
        case 2: st->drive = n; break;
        case 3: st->env_amt = (n - 0.5f) * 2.0f; break;
        case 4: st->mode = static_cast<int>(std::round(n * 3.0f)); break;
        default: break;
    }
}

void process_fn(
    void* instance,
    const float* const* inputs,
    float* const* outputs,
    const uint8_t* input_poly,
    uint8_t* output_poly,
    uint32_t num_frames,
    const MxProcessContext* ctx
) {
    auto* st = static_cast<LadderFilterState*>(instance);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float inv_sr = static_cast<float>(1.0 / sr);
    const float max_fc = static_cast<float>(sr) * 0.43f;
    const float pi = std::numbers::pi_v<float>;

    uint8_t poly = 1u;
    if (input_poly) {
        poly = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS,
            std::max({input_poly[0], input_poly[1], input_poly[2], input_poly[3]})));
    }
    if (output_poly) output_poly[0] = poly;

    const float drive_gain = 1.0f + st->drive * 2.4f;

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        for (uint32_t ch = 0; ch < poly; ++ch) {
            const float x_v = inputs[0][base + (input_poly && input_poly[0] > 1 ? ch : 0)];
            const float voct_cv = inputs[1][base + (input_poly && input_poly[1] > 1 ? ch : 0)];
            const float env_cv = inputs[2][base + (input_poly && input_poly[2] > 1 ? ch : 0)];
            const float res_cv = inputs[3][base + (input_poly && input_poly[3] > 1 ? ch : 0)];

            const float oct_shift = voct_cv + (env_cv * 0.5f) * st->env_amt;
            const float fc = mx::clampf(st->cutoff_hz * std::exp2(mx::clampf(oct_shift, -8.0f, 8.0f)), 18.0f, max_fc);
            const float g = std::tan(pi * fc * inv_sr);
            const float G = g / (1.0f + g);
            const float G2 = G * G;
            const float G3 = G2 * G;
            const float G4 = G2 * G2;

            const float res_norm = mx::clampf(st->res + res_cv * 0.08f, 0.0f, 1.05f);
            const float k = res_norm * 3.92f;

            // Normalize ±5V Eurorack audio into ±1.0 nonlinear ladder tank
            const float x_norm = mx::fast_tanh((x_v / MX_AUDIO_NOMINAL_V) * drive_gain);

            const float s1 = st->s1[ch];
            const float s2 = st->s2[ch];
            const float s3 = st->s3[ch];
            const float s4 = st->s4[ch];

            const float S = G3 * s1 + G2 * s2 + G * s3 + s4;
            const float u = mx::fast_tanh((x_norm - k * S) / (1.0f + k * G4));

            const float v1 = (u - s1) * G;
            const float y1 = v1 + s1;
            st->s1[ch] = mx::sanitize_float(y1 + v1);

            const float v2 = (y1 - s2) * G;
            const float y2 = v2 + s2;
            st->s2[ch] = mx::sanitize_float(y2 + v2);

            const float v3 = (y2 - s3) * G;
            const float y3 = v3 + s3;
            st->s3[ch] = mx::sanitize_float(y3 + v3);

            const float v4 = (y3 - s4) * G;
            const float y4 = v4 + s4;
            st->s4[ch] = mx::sanitize_float(y4 + v4);

            float out_norm = y4;
            switch (st->mode) {
                case 0: out_norm = y4; break;
                case 1: out_norm = y2; break;
                case 2: out_norm = 2.0f * (y1 - y2); break;
                case 3: out_norm = u - 4.0f * y1 + 6.0f * y2 - 4.0f * y3 + y4; break;
                default: out_norm = y4; break;
            }
            outputs[0][base + ch] = mx::sanitize_float(out_norm) * MX_AUDIO_NOMINAL_V;
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "MultiModeLadderFilter",
    16u,
    5u,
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
const MxModuleVTable* get_multimode_ladder_filter_vtable() { return &kVTable; }
} // namespace mx
