#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>

namespace {

struct VCLFOState {
    double sample_rate = 48000.0;
    float rate_hz = 1.4f;
    float shape = 0.25f;
    float phase_offset = 0.0f;
    bool bipolar = true;
    bool clock_sync = false;

    float phase[MX_MAX_POLY_CHANNELS]{};
    mx::SchmittTrigger sync_trig[MX_MAX_POLY_CHANNELS]{};
};

const MxPortSpec kPorts[] = {
    {"rate_cv", "RATE CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 14.0f, 30.0f, 0.0f},
    {"sync_in", "SYNC", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 52.0f, 30.0f, 0.0f},
    {"lfo_out", "OUT", MX_PORT_OUTPUT, MX_SIGNAL_BIPOLAR_CV, 14.0f, 70.0f, 0.0f},
    {"inv_out", "INV", MX_PORT_OUTPUT, MX_SIGNAL_BIPOLAR_CV, 52.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"rate", "RATE", MX_CONTROL_DIAL, 0.05f, 40.0f, 0.42f, 0u, 50.0f, 32.0f, 182.0f},
    {"shape", "SHAPE", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.25f, 0u, 36.0f, 108.0f, 182.0f},
    {"phase", "PHASE", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.0f, 0u, 36.0f, 32.0f, 118.0f},
    {"bipolar", "BIPOLAR", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 22.0f, 108.0f, 128.0f},
    {"sync_mode", "SYNC", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 108.0f, 98.0f}
};

inline float eval_lfo_wave(float p, float shape) {
    const float two_pi = 2.0f * std::numbers::pi_v<float>;
    const float s = std::sin(two_pi * p);
    const float tri = 1.0f - 4.0f * std::abs(p - 0.5f);
    const float saw = 2.0f * p - 1.0f;
    const float sq = (p < 0.5f) ? 1.0f : -1.0f;

    const float m = mx::clampf(shape, 0.0f, 1.0f) * 3.0f;
    if (m < 1.0f) return s + (tri - s) * m;
    if (m < 2.0f) return tri + (saw - tri) * (m - 1.0f);
    return saw + (sq - saw) * (m - 2.0f);
}

void* create_fn(double sr) {
    auto* st = new VCLFOState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    return st;
}

void destroy_fn(void* inst) { delete static_cast<VCLFOState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<VCLFOState*>(inst);
    for (uint32_t c = 0; c < MX_MAX_POLY_CHANNELS; ++c) {
        st->phase[c] = 0.0f;
        st->sync_trig[c].reset();
    }
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<VCLFOState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->rate_hz = 0.05f * std::pow(800.0f, n); break;
        case 1: st->shape = n; break;
        case 2: st->phase_offset = n; break;
        case 3: st->bipolar = n >= 0.5f; break;
        case 4: st->clock_sync = n >= 0.5f; break;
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
    auto* st = static_cast<VCLFOState*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float inv_sr = static_cast<float>(1.0 / sr);
    const uint8_t poly = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS,
        input_poly ? std::max(input_poly[0], input_poly[1]) : 1u));
    if (output_poly) {
        output_poly[0] = poly;
        output_poly[1] = poly;
    }

    const float base_hz = st->clock_sync && ctx ? (ctx->bpm / 60.0f) * (0.25f + st->rate_hz * 0.25f) : st->rate_hz;

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        for (uint32_t ch = 0; ch < poly; ++ch) {
            const float rate_cv = inputs[0][base + (input_poly && input_poly[0] > 1 ? ch : 0)];
            const float sync_v = inputs[1][base + (input_poly && input_poly[1] > 1 ? ch : 0)];
            if (st->sync_trig[ch].process(sync_v)) st->phase[ch] = 0.0f;

            const float hz = mx::clampf(base_hz * std::exp2(mx::clampf(rate_cv * 0.5f, -5.0f, 5.0f)), 0.02f, 200.0f);
            float p = st->phase[ch] + hz * inv_sr;
            p -= std::floor(p);
            st->phase[ch] = p;

            const float ph = p + st->phase_offset - std::floor(p + st->phase_offset);
            const float raw = eval_lfo_wave(ph, st->shape);
            const float out_v = st->bipolar ? (raw * 5.0f) : ((raw * 0.5f + 0.5f) * 10.0f);
            const float inv_v = st->bipolar ? (-raw * 5.0f) : ((-raw * 0.5f + 0.5f) * 10.0f);
            outputs[0][base + ch] = out_v;
            outputs[1][base + ch] = inv_v;
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "WavetableVCLFO",
    12u,
    4u,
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
const MxModuleVTable* get_wavetable_vclfo_vtable() { return &kVTable; }
} // namespace mx
