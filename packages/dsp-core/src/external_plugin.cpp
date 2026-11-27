#include "mx/external_plugin.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <array>
#include <utility>
#include <vector>

namespace mx {

namespace {
struct ExternalInstance {
    ExternalPluginCallbacks callbacks;
    uint32_t ext_id = 0;
    uint32_t num_inputs = 0;
    uint32_t num_outputs = 0;
    std::vector<float> flat_inputs;
    std::vector<float> flat_outputs;
};

void* ext_create(const ExternalPluginCallbacks& cb, const char* type_id, uint32_t n_in, uint32_t n_out, double sr) {
    auto* inst = new ExternalInstance();
    inst->callbacks = cb;
    inst->num_inputs = n_in;
    inst->num_outputs = n_out;
    inst->flat_inputs.resize(std::max<uint32_t>(1u, n_in) * 64u, 0.0f);
    inst->flat_outputs.resize(std::max<uint32_t>(1u, n_out) * 64u, 0.0f);
    if (cb.create_instance) {
        inst->ext_id = cb.create_instance(type_id, sr);
    }
    return inst;
}
} // namespace

// Keep per-registration trampolines indexed cleanly up to 64 dynamic plugin types per graph
namespace {
constexpr uint32_t MAX_EXT_TYPES = 64u;

struct ExtRegistrySlot {
    bool used = false;
    ExternalPluginCallbacks callbacks{};
    std::string type_id;
    uint32_t num_inputs = 0;
    uint32_t num_outputs = 0;
};

ExtRegistrySlot g_slots[MAX_EXT_TYPES]{};

template <uint32_t SLOT>
void* create_slot(double sr) {
    const auto& s = g_slots[SLOT];
    return ext_create(s.callbacks, s.type_id.c_str(), s.num_inputs, s.num_outputs, sr);
}

void destroy_slot(void* instance) {
    auto* inst = static_cast<ExternalInstance*>(instance);
    if (!inst) return;
    if (inst->callbacks.destroy_instance && inst->ext_id) {
        inst->callbacks.destroy_instance(inst->ext_id);
    }
    delete inst;
}

void reset_slot(void* instance) {
    auto* inst = static_cast<ExternalInstance*>(instance);
    if (inst && inst->callbacks.reset_instance && inst->ext_id) {
        inst->callbacks.reset_instance(inst->ext_id);
    }
}

void set_param_slot(void* instance, uint32_t param_idx, float norm) {
    auto* inst = static_cast<ExternalInstance*>(instance);
    if (inst && inst->callbacks.set_param && inst->ext_id) {
        inst->callbacks.set_param(inst->ext_id, param_idx, norm);
    }
}

void process_slot(
    void* instance,
    const float* const* inputs,
    float* const* outputs,
    const uint8_t* input_poly,
    uint8_t* output_poly,
    uint32_t num_frames,
    const MxProcessContext*
) {
    auto* inst = static_cast<ExternalInstance*>(instance);
    if (!inst) return;
    const uint32_t n_in = inst->num_inputs;
    const uint32_t n_out = inst->num_outputs;

    if (inst->flat_inputs.size() < std::max<uint32_t>(1u, n_in) * num_frames) {
        inst->flat_inputs.resize(std::max<uint32_t>(1u, n_in) * num_frames, 0.0f);
    }
    if (inst->flat_outputs.size() < std::max<uint32_t>(1u, n_out) * num_frames) {
        inst->flat_outputs.resize(std::max<uint32_t>(1u, n_out) * num_frames, 0.0f);
    }

    for (uint32_t p = 0; p < n_in; ++p) {
        float* dst = inst->flat_inputs.data() + p * num_frames;
        const float* src = inputs[p];
        const bool connected = input_poly && input_poly[p] > 0;
        for (uint32_t f = 0; f < num_frames; ++f) {
            dst[f] = connected ? src[f * MX_MAX_POLY_CHANNELS] : 0.0f;
        }
    }

    if (inst->callbacks.process && inst->ext_id) {
        inst->callbacks.process(
            inst->ext_id,
            inst->flat_inputs.data(),
            inst->flat_outputs.data(),
            n_in,
            n_out,
            num_frames
        );
    }

    for (uint32_t p = 0; p < n_out; ++p) {
        if (output_poly) output_poly[p] = 1u;
        const float* src = inst->flat_outputs.data() + p * num_frames;
        float* dst = outputs[p];
        for (uint32_t f = 0; f < num_frames; ++f) {
            dst[f * MX_MAX_POLY_CHANNELS] = sanitize_float(src[f]);
            for (uint32_t ch = 1; ch < MX_MAX_POLY_CHANNELS; ++ch) {
                dst[f * MX_MAX_POLY_CHANNELS + ch] = 0.0f;
            }
        }
    }
}

using CreateFn = void* (*)(double);

template <uint32_t... Is>
constexpr auto make_create_table(std::integer_sequence<uint32_t, Is...>) {
    return std::array<CreateFn, sizeof...(Is)>{(&create_slot<Is>)...};
}

constexpr auto kCreateTable = make_create_table(std::make_integer_sequence<uint32_t, MAX_EXT_TYPES>{});
} // namespace

ExternalPluginDescriptor::ExternalPluginDescriptor(
    std::string type_id,
    uint16_t hp_width,
    std::vector<ExternalPortDef> ports,
    std::vector<ExternalParamDef> params,
    ExternalPluginCallbacks callbacks
)
    : type_id_(std::move(type_id)), callbacks_(callbacks) {
    owned_strings_.reserve(ports.size() * 2 + params.size() * 2 + 1);
    owned_strings_.push_back(type_id_);
    const char* c_type = owned_strings_.back().c_str();

    uint32_t n_in = 0;
    uint32_t n_out = 0;
    port_specs_.reserve(ports.size());
    for (const auto& pt : ports) {
        owned_strings_.push_back(pt.id);
        const char* pid = owned_strings_.back().c_str();
        owned_strings_.push_back(pt.label);
        const char* plbl = owned_strings_.back().c_str();
        port_specs_.push_back({
            pid,
            plbl,
            pt.direction,
            pt.signal_hint,
            pt.panel_x_mm,
            pt.panel_y_mm,
            pt.default_value
        });
        if (pt.direction == MX_PORT_INPUT) n_in++;
        else n_out++;
    }

    param_specs_.reserve(params.size());
    for (const auto& pr : params) {
        owned_strings_.push_back(pr.id);
        const char* pid = owned_strings_.back().c_str();
        owned_strings_.push_back(pr.label);
        const char* plbl = owned_strings_.back().c_str();
        param_specs_.push_back({
            pid,
            plbl,
            pr.control_kind,
            pr.min_value,
            pr.max_value,
            pr.default_value,
            pr.step_count,
            pr.diameter_mm,
            pr.panel_x_mm,
            pr.panel_y_mm
        });
    }

    uint32_t slot = 0;
    for (uint32_t i = 0; i < MAX_EXT_TYPES; ++i) {
        if (!g_slots[i].used || g_slots[i].type_id == type_id_) {
            slot = i;
            break;
        }
    }
    g_slots[slot].used = true;
    g_slots[slot].callbacks = callbacks_;
    g_slots[slot].type_id = type_id_;
    g_slots[slot].num_inputs = n_in;
    g_slots[slot].num_outputs = n_out;

    vtable_.abi_version = MX_ABI_VERSION;
    vtable_.module_type_id = c_type;
    vtable_.hp_width = hp_width;
    vtable_.port_count = static_cast<uint32_t>(port_specs_.size());
    vtable_.ports = port_specs_.data();
    vtable_.param_count = static_cast<uint32_t>(param_specs_.size());
    vtable_.params = param_specs_.data();
    vtable_.create = kCreateTable[slot];
    vtable_.destroy = destroy_slot;
    vtable_.reset = reset_slot;
    vtable_.set_param = set_param_slot;
    vtable_.process = process_slot;
}

} // namespace mx
