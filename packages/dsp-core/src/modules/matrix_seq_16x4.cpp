#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace {

// 4 contrasting musical electronic patterns:
// Row 0 = Kick, Row 1 = Snare/Clap, Row 2 = Hi-Hat, Row 3 = Synth Bass/Arp Gate
// 0 = OFF, 1 = ON, 2 = ACCENT
constexpr uint8_t kPresetCells[4][4][16] = {
    // Preset 0: F Minor Driving Groove
    {
        {2, 0, 0, 0,  1, 0, 0, 0,  2, 0, 0, 0,  1, 0, 1, 0},
        {0, 0, 0, 0,  2, 0, 0, 1,  0, 0, 0, 0,  2, 0, 0, 1},
        {1, 0, 2, 1,  1, 0, 2, 0,  1, 1, 2, 0,  1, 0, 2, 1},
        {2, 0, 1, 1,  0, 1, 2, 0,  1, 0, 1, 1,  0, 2, 1, 0}
    },
    // Preset 1: Electro Break
    {
        {2, 0, 0, 1,  0, 0, 2, 0,  0, 0, 1, 0,  2, 0, 0, 0},
        {0, 0, 0, 0,  2, 0, 0, 0,  0, 1, 0, 0,  2, 0, 1, 0},
        {2, 1, 1, 1,  2, 1, 2, 1,  1, 1, 2, 1,  2, 1, 1, 2},
        {2, 0, 1, 0,  2, 1, 0, 1,  2, 0, 1, 1,  0, 1, 2, 1}
    },
    // Preset 2: Dub Pulse
    {
        {2, 0, 0, 0,  0, 0, 1, 0,  2, 0, 0, 0,  0, 0, 0, 1},
        {0, 0, 0, 0,  0, 0, 0, 0,  2, 0, 0, 1,  0, 0, 0, 0},
        {0, 1, 2, 0,  1, 0, 2, 1,  0, 1, 2, 0,  1, 1, 2, 0},
        {2, 0, 0, 1,  0, 2, 0, 0,  1, 0, 0, 2,  0, 1, 0, 1}
    },
    // Preset 3: Poly Arp 16
    {
        {2, 0, 1, 0,  2, 0, 1, 0,  2, 0, 1, 0,  2, 0, 1, 1},
        {0, 0, 0, 0,  2, 0, 0, 0,  0, 0, 0, 0,  2, 0, 1, 0},
        {1, 2, 1, 2,  1, 2, 1, 2,  1, 2, 1, 2,  1, 2, 2, 2},
        {2, 1, 1, 2,  1, 1, 2, 1,  1, 2, 1, 1,  2, 1, 2, 1}
    }
};

// F minor / pentatonic bass + melodic arp (1V/oct relative to C4=0V)
constexpr float kPresetNotes[4][16] = {
    {-1.5833f, -1.5833f, -1.3333f, -1.0000f, -1.5833f, -0.7500f, -0.5833f, -1.0000f,
     -1.5833f, -1.5833f, -1.3333f, -1.1667f, -1.5833f, -0.5833f, -0.7500f, -1.0000f},
    {-1.5833f, -0.5833f, -1.3333f, -1.0000f, -1.1667f, -0.7500f, -0.5833f, -0.3333f,
     -1.5833f, -1.3333f, -1.0000f, -0.7500f, -0.5833f, -1.0000f, -1.1667f, -1.3333f},
    {-1.5833f, -1.5833f, -1.0000f, -1.3333f, -1.5833f, -0.7500f, -1.0000f, -1.5833f,
     -1.3333f, -1.3333f, -0.7500f, -0.5833f, -1.1667f, -1.0000f, -1.3333f, -1.5833f},
    {-1.0000f, -0.7500f, -0.5833f, -0.3333f, -0.1667f, -0.5833f, -0.7500f, -1.0000f,
     -1.3333f, -1.0000f, -0.7500f, -0.5833f,  0.0000f, -0.3333f, -0.5833f, -0.7500f}
};

struct MatrixSeq16x4State {
    double sample_rate = 48000.0;
    float swing = 0.08f;
    float gate_len = 0.48f;
    int transpose_semi = 0;
    float accent_amt = 0.72f;
    bool run = true;
    int preset_idx = 0;

    uint8_t cells[4][16]{};
    float notes_voct[16]{};

