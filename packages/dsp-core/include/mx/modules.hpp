#pragma once

#include "MxPluginAPI.h"
#include <cstdint>

namespace mx {

// Pack A — Core Eurorack Modules (12) + MatrixSeq16x4
const MxModuleVTable* get_master_clock_divider_vtable();
const MxModuleVTable* get_step_euclidean_seq_vtable();
const MxModuleVTable* get_matrix_seq_16x4_vtable();
const MxModuleVTable* get_cv_quantizer_vtable();
const MxModuleVTable* get_wavetable_vco_vtable();
const MxModuleVTable* get_multimode_ladder_filter_vtable();
const MxModuleVTable* get_dual_vca_vtable();
const MxModuleVTable* get_envelope_adsr_vtable();
const MxModuleVTable* get_wavetable_vclfo_vtable();
const MxModuleVTable* get_noise_sample_hold_vtable();
const MxModuleVTable* get_matrix_mixer_vtable();
const MxModuleVTable* get_oneshot_sampler_vtable();
const MxModuleVTable* get_stereo_delay_reverb_vtable();

// Pack B — XR Spatial Gesture Instruments (3)
const MxModuleVTable* get_air_ribbon_theremin_vtable();
const MxModuleVTable* get_snapshot_morph_orb_vtable();
const MxModuleVTable* get_spatial_perc_pads_vtable();

// Pack C — Stage Routing, Spatial Audio & Speakers (3)
const MxModuleVTable* get_portal_bus_vtable();
const MxModuleVTable* get_spatial_panner_3d_vtable();
const MxModuleVTable* get_monitor_speaker_3d_vtable();

// Direct runtime helpers
void oneshot_sampler_load_pcm(void* instance, const float* samples, uint32_t length);
void oneshot_sampler_load_pcm_slot(
    void* instance,
    uint32_t slot_idx,
    uint32_t total_slots,
    const float* samples,
    uint32_t length
);
void oneshot_sampler_clear_pcm(void* instance);

void matrix_seq_set_cell(void* instance, uint32_t row, uint32_t step, uint8_t state);
uint8_t matrix_seq_get_cell(const void* instance, uint32_t row, uint32_t step);
void matrix_seq_set_note(void* instance, uint32_t step, float voct);
void matrix_seq_force_step(void* instance, int32_t step_or_idle);
uint32_t matrix_seq_consume_ticks(void* instance);
bool matrix_seq_is_running(const void* instance);

} // namespace mx
