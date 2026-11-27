#pragma once

#include <cstdint>

namespace mx {

constexpr uint32_t MX_TELEMETRY_MAX_NODES = 32u;
constexpr uint32_t MX_TELEMETRY_MAX_PORTS = 8u;
constexpr uint32_t MX_TELEMETRY_SCOPE_SAMPLES = 256u;

struct alignas(16) MxTelemetrySnapshot {
    float rms_l;
    float rms_r;
    float peak_l;
    float peak_r;
    float bpm;
    uint32_t step_index;
    uint32_t active_nodes;
    uint32_t active_feedback_sccs;
    float port_voltages[MX_TELEMETRY_MAX_NODES * MX_TELEMETRY_MAX_PORTS];
    float scope_l[MX_TELEMETRY_SCOPE_SAMPLES];
    float scope_r[MX_TELEMETRY_SCOPE_SAMPLES];
};

} // namespace mx
