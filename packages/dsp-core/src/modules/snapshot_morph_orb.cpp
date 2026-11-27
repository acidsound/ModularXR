#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

namespace {

struct SnapshotMorphOrbState {
    float orb_x = 0.2f;
    float orb_y = 0.2f;
    float orb_z = 0.2f;
    float cv_depth = 0.35f;
    bool active = true;
};

const MxPortSpec kPorts[] = {
    {"x_cv", "X CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 14.0f, 30.0f, 0.0f},
    {"y_cv", "Y CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 50.0f, 30.0f, 0.0f},
    {"z_cv", "Z CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 86.0f, 30.0f, 0.0f},
    {"x_out", "X OUT", MX_PORT_OUTPUT, MX_SIGNAL_UNIPOLAR_CV, 14.0f, 70.0f, 0.0f},
    {"y_out", "Y OUT", MX_PORT_OUTPUT, MX_SIGNAL_UNIPOLAR_CV, 50.0f, 70.0f, 0.0f},
    {"z_out", "Z OUT", MX_PORT_OUTPUT, MX_SIGNAL_UNIPOLAR_CV, 86.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"orb_x", "MORPH X", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.2f, 0u, 36.0f, 30.0f, 178.0f},
    {"orb_y", "MORPH Y", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.2f, 0u, 36.0f, 94.0f, 178.0f},
    {"orb_z", "MORPH Z", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.2f, 0u, 36.0f, 30.0f, 114.0f},
    {"cv_depth", "CV DEPTH", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.35f, 0u, 36.0f, 94.0f, 114.0f},
    {"active", "ACTIVE", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 1.0f, 2u, 22.0f, 62.0f, 146.0f}
};

void* create_fn(double) { return new SnapshotMorphOrbState(); }
void destroy_fn(void* inst) { delete static_cast<SnapshotMorphOrbState*>(inst); }
void reset_fn(void*) {}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<SnapshotMorphOrbState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->orb_x = n; break;
        case 1: st->orb_y = n; break;
        case 2: st->orb_z = n; break;
        case 3: st->cv_depth = n; break;
        case 4: st->active = n >= 0.5f; break;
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
    auto* st = static_cast<SnapshotMorphOrbState*>(inst);
    for (int p = 0; p < 3; ++p) {
        if (output_poly) output_poly[p] = 1u;
    }
    const bool has_x = input_poly && input_poly[0] > 0;
    const bool has_y = input_poly && input_poly[1] > 0;
    const bool has_z = input_poly && input_poly[2] > 0;

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        const float x = mx::clampf(st->orb_x + (has_x ? inputs[0][base] * 0.1f * st->cv_depth : 0.0f), 0.0f, 1.0f);
        const float y = mx::clampf(st->orb_y + (has_y ? inputs[1][base] * 0.1f * st->cv_depth : 0.0f), 0.0f, 1.0f);
        const float z = mx::clampf(st->orb_z + (has_z ? inputs[2][base] * 0.1f * st->cv_depth : 0.0f), 0.0f, 1.0f);
        outputs[0][base] = x * 10.0f;
        outputs[1][base] = y * 10.0f;
        outputs[2][base] = z * 10.0f;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "SnapshotMorphOrb",
    0u,
    6u,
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
const MxModuleVTable* get_snapshot_morph_orb_vtable() { return &kVTable; }
} // namespace mx
