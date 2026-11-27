#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>

namespace {

struct NoiseSHState {
    double sample_rate = 48000.0;
    float slew_rise = 0.05f;
    float slew_fall = 0.05f;
    float level = 0.8f;
    int color = 0; // 0: WHITE, 1: PINK, 2: BROWN

    mx::XorShift32 rng{};
    float pink_b0 = 0.0f, pink_b1 = 0.0f, pink_b2 = 0.0f;
    float brown_acc = 0.0f;
    float held_v = 0.0f;
    float slewed_v = 0.0f;
    mx::SchmittTrigger trig;
};

const MxPortSpec kPorts[] = {
    {"sig_in", "IN", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 12.0f, 28.0f, 0.0f},
    {"trig_in", "TRIG", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 48.0f, 28.0f, 0.0f},
    {"slew_in", "SLEW IN", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 84.0f, 28.0f, 0.0f},
    {"noise_out", "NOISE", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 12.0f, 68.0f, 0.0f},
    {"sh_out", "S&H", MX_PORT_OUTPUT, MX_SIGNAL_BIPOLAR_CV, 48.0f, 68.0f, 0.0f},
    {"slew_out", "SLEW", MX_PORT_OUTPUT, MX_SIGNAL_BIPOLAR_CV, 84.0f, 68.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"slew_rise", "RISE", MX_CONTROL_DIAL, 0.001f, 2.0f, 0.25f, 0u, 36.0f, 28.0f, 180.0f},
    {"slew_fall", "FALL", MX_CONTROL_DIAL, 0.001f, 2.0f, 0.25f, 0u, 36.0f, 94.0f, 180.0f},
    {"level", "LEVEL", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.8f, 0u, 36.0f, 28.0f, 114.0f},
    {"noise_color", "COLOR", MX_CONTROL_LED_BUTTON, 0.0f, 2.0f, 0.0f, 3u, 22.0f, 94.0f, 122.0f}
};

void* create_fn(double sr) {
    auto* st = new NoiseSHState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    return st;
}

void destroy_fn(void* inst) { delete static_cast<NoiseSHState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<NoiseSHState*>(inst);
    st->pink_b0 = st->pink_b1 = st->pink_b2 = st->brown_acc = 0.0f;
    st->held_v = st->slewed_v = 0.0f;
    st->trig.reset();
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<NoiseSHState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->slew_rise = 0.001f * std::pow(2000.0f, n); break;
        case 1: st->slew_fall = 0.001f * std::pow(2000.0f, n); break;
        case 2: st->level = n; break;
        case 3: st->color = static_cast<int>(std::round(n * 2.0f)); break;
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
    auto* st = static_cast<NoiseSHState*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    if (ctx && ctx->sample_offset == 0) st->rng.seed(ctx->prng_seed);

    const float dt = static_cast<float>(1.0 / sr);
    const float rise_c = 1.0f - std::exp(-3.0f * dt / std::max(0.001f, st->slew_rise));
    const float fall_c = 1.0f - std::exp(-3.0f * dt / std::max(0.001f, st->slew_fall));
    const bool has_sig_in = input_poly && input_poly[0] > 0;
    const bool has_slew_in = input_poly && input_poly[2] > 0;

    if (output_poly) {
        output_poly[0] = 1u;
        output_poly[1] = 1u;
        output_poly[2] = 1u;
    }

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        const float w = st->rng.next_bipolar();
        st->pink_b0 = 0.99765f * st->pink_b0 + w * 0.099046f;
        st->pink_b1 = 0.96300f * st->pink_b1 + w * 0.296516f;
        st->pink_b2 = 0.57000f * st->pink_b2 + w * 1.052691f;
        const float pink = (st->pink_b0 + st->pink_b1 + st->pink_b2 + w * 0.1848f) * 0.22f;
        st->brown_acc = mx::clampf(st->brown_acc * 0.992f + w * 0.12f, -1.0f, 1.0f);

        float n_sample = w;
        if (st->color == 1) n_sample = pink;
        else if (st->color == 2) n_sample = st->brown_acc;
        const float noise_v = n_sample * 5.0f * st->level;

        if (st->trig.process(inputs[1][base])) {
            st->held_v = has_sig_in ? inputs[0][base] : noise_v;
        }

        const float slew_target = has_slew_in ? inputs[2][base] : st->held_v;
        const float c = (slew_target >= st->slewed_v) ? rise_c : fall_c;
        st->slewed_v += (slew_target - st->slewed_v) * c;

        outputs[0][base] = noise_v;
        outputs[1][base] = st->held_v;
        outputs[2][base] = st->slewed_v;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "NoiseSampleHold",
    10u,
    6u,
    kPorts,
    4u,
    kParams,
    create_fn,
    destroy_fn,
    reset_fn,
    set_param_fn,
    process_fn
};

} // namespace

namespace mx {
const MxModuleVTable* get_noise_sample_hold_vtable() { return &kVTable; }
} // namespace mx
