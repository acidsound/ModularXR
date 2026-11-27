#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>

namespace {

// 12-bit scale bitmasks (C=bit0 .. B=bit11)
constexpr uint16_t kScaleMasks[6] = {
    0b101011010101, // Major
    0b101101011010, // Natural Minor
    0b100110101001, // Minor Pentatonic
    0b101101011100, // Harmonic Minor
    0b101010101010, // Whole Tone
    0b111111111111  // Chromatic
};

struct CVQuantizerState {
    double sample_rate = 48000.0;
    int scale_idx = 2; // Minor Pentatonic default
    int root_semi = 0;
    int octave_shift = 0;
    bool bypass = false;

    int prev_semi[MX_MAX_POLY_CHANNELS]{};
    float last_quantized[MX_MAX_POLY_CHANNELS]{};
    mx::PulseGenerator trig[MX_MAX_POLY_CHANNELS]{};
};

const MxPortSpec kPorts[] = {
    {"voct_in", "1V/OCT", MX_PORT_INPUT, MX_SIGNAL_PITCH_1VOCT, 14.0f, 30.0f, 0.0f},
    {"transpose_cv", "TRANSP", MX_PORT_INPUT, MX_SIGNAL_PITCH_1VOCT, 52.0f, 30.0f, 0.0f},
    {"voct_out", "Q OUT", MX_PORT_OUTPUT, MX_SIGNAL_PITCH_1VOCT, 14.0f, 70.0f, 0.0f},
    {"trig_out", "TRIG", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 52.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"scale", "SCALE", MX_CONTROL_LED_BUTTON, 0.0f, 5.0f, 0.4f, 6u, 22.0f, 36.0f, 182.0f},
    {"root", "ROOT", MX_CONTROL_DIAL, 0.0f, 11.0f, 0.0f, 12u, 36.0f, 36.0f, 128.0f},
    {"octave", "OCTAVE", MX_CONTROL_DIAL, -3.0f, 3.0f, 0.5f, 7u, 36.0f, 102.0f, 128.0f},
    {"bypass", "BYPASS", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 102.0f, 182.0f}
};

int quantize_semitone(int semi, uint16_t mask, int root) {
    int best_semi = semi;
    int best_dist = 999;
    for (int offset = -12; offset <= 12; ++offset) {
        const int cand = semi + offset;
        const int deg = ((cand - root) % 12 + 12) % 12;
        if ((mask & (1u << deg)) != 0u) {
            const int d = std::abs(offset);
            if (d < best_dist) {
                best_dist = d;
                best_semi = cand;
            }
        }
    }
    return best_semi;
}

void* create_fn(double sr) {
    auto* st = new CVQuantizerState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    for (uint32_t c = 0; c < MX_MAX_POLY_CHANNELS; ++c) st->prev_semi[c] = -9999;
    return st;
}

void destroy_fn(void* inst) { delete static_cast<CVQuantizerState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<CVQuantizerState*>(inst);
    for (uint32_t c = 0; c < MX_MAX_POLY_CHANNELS; ++c) {
        st->prev_semi[c] = -9999;
        st->last_quantized[c] = 0.0f;
        st->trig[c].reset();
    }
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<CVQuantizerState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->scale_idx = std::min(5, static_cast<int>(std::round(n * 5.0f))); break;
        case 1: st->root_semi = static_cast<int>(std::round(n * 11.0f)); break;
        case 2: st->octave_shift = static_cast<int>(std::round((n - 0.5f) * 6.0f)); break;
        case 3: st->bypass = n >= 0.5f; break;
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
    auto* st = static_cast<CVQuantizerState*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const float dt = static_cast<float>(1.0 / sr);
    const uint8_t poly = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS,
        input_poly ? std::max(input_poly[0], input_poly[1]) : 1u));
    if (output_poly) {
        output_poly[0] = poly;
        output_poly[1] = poly;
    }

    const uint16_t mask = kScaleMasks[st->scale_idx];
    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        for (uint32_t ch = 0; ch < poly; ++ch) {
            const float voct = inputs[0][base + (input_poly && input_poly[0] > 1 ? ch : 0)];
            const float tr = inputs[1][base + (input_poly && input_poly[1] > 1 ? ch : 0)];
            if (st->bypass) {
                outputs[0][base + ch] = voct + tr + static_cast<float>(st->octave_shift);
                outputs[1][base + ch] = 0.0f;
                continue;
            }
            const int semi_in = static_cast<int>(std::round((voct + tr) * 12.0f));
            const int q = quantize_semitone(semi_in, mask, st->root_semi);
            if (q != st->prev_semi[ch]) {
                st->prev_semi[ch] = q;
                st->last_quantized[ch] = (static_cast<float>(q) / 12.0f) + static_cast<float>(st->octave_shift);
                st->trig[ch].trigger();
            }
            outputs[0][base + ch] = st->last_quantized[ch];
            outputs[1][base + ch] = st->trig[ch].process(dt) ? 10.0f : 0.0f;
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "CVQuantizer",
    8u,
    4u,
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
const MxModuleVTable* get_cv_quantizer_vtable() { return &kVTable; }
} // namespace mx
