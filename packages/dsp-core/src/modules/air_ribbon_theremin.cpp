#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <cmath>

namespace {

struct AirRibbonState {
    float pos_x = 0.5f;
    float height_y = 0.4f;
    float pressure = 0.0f;
    float antenna = 0.25f;
    bool quantize = true;
    bool hold = false;
    float latched_voct = 0.0f;
};

const MxPortSpec kPorts[] = {
    {"voct_out", "1V/OCT", MX_PORT_OUTPUT, MX_SIGNAL_PITCH_1VOCT, 14.0f, 40.0f, 0.0f},
    {"gate_out", "GATE", MX_PORT_OUTPUT, MX_SIGNAL_GATE_TRIGGER, 48.0f, 40.0f, 0.0f},
    {"vib_out", "VIB CV", MX_PORT_OUTPUT, MX_SIGNAL_BIPOLAR_CV, 14.0f, 76.0f, 0.0f},
    {"antenna_out", "ANTENNA", MX_PORT_OUTPUT, MX_SIGNAL_UNIPOLAR_CV, 48.0f, 76.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"pos_x", "RIBBON X", MX_CONTROL_FADER, 0.0f, 1.0f, 0.5f, 0u, 32.0f, 30.0f, 160.0f},
    {"height_y", "AIR Y", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.4f, 0u, 36.0f, 90.0f, 180.0f},
    {"pressure", "TOUCH", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.0f, 0u, 36.0f, 90.0f, 118.0f},
    {"antenna", "ANTENNA", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.25f, 0u, 36.0f, 150.0f, 180.0f},
    {"quantize", "QUANT", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 22.0f, 150.0f, 128.0f},
    {"hold", "HOLD", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 150.0f, 96.0f}
};

void* create_fn(double) { return new AirRibbonState(); }
void destroy_fn(void* inst) { delete static_cast<AirRibbonState*>(inst); }
void reset_fn(void*) {}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<AirRibbonState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->pos_x = n; break;
        case 1: st->height_y = n; break;
        case 2: st->pressure = n; break;
        case 3: st->antenna = n; break;
        case 4: st->quantize = n >= 0.5f; break;
        case 5: st->hold = n >= 0.5f; break;
        default: break;
    }
}

void process_fn(
    void* inst,
    const float* const*,
    float* const* outputs,
    const uint8_t*,
    uint8_t* output_poly,
    uint32_t num_frames,
    const MxProcessContext*
) {
    auto* st = static_cast<AirRibbonState*>(inst);
    for (int p = 0; p < 4; ++p) {
        if (output_poly) output_poly[p] = 1u;
    }

    float voct = (st->pos_x - 0.5f) * 3.0f;
    if (st->quantize) voct = std::round(voct * 12.0f) / 12.0f;
    if (st->pressure > 0.1f || !st->hold) st->latched_voct = voct;
    const float gate_v = (st->pressure > 0.1f || st->hold) ? 10.0f : 0.0f;
    const float vib_v = (st->height_y - 0.5f) * 10.0f;
    const float ant_v = st->antenna * 10.0f;

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        outputs[0][base] = st->latched_voct;
        outputs[1][base] = gate_v;
        outputs[2][base] = vib_v;
        outputs[3][base] = ant_v;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "AirRibbonTheremin",
    0u,
    4u,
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
const MxModuleVTable* get_air_ribbon_theremin_vtable() { return &kVTable; }
} // namespace mx
