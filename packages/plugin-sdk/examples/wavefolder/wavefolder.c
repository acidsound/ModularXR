#include "MxPluginAPI.h"
#include <math.h>
#include <stdint.h>
#include <stdlib.h>

#if defined(__EMSCRIPTEN__) || defined(__wasm__)
#define MX_PLUGIN_EXPORT(name) __attribute__((export_name(name)))
#else
#define MX_PLUGIN_EXPORT(name)
#endif

typedef struct WavefolderState {
    float fold;
    float symmetry;
    int bypass;
} WavefolderState;

MX_PLUGIN_EXPORT("mx_plugin_abi_version")
uint32_t mx_plugin_abi_version(void) {
    return MX_ABI_VERSION;
}

MX_PLUGIN_EXPORT("mx_plugin_create")
void* mx_plugin_create(double sample_rate) {
    (void)sample_rate;
    WavefolderState* st = (WavefolderState*)malloc(sizeof(WavefolderState));
    if (st) {
        st->fold = 0.55f;
        st->symmetry = 0.5f;
        st->bypass = 0;
    }
    return st;
}

MX_PLUGIN_EXPORT("mx_plugin_destroy")
void mx_plugin_destroy(void* instance) {
    free(instance);
}

MX_PLUGIN_EXPORT("mx_plugin_reset")
void mx_plugin_reset(void* instance) {
    (void)instance;
}

MX_PLUGIN_EXPORT("mx_plugin_set_param")
void mx_plugin_set_param(void* instance, uint32_t param_idx, float norm) {
    WavefolderState* st = (WavefolderState*)instance;
    if (!st) return;
    if (norm < 0.0f) norm = 0.0f;
    if (norm > 1.0f) norm = 1.0f;
    if (param_idx == 0u) st->fold = norm;
    else if (param_idx == 1u) st->symmetry = norm;
    else if (param_idx == 2u) st->bypass = norm >= 0.5f ? 1 : 0;
}

MX_PLUGIN_EXPORT("mx_plugin_process")
void mx_plugin_process(
    void* instance,
    const float* flat_inputs,
    float* flat_outputs,
    uint32_t num_inputs,
    uint32_t num_outputs,
    uint32_t num_frames
) {
    WavefolderState* st = (WavefolderState*)instance;
    if (!st || !flat_outputs || num_outputs < 1u) return;

    const float* in_sig = (flat_inputs && num_inputs >= 1u) ? flat_inputs : NULL;
    const float* fold_cv = (flat_inputs && num_inputs >= 2u) ? (flat_inputs + num_frames) : NULL;

    for (uint32_t f = 0; f < num_frames; ++f) {
        const float x = in_sig ? in_sig[f] : 0.0f;
        if (st->bypass) {
            flat_outputs[f] = x;
            continue;
        }
        const float cv = fold_cv ? fold_cv[f] * 0.1f : 0.0f;
        float drive = 1.0f + (st->fold + cv) * 5.2f;
        if (drive < 0.5f) drive = 0.5f;
        const float bias = (st->symmetry - 0.5f) * 2.5f;
        const float scaled = (x / MX_AUDIO_NOMINAL_V) * drive + bias;
        const float folded = sinf(scaled * 1.5707963f + sinf(scaled * 3.1415926f) * 0.35f);
        flat_outputs[f] = folded * MX_AUDIO_NOMINAL_V;
    }
}
