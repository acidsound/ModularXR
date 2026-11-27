#ifndef MX_PLUGIN_API_H
#define MX_PLUGIN_API_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define MX_ABI_VERSION 1u
#define MX_MAX_POLY_CHANNELS 16u
#define MX_SIMD_LANES 4u

#define MX_AUDIO_NOMINAL_V 5.0f
#define MX_HEADROOM_CLIP_V 12.0f
#define MX_C4_HZ 261.625565f
#define MX_GATE_HIGH_V 2.0f
#define MX_GATE_LOW_V 0.5f
#define MX_TRIGGER_PULSE_SEC 0.001f

typedef enum MxPortDirection {
    MX_PORT_INPUT = 0,
    MX_PORT_OUTPUT = 1
} MxPortDirection;

typedef enum MxSignalHint {
    MX_SIGNAL_AUDIO = 0,
    MX_SIGNAL_PITCH_1VOCT = 1,
    MX_SIGNAL_BIPOLAR_CV = 2,
    MX_SIGNAL_UNIPOLAR_CV = 3,
    MX_SIGNAL_GATE_TRIGGER = 4,
    MX_SIGNAL_VISUAL_CV = 5
} MxSignalHint;

typedef enum MxParamControlKind {
    MX_CONTROL_DIAL = 0,
    MX_CONTROL_FADER = 1,
    MX_CONTROL_LED_BUTTON = 2
} MxParamControlKind;

typedef struct MxPortSpec {
    const char* id;
    const char* label;
    uint8_t direction;
    uint8_t signal_hint;
    float panel_x_mm;
    float panel_y_mm;
    float default_value;
} MxPortSpec;

typedef struct MxParamSpec {
    const char* id;
    const char* label;
    uint8_t control_kind;
    float min_value;
    float max_value;
    float default_value;
    uint32_t step_count;
    float diameter_mm;
    float panel_x_mm;
    float panel_y_mm;
} MxParamSpec;

typedef struct MxProcessContext {
    double sample_rate;
    uint64_t sample_offset;
    float bpm;
    uint32_t prng_seed;
    float* portal_buses;
    uint8_t* portal_poly;
} MxProcessContext;

/**
 * Pure C ABI vtable for both built-in C++20 core modules and dynamic .wasm plugins.
 * Port buffers have shape [port_idx][frame * MX_MAX_POLY_CHANNELS + channel].
 */
typedef struct MxModuleVTable {
    uint32_t abi_version;
    const char* module_type_id;
    uint16_t hp_width;
    uint32_t port_count;
    const MxPortSpec* ports;
    uint32_t param_count;
    const MxParamSpec* params;

    void* (*create)(double sample_rate);
    void (*destroy)(void* instance);
    void (*reset)(void* instance);
    void (*set_param)(void* instance, uint32_t param_idx, float normalized_value);
    void (*process)(
        void* instance,
        const float* const* inputs,
        float* const* outputs,
        const uint8_t* input_poly_channels,
        uint8_t* output_poly_channels,
        uint32_t num_frames,
        const MxProcessContext* ctx
    );
} MxModuleVTable;

typedef const MxModuleVTable* (*MxGetPluginVTableFn)(void);

/*
 * Standalone .wasm plugin flat C ABI exports (portable across WebAssembly AudioWorklet & Quest 3 WAMR):
 *   uint32_t mx_plugin_abi_version(void);
 *   void*    mx_plugin_create(double sample_rate);
 *   void     mx_plugin_destroy(void* instance);
 *   void     mx_plugin_reset(void* instance);
 *   void     mx_plugin_set_param(void* instance, uint32_t param_idx, float normalized_value);
 *   void     mx_plugin_process(void* instance, const float* flat_inputs, float* flat_outputs,
 *                              uint32_t num_inputs, uint32_t num_outputs, uint32_t num_frames);
 * Where flat_inputs / flat_outputs pack [port_idx * num_frames + frame] in Volts (+/-5V audio).
 */
typedef uint32_t (*MxWasmPluginAbiVersionFn)(void);
typedef void* (*MxWasmPluginCreateFn)(double sample_rate);
typedef void (*MxWasmPluginDestroyFn)(void* instance);
typedef void (*MxWasmPluginResetFn)(void* instance);
typedef void (*MxWasmPluginSetParamFn)(void* instance, uint32_t param_idx, float normalized_value);
typedef void (*MxWasmPluginProcessFn)(
    void* instance,
    const float* flat_inputs,
    float* flat_outputs,
    uint32_t num_inputs,
    uint32_t num_outputs,
    uint32_t num_frames
);

#ifdef __cplusplus
}
#endif

#endif /* MX_PLUGIN_API_H */