    uint32_t cur_step = 0u;
    int32_t last_triggered_step = -1;
    int32_t forced_step = -1; // -1: free clock; -2: sleeping in serial chain; >=0: forced step
    int32_t prev_forced_step = -1;
    uint32_t ticks_since_consume = 0u;
    float cur_pitch = -1.5833f;

    mx::SchmittTrigger clk_trig;
    mx::SchmittTrigger rst_trig;
    mx::PulseGenerator pulse_row[3]{};
    mx::PulseGenerator gate_synth{};
    float accent_row[4]{1.0f, 1.0f, 1.0f, 1.0f};

    void load_preset(int idx) {
        preset_idx = std::max(0, std::min(3, idx));
        std::memcpy(cells, kPresetCells[preset_idx], sizeof(cells));
        std::memcpy(notes_voct, kPresetNotes[preset_idx], sizeof(notes_voct));
    }

    void trigger_step(uint32_t step, float gate_dur_sec) {
        const uint32_t s = step & 15u;
        last_triggered_step = static_cast<int32_t>(s);
        cur_pitch = notes_voct[s] + static_cast<float>(transpose_semi) / 12.0f;

        for (int r = 0; r < 3; ++r) {
            const uint8_t st = cells[r][s];
            if (st > 0u) {
                accent_row[r] = (st >= 2u) ? (0.85f + accent_amt * 0.35f) : 0.75f;
                pulse_row[r].trigger(0.006f);
            }
        }
        const uint8_t s4 = cells[3][s];
        if (s4 > 0u) {
            accent_row[3] = (s4 >= 2u) ? (0.85f + accent_amt * 0.35f) : 0.75f;
            gate_synth.trigger(s4 >= 2u ? gate_dur_sec * 1.25f : gate_dur_sec);
        }
    }
};

const MxPortSpec kPorts[] = {
    {"clk_in", "CLK", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 14.0f, 30.0f, 0.0f},
    {"reset_in", "RESET", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 52.0f, 30.0f, 0.0f},
    {"row1_trig", "KICK TRIG", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 92.0f, 30.0f, 0.0f},
    {"row2_trig", "SNR TRIG", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 130.0f, 30.0f, 0.0f},
    {"row3_trig", "HAT TRIG", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 168.0f, 30.0f, 0.0f},
    {"row4_gate", "GATE", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 206.0f, 30.0f, 0.0f},
    {"row4_voct", "1V/OCT", MX_PORT_OUTPUT, MX_SIGNAL_PITCH_1VOCT, 244.0f, 30.0f, -1.5833f},
    {"playhead_step", "STEP", MX_PORT_OUTPUT, MX_SIGNAL_VISUAL_CV, 282.0f, 30.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"swing", "SWING", MX_CONTROL_DIAL, 0.0f, 0.4f, 0.12f, 0u, 34.0f, 30.0f, 184.0f},
    {"gate_len", "GATE", MX_CONTROL_DIAL, 0.1f, 0.9f, 0.48f, 0u, 34.0f, 94.0f, 184.0f},
    {"transpose", "TRANSP", MX_CONTROL_DIAL, -24.0f, 24.0f, 0.5f, 0u, 34.0f, 158.0f, 184.0f},
    {"accent", "ACCENT", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.72f, 0u, 34.0f, 222.0f, 184.0f},
    {"run", "RUN", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 20.0f, 276.0f, 184.0f},
    {"preset", "PAT", MX_CONTROL_LED_BUTTON, 0.0f, 3.0f, 0.0f, 4u, 20.0f, 310.0f, 184.0f}
};

void* create_fn(double sr) {
    auto* st = new MatrixSeq16x4State();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    st->load_preset(0);
    return st;
}

