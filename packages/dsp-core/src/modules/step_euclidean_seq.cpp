#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>

namespace {

constexpr float kDefaultNotes[16] = {
    -1.0f, -0.75f, -0.4167f, -0.1667f,
    0.0f, -0.4167f, 0.25f, -0.0833f,
    -1.0f, -0.5833f, -0.4167f, 0.0f,
    0.4167f, 0.25f, -0.1667f, -0.4167f
};

struct StepEuclideanState {
    double sample_rate = 48000.0;
    uint32_t steps = 16u;
    uint32_t pulses = 5u;
    uint32_t rotate = 0u;
    float gate_len = 0.45f;
    float scale_span = 0.55f;
    bool run = true;
    bool euclid_mode = true;

    uint32_t cur_step = 0u;
    float last_voct = -1.0f;
    float last_vel = 8.0f;
    mx::SchmittTrigger clk_trig;
    mx::SchmittTrigger rst_trig;
    mx::PulseGenerator gate_gen;

    static bool euclid_active(uint32_t step, uint32_t pulses_v, uint32_t total_steps) {
        if (total_steps == 0u || pulses_v == 0u) return false;
        if (pulses_v >= total_steps) return true;
        uint32_t s = step % total_steps;
        uint32_t prev = ((s + total_steps - 1u) * pulses_v) / total_steps;
        uint32_t curr = (s * pulses_v) / total_steps;
        return (s == 0u) ? (pulses_v > 0u) : (curr != prev);
    }
};

const MxPortSpec kPorts[] = {
    {"clk_in", "CLK", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 14.0f, 30.0f, 0.0f},
    {"reset_in", "RESET", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 52.0f, 30.0f, 0.0f},
    {"addr_cv", "ADDR CV", MX_PORT_INPUT, MX_SIGNAL_UNIPOLAR_CV, 90.0f, 30.0f, 0.0f},
    {"voct_out", "1V/OCT", MX_PORT_OUTPUT, MX_SIGNAL_PITCH_1VOCT, 14.0f, 70.0f, -1.0f},
    {"gate_out", "GATE", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 52.0f, 70.0f, 0.0f},
    {"vel_out", "VEL", MX_PORT_OUTPUT, MX_SIGNAL_UNIPOLAR_CV, 90.0f, 70.0f, 8.0f},
    {"step_norm", "STEP", MX_PORT_OUTPUT, MX_SIGNAL_UNIPOLAR_CV, 128.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"steps", "STEPS", MX_CONTROL_DIAL, 1.0f, 16.0f, 1.0f, 16u, 36.0f, 32.0f, 182.0f},
    {"pulses", "PULSES", MX_CONTROL_DIAL, 1.0f, 16.0f, 0.30f, 16u, 50.0f, 108.0f, 182.0f},
    {"rotate", "ROTATE", MX_CONTROL_DIAL, 0.0f, 15.0f, 0.0f, 16u, 36.0f, 184.0f, 182.0f},
    {"gate_len", "GATE LEN", MX_CONTROL_DIAL, 0.05f, 0.95f, 0.45f, 0u, 36.0f, 32.0f, 118.0f},
    {"scale_span", "RANGE", MX_CONTROL_DIAL, 0.0f, 2.0f, 0.5f, 0u, 36.0f, 108.0f, 118.0f},
    {"run", "RUN", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 22.0f, 162.0f, 130.0f},
    {"euclid_mode", "EUCLID", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 22.0f, 198.0f, 130.0f}
};

void* create_fn(double sr) {
    auto* st = new StepEuclideanState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    return st;
}

void destroy_fn(void* inst) { delete static_cast<StepEuclideanState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<StepEuclideanState*>(inst);
    st->cur_step = 0u;
    st->clk_trig.reset();
    st->rst_trig.reset();
    st->gate_gen.reset();
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<StepEuclideanState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->steps = 1u + static_cast<uint32_t>(std::round(n * 15.0f)); break;
        case 1: st->pulses = static_cast<uint32_t>(std::round(n * 16.0f)); break;
        case 2: st->rotate = static_cast<uint32_t>(std::round(n * 15.0f)); break;
        case 3: st->gate_len = 0.05f + n * 0.90f; break;
        case 4: st->scale_span = n * 2.0f; break;
        case 5: st->run = n >= 0.5f; break;
        case 6: st->euclid_mode = n >= 0.5f; break;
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
    auto* st = static_cast<StepEuclideanState*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float dt = static_cast<float>(1.0 / sr);
    const float bpm = (ctx && ctx->bpm > 20.0f) ? ctx->bpm : 120.0f;
    const float gate_dur = mx::clampf((15.0f / bpm) * st->gate_len, 0.005f, 0.45f);
    const bool has_addr_cv = input_poly && input_poly[2] > 0;

    for (int p = 0; p < 4; ++p) {
        if (output_poly) output_poly[p] = 1u;
    }

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        const float clk_v = inputs[0][base];
        const float rst_v = inputs[1][base];
        const float addr_v = inputs[2][base];

        if (st->rst_trig.process(rst_v)) {
            st->cur_step = 0u;
            st->gate_gen.reset();
        }

        if (st->run && st->clk_trig.process(clk_v)) {
            if (has_addr_cv) {
                const uint32_t addr = static_cast<uint32_t>(std::floor(mx::clampf(addr_v, 0.0f, 9.99f) * 1.6f));
                st->cur_step = addr % std::max(1u, st->steps);
            }
            const uint32_t rot_step = (st->cur_step + st->rotate) % std::max(1u, st->steps);
            const bool fire = !st->euclid_mode || StepEuclideanState::euclid_active(rot_step, st->pulses, st->steps);
            st->last_voct = kDefaultNotes[rot_step & 15u] * st->scale_span;
            st->last_vel = fire ? (5.5f + 4.5f * ((rot_step % 4u == 0u) ? 1.0f : 0.45f)) : 0.0f;
            if (fire) {
                st->gate_gen.trigger(gate_dur);
            }
            st->cur_step = (st->cur_step + 1u) % std::max(1u, st->steps);
        }

        const float gate_v = st->gate_gen.process(dt) ? 10.0f : 0.0f;
        const float step_v = (static_cast<float>(st->cur_step) / static_cast<float>(std::max(1u, st->steps))) * 10.0f;

        outputs[0][base] = st->last_voct;
        outputs[1][base] = gate_v;
        outputs[2][base] = st->last_vel;
        outputs[3][base] = step_v;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "StepEuclideanSeq",
    24u,
    7u,
    kPorts,
    7u,
    kParams,
    create_fn,
    destroy_fn,
    reset_fn,
    set_param_fn,
    process_fn
};

} // namespace

namespace mx {
const MxModuleVTable* get_step_euclidean_seq_vtable() { return &kVTable; }
} // namespace mx
