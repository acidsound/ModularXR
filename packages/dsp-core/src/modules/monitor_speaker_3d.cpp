#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"
#include "mx/simd.hpp"

#include <algorithm>
#include <cmath>

namespace {

struct MonitorSpeaker3DState {
    double sample_rate = 48000.0;
    float volume = 0.85f;
    float bass = 0.55f;
    bool mute = false;
    float lp_l = 0.0f;
    float lp_r = 0.0f;
};

const MxPortSpec kPorts[] = {
    {"in_l", "IN L", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 14.0f, 30.0f, 0.0f},
    {"in_r", "IN R", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 52.0f, 30.0f, 0.0f},
    {"out_l", "THRU L", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 14.0f, 70.0f, 0.0f},
    {"out_r", "THRU R", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 52.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"volume", "VOLUME", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.85f, 0u, 50.0f, 34.0f, 184.0f},
    {"bass", "BASS", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.55f, 0u, 36.0f, 108.0f, 184.0f},
    {"mute", "MUTE", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 70.0f, 128.0f}
};

void* create_fn(double sr) {
    auto* st = new MonitorSpeaker3DState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    return st;
}

void destroy_fn(void* inst) { delete static_cast<MonitorSpeaker3DState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<MonitorSpeaker3DState*>(inst);
    st->lp_l = st->lp_r = 0.0f;
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<MonitorSpeaker3DState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->volume = n; break;
        case 1: st->bass = n; break;
        case 2: st->mute = n >= 0.5f; break;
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
    const MxProcessContext*
) {
    auto* st = static_cast<MonitorSpeaker3DState*>(inst);
    const bool has_r = input_poly && input_poly[1] > 0;
    if (output_poly) {
        output_poly[0] = 1u;
        output_poly[1] = 1u;
    }

    const float g = st->mute ? 0.0f : (st->volume * st->volume * 1.15f);
    const float bass_boost = (st->bass - 0.5f) * 0.65f;

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        const float in_l = inputs[0][base];
        const float in_r = has_r ? inputs[1][base] : in_l;

        st->lp_l = st->lp_l * 0.96f + in_l * 0.04f;
        st->lp_r = st->lp_r * 0.96f + in_r * 0.04f;

        const float wl = mx::fast_tanh((in_l + st->lp_l * bass_boost) * g / MX_AUDIO_NOMINAL_V) * MX_AUDIO_NOMINAL_V;
        const float wr = mx::fast_tanh((in_r + st->lp_r * bass_boost) * g / MX_AUDIO_NOMINAL_V) * MX_AUDIO_NOMINAL_V;

        outputs[0][base] = wl;
        outputs[1][base] = wr;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "MonitorSpeaker3D",
    16u,
    4u,
    kPorts,
    3u,
    kParams,
    create_fn,
    destroy_fn,
    reset_fn,
    set_param_fn,
    process_fn
};

} // namespace

namespace mx {
const MxModuleVTable* get_monitor_speaker_3d_vtable() { return &kVTable; }
} // namespace mx
