#pragma once

#include "MxPluginAPI.h"
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace mx {

struct ExternalPluginCallbacks {
    uint32_t (*create_instance)(const char* type_id, double sample_rate) = nullptr;
    void (*destroy_instance)(uint32_t ext_id) = nullptr;
    void (*reset_instance)(uint32_t ext_id) = nullptr;
    void (*set_param)(uint32_t ext_id, uint32_t param_idx, float norm) = nullptr;
    void (*process)(
        uint32_t ext_id,
        const float* flat_inputs,
        float* flat_outputs,
        uint32_t num_inputs,
        uint32_t num_outputs,
        uint32_t num_frames
    ) = nullptr;
};

struct ExternalPortDef {
    std::string id;
    std::string label;
    uint8_t direction = MX_PORT_INPUT;
    uint8_t signal_hint = MX_SIGNAL_AUDIO;
    float panel_x_mm = 0.0f;
    float panel_y_mm = 0.0f;
    float default_value = 0.0f;
};

struct ExternalParamDef {
    std::string id;
    std::string label;
    uint8_t control_kind = MX_CONTROL_DIAL;
    float min_value = 0.0f;
    float max_value = 1.0f;
    float default_value = 0.5f;
    uint32_t step_count = 0;
    float diameter_mm = 36.0f;
    float panel_x_mm = 0.0f;
    float panel_y_mm = 0.0f;
};

class ExternalPluginDescriptor {
public:
    ExternalPluginDescriptor(
        std::string type_id,
        uint16_t hp_width,
        std::vector<ExternalPortDef> ports,
        std::vector<ExternalParamDef> params,
        ExternalPluginCallbacks callbacks
    );

    const MxModuleVTable* vtable() const { return &vtable_; }
    const std::string& type_id() const { return type_id_; }

private:
    std::string type_id_;
    std::vector<std::string> owned_strings_;
    std::vector<MxPortSpec> port_specs_;
    std::vector<MxParamSpec> param_specs_;
    ExternalPluginCallbacks callbacks_;
    MxModuleVTable vtable_{};
};

} // namespace mx
