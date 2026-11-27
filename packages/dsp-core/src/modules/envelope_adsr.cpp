#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>

namespace {

struct EnvelopeState {
    double sample_rate = 48000.0;
    float attack_sec = 0.008f;
    float decay_sec = 0.24f;
    float sustain = 0.42f;
    float release_sec = 0.32f;
    int loop_mode = 0; // 0: ADSR, 1: AD_TRIG, 2: CYCLE_LFO

    enum Stage : uint8_t { IDLE = 0, ATTACK, DECAY, SUSTAIN, RELEASE };
    Stage stage[MX_MAX_POLY_CHANNELS]{};
    float env[MX_MAX_POLY_CHANNELS]{};
    bool gate_high[MX_MAX_POLY_CHANNELS]{};
    mx::SchmittTrigger retrig[MX_MAX_POLY_CHANNELS]{};
    mx::PulseGenerator eoc_pulse[MX_MAX_POLY_CHANNELS]{};
};

const MxPortSpec kPorts[] = {
    {"gate_in", "GATE", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 12.0f, 32.0f, 0.0f},
    {"retrig_in", "RETRIG", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 48.0f, 32.0f, 0.0f},
    {"env_out", "ENV OUT", MX_PORT_OUTPUT, MX_SIGNAL_UNIPOLAR_CV, 12.0f, 72.0f, 0.0f},
    {"eoc_out", "EOC", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 48.0f, 72.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"attack", "ATTACK", MX_CONTROL_DIAL, 0.002f, 2.0f, 0.18f, 0u, 36.0f, 30.0f, 178.0f},
    {"decay", "DECAY", MX_CONTROL_DIAL, 0.01f, 3.0f, 0.48f, 0u, 36.0f, 94.0f, 178.0f},
    {"sustain", "SUSTAIN", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.42f, 0u, 36.0f, 30.0f, 112.0f},
    {"release", "RELEASE", MX_CONTROL_DIAL, 0.01f, 4.0f, 0.45f, 0u, 36.0f, 94.0f, 112.0f},
    {"loop_mode", "CYCLE", MX_CONTROL_LED_BUTTON, 0.0f, 2.0f, 0.0f, 3u, 22.0f, 62.0f, 144.0f}
};

void* create_fn(double sample_rate) {
    auto* st = new EnvelopeState();
    st->sample_rate = sample_rate > 1000.0 ? sample_rate : 48000.0;
    return st;
}

void destroy_fn(void* instance) {
    delete static_cast<EnvelopeState*>(instance);
}

void reset_fn(void* instance) {
    auto* st = static_cast<EnvelopeState*>(instance);
    for (uint32_t c = 0; c < MX_MAX_POLY_CHANNELS; ++c) {
        st->stage[c] = EnvelopeState::IDLE;
        st->env[c] = 0.0f;
        st->gate_high[c] = false;
        st->retrig[c].reset();
        st->eoc_pulse[c].reset();
    }
}

void set_param_fn(void* instance, uint32_t param_idx, float norm) {
    auto* st = static_cast<EnvelopeState*>(instance);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (param_idx) {
        case 0: st->attack_sec = 0.002f * std::pow(1000.0f, n); break;
        case 1: st->decay_sec = 0.01f * std::pow(300.0f, n); break;
        case 2: st->sustain = n; break;
        case 3: st->release_sec = 0.01f * std::pow(400.0f, n); break;
        case 4: st->loop_mode = static_cast<int>(std::round(n * 2.0f)); break;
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
    auto* st = static_cast<EnvelopeState*>(instance);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float dt = static_cast<float>(1.0 / sr);

    uint8_t poly = 1u;
    if (input_poly) {
        poly = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS,
            std::max(input_poly[0], input_poly[1])));
    }
    if (output_poly) {
        output_poly[0] = poly;
        output_poly[1] = poly;
    }

    const float atk_coeff = 1.0f - std::exp(-3.2f * dt / std::max(0.001f, st->attack_sec));
    const float dec_coeff = 1.0f - std::exp(-3.5f * dt / std::max(0.005f, st->decay_sec));
    const float rel_coeff = 1.0f - std::exp(-3.5f * dt / std::max(0.005f, st->release_sec));

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        for (uint32_t ch = 0; ch < poly; ++ch) {
            const float g_v = inputs[0][base + (input_poly && input_poly[0] > 1 ? ch : 0)];
            const float r_v = inputs[1][base + (input_poly && input_poly[1] > 1 ? ch : 0)];

            const bool prev_high = st->gate_high[ch];
            if (!prev_high && g_v >= MX_GATE_HIGH_V) {
                st->gate_high[ch] = true;
                st->stage[ch] = EnvelopeState::ATTACK;
            } else if (prev_high && g_v <= MX_GATE_LOW_V) {
                st->gate_high[ch] = false;
                if (st->loop_mode == 0 && st->stage[ch] != EnvelopeState::IDLE) {
                    st->stage[ch] = EnvelopeState::RELEASE;
                }
            }

            if (st->retrig[ch].process(r_v)) {
                st->stage[ch] = EnvelopeState::ATTACK;
            }

            if (st->loop_mode == 2 && st->stage[ch] == EnvelopeState::IDLE) {
                st->stage[ch] = EnvelopeState::ATTACK;
            }

            float e = st->env[ch];
            switch (st->stage[ch]) {
                case EnvelopeState::IDLE:
                    e = 0.0f;
                    break;
                case EnvelopeState::ATTACK:
                    e += (1.12f - e) * atk_coeff;
                    if (e >= 1.0f) {
                        e = 1.0f;
                        st->stage[ch] = EnvelopeState::DECAY;
                    }
                    break;
                case EnvelopeState::DECAY: {
                    const float target = (st->loop_mode == 0) ? st->sustain : 0.0f;
                    e += (target - e) * dec_coeff;
                    if (st->loop_mode != 0 && e <= 0.002f) {
                        e = 0.0f;
                        st->eoc_pulse[ch].trigger();
                        st->stage[ch] = (st->loop_mode == 2) ? EnvelopeState::ATTACK : EnvelopeState::IDLE;
                    } else if (st->loop_mode == 0 && std::abs(e - st->sustain) < 0.001f) {
                        e = st->sustain;
                        st->stage[ch] = EnvelopeState::SUSTAIN;
                    }
                    break;
                }
                case EnvelopeState::SUSTAIN:
                    e = st->sustain;
                    break;
                case EnvelopeState::RELEASE:
                    e += (0.0f - e) * rel_coeff;
                    if (e <= 0.0015f) {
                        e = 0.0f;
                        st->eoc_pulse[ch].trigger();
                        st->stage[ch] = (st->loop_mode == 2) ? EnvelopeState::ATTACK : EnvelopeState::IDLE;
                    }
                    break;
            }

            st->env[ch] = e;
            outputs[0][base + ch] = e * 10.0f;
            outputs[1][base + ch] = st->eoc_pulse[ch].process(dt) ? 10.0f : 0.0f;
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "EnvelopeADSR",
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
const MxModuleVTable* get_envelope_adsr_vtable() { return &kVTable; }
} // namespace mx
