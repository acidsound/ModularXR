#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"
#include "mx/simd.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>

namespace {

struct WavetableVCOState {
    double sample_rate = 48000.0;
    float coarse_semi = 0.0f;
    float fine_semi = 0.0f;
    float morph = 0.65f;
    float fm_depth = 0.25f;
    bool tz_linear_fm = true;
    int sub_oct_mode = 1; // 0: OFF, 1: -1 OCT, 2: -2 OCT

    alignas(16) float phase[MX_MAX_POLY_CHANNELS]{};
    alignas(16) float sub_phase[MX_MAX_POLY_CHANNELS]{};
    mx::SchmittTrigger sync_trig[MX_MAX_POLY_CHANNELS]{};
};

const MxPortSpec kPorts[] = {
    {"voct_in", "1V/OCT", MX_PORT_INPUT, MX_SIGNAL_PITCH_1VOCT, 12.0f, 26.0f, 0.0f},
    {"fm_in", "FM", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 50.0f, 26.0f, 0.0f},
    {"morph_cv", "MORPH CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 88.0f, 26.0f, 0.0f},
    {"sync_in", "SYNC", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 12.0f, 64.0f, 0.0f},
    {"out", "OUT", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 50.0f, 64.0f, 0.0f},
    {"sub_out", "SUB", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 88.0f, 64.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"coarse", "COARSE", MX_CONTROL_DIAL, -24.0f, 24.0f, 0.5f, 0u, 52.0f, 34.0f, 178.0f},
    {"fine", "FINE", MX_CONTROL_DIAL, -1.0f, 1.0f, 0.5f, 0u, 34.0f, 114.0f, 178.0f},
    {"morph", "MORPH", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.65f, 0u, 48.0f, 34.0f, 102.0f},
    {"fm_depth", "FM AMT", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.22f, 0u, 36.0f, 114.0f, 102.0f},
    {"fm_mode", "TZ FM", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 20.0f, 148.0f, 140.0f},
    {"sub_oct", "SUB OCT", MX_CONTROL_LED_BUTTON, 0.0f, 2.0f, 0.5f, 3u, 20.0f, 148.0f, 92.0f}
};

void* create_fn(double sample_rate) {
    auto* st = new WavetableVCOState();
    st->sample_rate = sample_rate > 1000.0 ? sample_rate : 48000.0;
    return st;
}

void destroy_fn(void* instance) {
    delete static_cast<WavetableVCOState*>(instance);
}

void reset_fn(void* instance) {
    auto* st = static_cast<WavetableVCOState*>(instance);
    for (uint32_t c = 0; c < MX_MAX_POLY_CHANNELS; ++c) {
        st->phase[c] = 0.0f;
        st->sub_phase[c] = 0.0f;
        st->sync_trig[c].reset();
    }
}

void set_param_fn(void* instance, uint32_t param_idx, float norm) {
    auto* st = static_cast<WavetableVCOState*>(instance);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (param_idx) {
        case 0: st->coarse_semi = (n - 0.5f) * 48.0f; break;
        case 1: st->fine_semi = (n - 0.5f) * 2.0f; break;
        case 2: st->morph = n; break;
        case 3: st->fm_depth = n; break;
        case 4: st->tz_linear_fm = n >= 0.5f; break;
        case 5: st->sub_oct_mode = static_cast<int>(std::round(n * 2.0f)); break;
        default: break;
    }
}

inline float eval_morphed_wave(float p, float dt, float morph) {
    const float two_pi = 2.0f * std::numbers::pi_v<float>;
    const float sine = std::sin(two_pi * p);
    const float tri = 1.0f - 4.0f * std::abs(p - 0.5f);
    float saw = 2.0f * p - 1.0f;
    saw -= mx::poly_blep(p, dt);

    float pulse = (p < 0.5f) ? 1.0f : -1.0f;
    pulse += mx::poly_blep(p, dt);
    pulse -= mx::poly_blep(std::fmod(p + 0.5f, 1.0f), dt);

    const float m = mx::clampf(morph, 0.0f, 1.0f) * 3.0f;
    if (m < 1.0f) return sine + (tri - sine) * m;
    if (m < 2.0f) return tri + (saw - tri) * (m - 1.0f);
    return saw + (pulse - saw) * (m - 2.0f);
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
    auto* st = static_cast<WavetableVCOState*>(instance);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float inv_sr = static_cast<float>(1.0 / sr);

    uint8_t poly = 1u;
    if (input_poly) {
        poly = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS,
            std::max({input_poly[0], input_poly[1], input_poly[2], input_poly[3]})));
    }
    if (output_poly) {
        output_poly[0] = poly;
        output_poly[1] = poly;
    }

    const float pitch_offset_oct = (st->coarse_semi + st->fine_semi) / 12.0f;
    const uint32_t sub_div = (st->sub_oct_mode == 2) ? 4u : 2u;

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        for (uint32_t ch = 0; ch < poly; ++ch) {
            const float voct = inputs[0][base + (input_poly && input_poly[0] > 1 ? ch : 0)];
            const float fm_v = inputs[1][base + (input_poly && input_poly[1] > 1 ? ch : 0)];
            const float morph_v = inputs[2][base + (input_poly && input_poly[2] > 1 ? ch : 0)];
            const float sync_v = inputs[3][base + (input_poly && input_poly[3] > 1 ? ch : 0)];

            if (st->sync_trig[ch].process(sync_v)) {
                st->phase[ch] = 0.0f;
                st->sub_phase[ch] = 0.0f;
            }

            float freq = mx::voct_to_freq(voct + pitch_offset_oct + (st->tz_linear_fm ? 0.0f : fm_v * st->fm_depth * 0.4f));
            if (st->tz_linear_fm) {
                // True through-zero linear FM: allows negative phase increments without losing pitch lock
                freq += fm_v * st->fm_depth * freq * 0.85f;
            }

            const float dt = mx::clampf(freq * inv_sr, -0.45f, 0.45f);
            const float abs_dt = std::abs(dt);
            float p = st->phase[ch] + dt;
            p -= std::floor(p);
            st->phase[ch] = p;

            const float sub_dt = dt / static_cast<float>(sub_div);
            float sp = st->sub_phase[ch] + sub_dt;
            sp -= std::floor(sp);
            st->sub_phase[ch] = sp;

            const float m = mx::clampf(st->morph + morph_v * 0.1f, 0.0f, 1.0f);
            const float wave = eval_morphed_wave(p, abs_dt, m);

            float sub = 0.0f;
            if (st->sub_oct_mode > 0) {
                sub = (sp < 0.5f) ? 1.0f : -1.0f;
                sub += mx::poly_blep(sp, std::abs(sub_dt));
                sub -= mx::poly_blep(std::fmod(sp + 0.5f, 1.0f), std::abs(sub_dt));
            }

            outputs[0][base + ch] = wave * MX_AUDIO_NOMINAL_V;
            outputs[1][base + ch] = sub * MX_AUDIO_NOMINAL_V;
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "WavetableVCO",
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
const MxModuleVTable* get_wavetable_vco_vtable() { return &kVTable; }
} // namespace mx
