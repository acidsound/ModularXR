#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace {

constexpr float PITCH_PATTERN_VOCT[16] = {
    -1.0f, -1.0f, -0.4167f, -1.0f,
    -0.5833f, -1.0f, -0.1667f, -0.4167f,
    -1.0f, 0.0f, -0.4167f, -0.5833f,
    -0.75f, -0.4167f, -0.1667f, -0.0833f
};

struct MasterClockState {
    double sample_rate = 48000.0;
    float bpm = 124.0f;
    float swing = 0.08f;
    int div_a = 4;
    int euclid_k = 5;
    bool run = true;
    bool reset_pending = false;

    double phase = 1.0;
    uint32_t tick_count = 0;
    uint32_t euclid_step = 0;

    mx::SchmittTrigger ext_clk_trig;
    mx::SchmittTrigger ext_reset_trig;
    mx::PulseGenerator pulse_1x;
    mx::PulseGenerator pulse_div;
    mx::PulseGenerator pulse_euclid;

    void reset_counters() {
        phase = 1.0;
        tick_count = 0;
        euclid_step = 0;
        pulse_1x.reset();
        pulse_div.reset();
        pulse_euclid.reset();
    }

    static bool euclid_hit(uint32_t step, uint32_t pulses, uint32_t steps) {
        if (pulses == 0 || steps == 0) return false;
        if (pulses >= steps) return true;
        uint32_t s = step % steps;
        uint32_t prev = ((s + steps - 1u) * pulses) / steps;
        uint32_t curr = (s * pulses) / steps;
        return (s == 0) ? (pulses > 0) : (curr != prev);
    }

    void advance_tick() {
        pulse_1x.trigger(0.008f);
        if ((tick_count % static_cast<uint32_t>(std::max(1, div_a))) == 0u) {
            pulse_div.trigger(0.008f);
        }
        if (euclid_hit(euclid_step, static_cast<uint32_t>(std::max(0, euclid_k)), 16u)) {
            pulse_euclid.trigger(0.008f);
        }
        tick_count++;
        euclid_step = (euclid_step + 1u) & 15u;
    }
};

const MxPortSpec kPorts[] = {
    {"ext_clk", "EXT CLK", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 12.0f, 36.0f, 0.0f},
    {"reset_in", "RESET", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 50.0f, 36.0f, 0.0f},
    {"clk_1x", "1X CLK", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 12.0f, 76.0f, 0.0f},
    {"div_out", "DIV OUT", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 50.0f, 76.0f, 0.0f},
    {"euclid_out", "EUCLID", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 12.0f, 114.0f, 0.0f},
    {"pitch_cv", "1V/OCT", MX_PORT_OUTPUT, MX_SIGNAL_PITCH_1VOCT, 50.0f, 114.0f, -1.0f}
};

const MxParamSpec kParams[] = {
    {"bpm", "BPM", MX_CONTROL_DIAL, 40.0f, 220.0f, 0.4667f, 0u, 50.0f, 30.0f, 195.0f},
    {"swing", "SWING", MX_CONTROL_DIAL, 0.0f, 0.45f, 0.18f, 0u, 34.0f, 108.0f, 195.0f},
    {"div_a", "DIV", MX_CONTROL_DIAL, 1.0f, 16.0f, 0.20f, 16u, 34.0f, 30.0f, 130.0f},
    {"euclid_k", "EUCLID K", MX_CONTROL_DIAL, 1.0f, 16.0f, 0.27f, 16u, 34.0f, 108.0f, 130.0f},
    {"run", "RUN", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 22.0f, 22.0f, 158.0f},
    {"reset", "RESET", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 64.0f, 158.0f}
};

void* create_fn(double sample_rate) {
    auto* st = new MasterClockState();
    st->sample_rate = sample_rate > 1000.0 ? sample_rate : 48000.0;
    return st;
}

void destroy_fn(void* instance) {
    delete static_cast<MasterClockState*>(instance);
}

void reset_fn(void* instance) {
    auto* st = static_cast<MasterClockState*>(instance);
    st->reset_counters();
    st->ext_clk_trig.reset();
    st->ext_reset_trig.reset();
}

void set_param_fn(void* instance, uint32_t param_idx, float norm) {
    auto* st = static_cast<MasterClockState*>(instance);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (param_idx) {
        case 0: st->bpm = 40.0f + n * 180.0f; break;
        case 1: st->swing = n * 0.45f; break;
        case 2: st->div_a = 1 + static_cast<int>(std::round(n * 15.0f)); break;
        case 3: st->euclid_k = 1 + static_cast<int>(std::round(n * 15.0f)); break;
        case 4: st->run = n >= 0.5f; break;
        case 5:
            if (n >= 0.5f) st->reset_pending = true;
            break;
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
    auto* st = static_cast<MasterClockState*>(instance);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float dt = static_cast<float>(1.0 / sr);
    const bool ext_connected = input_poly && input_poly[0] > 0;

    for (int p = 0; p < 4; ++p) {
        if (output_poly) output_poly[p] = 1;
    }

    // 16th-note clock ticks (4 ticks per beat)
    const double ticks_per_sec = (static_cast<double>(st->bpm) / 60.0) * 4.0;
    const double base_inc = ticks_per_sec / sr;

    for (uint32_t i = 0; i < num_frames; ++i) {
        const float ext_v = inputs[0][i * MX_MAX_POLY_CHANNELS];
        const float rst_v = inputs[1][i * MX_MAX_POLY_CHANNELS];

        if (st->reset_pending || st->ext_reset_trig.process(rst_v)) {
            st->reset_counters();
            st->reset_pending = false;
        }

        if (st->run) {
            if (ext_connected) {
                if (st->ext_clk_trig.process(ext_v)) {
                    st->advance_tick();
                }
            } else {
                const bool odd_step = (st->tick_count & 1u) != 0u;
                const double swing_scale = odd_step ? (1.0 - st->swing) : (1.0 + st->swing);
                st->phase += base_inc / std::max(0.25, swing_scale);
                if (st->phase >= 1.0) {
                    st->phase -= 1.0;
                    st->advance_tick();
                }
            }
        }

        const float g1x = st->pulse_1x.process(dt) ? 10.0f : 0.0f;
        const float gdiv = st->pulse_div.process(dt) ? 10.0f : 0.0f;
        const float geuc = st->pulse_euclid.process(dt) ? 10.0f : 0.0f;
        const float pitch = PITCH_PATTERN_VOCT[st->euclid_step & 15u];

        outputs[0][i * MX_MAX_POLY_CHANNELS] = g1x;
        outputs[1][i * MX_MAX_POLY_CHANNELS] = gdiv;
        outputs[2][i * MX_MAX_POLY_CHANNELS] = geuc;
        outputs[3][i * MX_MAX_POLY_CHANNELS] = pitch;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "MasterClockDivider",
    10u,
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
const MxModuleVTable* get_master_clock_divider_vtable() { return &kVTable; }
} // namespace mx
