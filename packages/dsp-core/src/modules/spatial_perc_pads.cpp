#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <cmath>
#include <numbers>

namespace {

struct SpatialPercPadsState {
    double sample_rate = 48000.0;
    float tune = 0.45f;
    float decay = 0.55f;
    float tone = 0.6f;
    float strike_vel = 0.0f;
    int pad_select = 0;

    float phase[2]{};
    float env = 0.0f;
    float vel_hold = 0.0f;
    mx::SchmittTrigger ext_trig;
    mx::PulseGenerator out_trig;
};

const MxPortSpec kPorts[] = {
    {"trig_in", "TRIG", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 14.0f, 30.0f, 0.0f},
    {"timbre_cv", "TIMBRE", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 52.0f, 30.0f, 0.0f},
    {"out", "OUT", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 14.0f, 70.0f, 0.0f},
    {"trig_out", "TRIG OUT", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 52.0f, 70.0f, 0.0f},
    {"vel_out", "VEL CV", MX_PORT_OUTPUT, MX_SIGNAL_UNIPOLAR_CV, 90.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"tune", "TUNE", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.45f, 0u, 48.0f, 34.0f, 182.0f},
    {"decay", "DECAY", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.55f, 0u, 36.0f, 114.0f, 182.0f},
    {"tone", "TONE", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.60f, 0u, 36.0f, 34.0f, 118.0f},
    {"strike_vel", "STRIKE", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 114.0f, 128.0f},
    {"pad_select", "PAD", MX_CONTROL_LED_BUTTON, 0.0f, 3.0f, 0.0f, 4u, 22.0f, 114.0f, 96.0f}
};

void* create_fn(double sr) {
    auto* st = new SpatialPercPadsState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    return st;
}

void destroy_fn(void* inst) { delete static_cast<SpatialPercPadsState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<SpatialPercPadsState*>(inst);
    st->phase[0] = st->phase[1] = st->env = 0.0f;
    st->ext_trig.reset();
    st->out_trig.reset();
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<SpatialPercPadsState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->tune = n; break;
        case 1: st->decay = n; break;
        case 2: st->tone = n; break;
        case 3:
            if (n > 0.1f && st->strike_vel <= 0.1f) {
                st->env = 1.0f;
                st->vel_hold = n;
                st->out_trig.trigger();
            }
            st->strike_vel = n;
            break;
        case 4: st->pad_select = std::min(3, static_cast<int>(n * 3.0f + 0.5f)); break;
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
    auto* st = static_cast<SpatialPercPadsState*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float dt = static_cast<float>(1.0 / sr);
    const float two_pi = 2.0f * std::numbers::pi_v<float>;
    if (output_poly) {
        output_poly[0] = output_poly[1] = output_poly[2] = 1u;
    }

    const float base_hz = 75.0f * std::exp2(st->tune * 2.5f + static_cast<float>(st->pad_select) * 0.45f);
    const float dec_rate = std::exp(-dt / (0.04f + st->decay * 0.85f));

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        if (st->ext_trig.process(inputs[0][base])) {
            st->env = 1.0f;
            st->vel_hold = 0.85f;
            st->out_trig.trigger();
        }
        const float mod_hz = base_hz * (1.0f + st->env * 0.85f + inputs[1][base] * 0.08f);
        st->phase[0] = std::fmod(st->phase[0] + mod_hz * dt, 1.0f);
        st->phase[1] = std::fmod(st->phase[1] + mod_hz * 1.58f * dt, 1.0f);

        const float body = std::sin(two_pi * st->phase[0]) * 0.72f + std::sin(two_pi * st->phase[1]) * st->tone * 0.48f;
        const float sig = mx::fast_tanh(body * 1.35f) * st->env * st->vel_hold;
        st->env *= dec_rate;

        outputs[0][base] = sig * MX_AUDIO_NOMINAL_V;
        outputs[1][base] = st->out_trig.process(dt) ? 10.0f : 0.0f;
        outputs[2][base] = st->vel_hold * 10.0f;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "SpatialPercPads",
    0u,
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
const MxModuleVTable* get_spatial_perc_pads_vtable() { return &kVTable; }
} // namespace mx