void destroy_fn(void* inst) { delete static_cast<MatrixSeq16x4State*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<MatrixSeq16x4State*>(inst);
    st->cur_step = 0u;
    st->last_triggered_step = -1;
    st->prev_forced_step = -1;
    st->ticks_since_consume = 0u;
    st->clk_trig.reset();
    st->rst_trig.reset();
    for (auto& p : st->pulse_row) p.reset();
    st->gate_synth.reset();
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<MatrixSeq16x4State*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->swing = n * 0.4f; break;
        case 1: st->gate_len = 0.1f + n * 0.8f; break;
        case 2: st->transpose_semi = static_cast<int>(std::round((n - 0.5f) * 48.0f)); break;
        case 3: st->accent_amt = n; break;
        case 4: st->run = n >= 0.5f; break;
        case 5: {
            const int p = std::min(3, static_cast<int>(std::round(n * 3.0f)));
            if (p != st->preset_idx) st->load_preset(p);
            break;
        }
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
    auto* st = static_cast<MatrixSeq16x4State*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float dt = static_cast<float>(1.0 / sr);
    const float bpm = (ctx && ctx->bpm > 20.0f) ? ctx->bpm : 124.0f;
    const float gate_dur = mx::clampf((15.0f / bpm) * st->gate_len, 0.01f, 0.45f);

    for (int p = 0; p < 6; ++p) {
        if (output_poly) output_poly[p] = 1u;
    }

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        const float clk_v = inputs[0][base];
        const float rst_v = inputs[1][base];

        if (st->rst_trig.process(rst_v)) {
            st->cur_step = 0u;
            for (auto& p : st->pulse_row) p.reset();
            st->gate_synth.reset();
        }

        if (st->forced_step == -1) {
            if (st->run && st->clk_trig.process(clk_v)) {
                st->trigger_step(st->cur_step, gate_dur);
                st->cur_step = (st->cur_step + 1u) & 15u;
                st->ticks_since_consume++;
            }
        } else {
            // Still count rising clock edges on head even while sleeping or externally stepped in a chain
            if (st->run && st->clk_trig.process(clk_v)) {
                st->ticks_since_consume++;
            }
            if (st->forced_step == -2) {
                st->prev_forced_step = -2;
            } else if (st->forced_step >= 0) {
                st->cur_step = static_cast<uint32_t>(st->forced_step & 15);
                if (st->forced_step != st->prev_forced_step) {
                    st->prev_forced_step = st->forced_step;
                    st->trigger_step(st->cur_step, gate_dur);
                }
            }
        }

        outputs[0][base] = st->pulse_row[0].process(dt) ? (10.0f * st->accent_row[0]) : 0.0f;
        outputs[1][base] = st->pulse_row[1].process(dt) ? (10.0f * st->accent_row[1]) : 0.0f;
        outputs[2][base] = st->pulse_row[2].process(dt) ? (10.0f * st->accent_row[2]) : 0.0f;
        outputs[3][base] = st->gate_synth.process(dt) ? (10.0f * st->accent_row[3]) : 0.0f;
        outputs[4][base] = st->cur_pitch;
        outputs[5][base] = (st->forced_step == -2)
            ? -1.0f
            : (st->forced_step >= 0)
                ? static_cast<float>(st->cur_step & 15u)
                : (st->last_triggered_step >= 0 ? static_cast<float>(st->last_triggered_step) : -1.0f);
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "MatrixSeq16x4",
    36u,
    8u,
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

const MxModuleVTable* get_matrix_seq_16x4_vtable() { return &kVTable; }

void matrix_seq_set_cell(void* instance, uint32_t row, uint32_t step, uint8_t state) {
    auto* st = static_cast<MatrixSeq16x4State*>(instance);
    if (!st || row >= 4u || step >= 16u) return;
    st->cells[row][step] = std::min<uint8_t>(2u, state);
}

uint8_t matrix_seq_get_cell(const void* instance, uint32_t row, uint32_t step) {
    const auto* st = static_cast<const MatrixSeq16x4State*>(instance);
    if (!st || row >= 4u || step >= 16u) return 0u;
    return st->cells[row][step];
}

void matrix_seq_set_note(void* instance, uint32_t step, float voct) {
    auto* st = static_cast<MatrixSeq16x4State*>(instance);
    if (!st || step >= 16u) return;
    st->notes_voct[step] = mx::clampf(voct, -5.0f, 5.0f);
}

void matrix_seq_force_step(void* instance, int32_t step_or_idle) {
    auto* st = static_cast<MatrixSeq16x4State*>(instance);
    if (!st) return;
    st->forced_step = step_or_idle;
}

uint32_t matrix_seq_consume_ticks(void* instance) {
    auto* st = static_cast<MatrixSeq16x4State*>(instance);
    if (!st) return 0u;
    const uint32_t t = st->ticks_since_consume;
    st->ticks_since_consume = 0u;
    return t;
}

bool matrix_seq_is_running(const void* instance) {
    const auto* st = static_cast<const MatrixSeq16x4State*>(instance);
    return st ? st->run : false;
}

} // namespace mx
