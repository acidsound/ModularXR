#include "mx/external_plugin.hpp"
#include "mx/graph.hpp"
#include "mx/telemetry.hpp"

#include <cctype>
#include <cstdlib>
#include <cstring>
#include <sstream>
#include <string>
#include <vector>

#define MX_WASM_EXPORT(name) __attribute__((export_name(name)))
#define MX_WASM_IMPORT(name) __attribute__((import_module("env"), import_name(name)))

extern "C" {
MX_WASM_IMPORT("mx_host_ext_create")
uint32_t mx_host_ext_create(const char* type_id, double sample_rate);

MX_WASM_IMPORT("mx_host_ext_destroy")
void mx_host_ext_destroy(uint32_t ext_id);

MX_WASM_IMPORT("mx_host_ext_reset")
void mx_host_ext_reset(uint32_t ext_id);

MX_WASM_IMPORT("mx_host_ext_set_param")
void mx_host_ext_set_param(uint32_t ext_id, uint32_t param_idx, float norm);

MX_WASM_IMPORT("mx_host_ext_process")
void mx_host_ext_process(
    uint32_t ext_id,
    const float* flat_inputs,
    float* flat_outputs,
    uint32_t num_inputs,
    uint32_t num_outputs,
    uint32_t num_frames
);
}

namespace {
std::string g_last_json_export;
mx::MxTelemetrySnapshot g_telemetry{};

std::vector<std::string> split_csv(const std::string& s, char delim) {
    std::vector<std::string> out;
    std::stringstream ss(s);
    std::string item;
    while (std::getline(ss, item, delim)) {
        if (!item.empty()) out.push_back(item);
    }
    return out;
}
} // namespace

extern "C" {

MX_WASM_EXPORT("mx_alloc")
void* mx_alloc(uint32_t bytes) {
    return std::malloc(bytes ? bytes : 1u);
}

MX_WASM_EXPORT("mx_free")
void mx_free(void* ptr) {
    std::free(ptr);
}

MX_WASM_EXPORT("mx_graph_create")
mx::PatchGraph* mx_graph_create(double sample_rate) {
    return new mx::PatchGraph(sample_rate);
}

MX_WASM_EXPORT("mx_graph_destroy")
void mx_graph_destroy(mx::PatchGraph* graph) {
    delete graph;
}

MX_WASM_EXPORT("mx_graph_load_mxr")
int32_t mx_graph_load_mxr(mx::PatchGraph* graph, const char* json_ptr, uint32_t json_len) {
    if (!graph || !json_ptr || json_len == 0) return 0;
    std::string txt(json_ptr, json_len);
    return graph->from_mxr_json(txt) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_export_mxr")
const char* mx_graph_export_mxr(mx::PatchGraph* graph, uint32_t* out_len) {
    if (!graph) return nullptr;
    g_last_json_export = graph->to_mxr_json("ModularXR Patch");
    if (out_len) *out_len = static_cast<uint32_t>(g_last_json_export.size());
    return g_last_json_export.c_str();
}

/*
 * Compact descriptor string format to register external WASM/FAUST modules:
 *   port_spec: "id:dir(0/1):hint(0..5);..."
 *   param_spec: "id:kind(0..2):default;..."
 */
MX_WASM_EXPORT("mx_graph_register_ext_module")
int32_t mx_graph_register_ext_module(
    mx::PatchGraph* graph,
    const char* type_id,
    uint32_t hp_width,
    const char* port_spec_csv,
    const char* param_spec_csv
) {
    if (!graph || !type_id) return 0;
    std::vector<mx::ExternalPortDef> ports;
    if (port_spec_csv) {
        for (const auto& entry : split_csv(port_spec_csv, ';')) {
            const auto parts = split_csv(entry, ':');
            if (parts.size() >= 2) {
                mx::ExternalPortDef pd;
                pd.id = parts[0];
                pd.label = parts[0];
                pd.direction = static_cast<uint8_t>(std::atoi(parts[1].c_str()));
                pd.signal_hint = parts.size() >= 3 ? static_cast<uint8_t>(std::atoi(parts[2].c_str())) : MX_SIGNAL_AUDIO;
                ports.push_back(std::move(pd));
            }
        }
    }
    std::vector<mx::ExternalParamDef> params;
    if (param_spec_csv) {
        for (const auto& entry : split_csv(param_spec_csv, ';')) {
            const auto parts = split_csv(entry, ':');
            if (parts.size() >= 2) {
                mx::ExternalParamDef pr;
                pr.id = parts[0];
                pr.label = parts[0];
                pr.control_kind = static_cast<uint8_t>(std::atoi(parts[1].c_str()));
                pr.default_value = parts.size() >= 3 ? static_cast<float>(std::atof(parts[2].c_str())) : 0.5f;
                params.push_back(std::move(pr));
            }
        }
    }

    mx::ExternalPluginCallbacks cb{
        mx_host_ext_create,
        mx_host_ext_destroy,
        mx_host_ext_reset,
        mx_host_ext_set_param,
        mx_host_ext_process
    };

    return graph->register_external_module(type_id, static_cast<uint16_t>(hp_width), std::move(ports), std::move(params), cb) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_add_node")
int32_t mx_graph_add_node(mx::PatchGraph* graph, const char* id, const char* type_id) {
    if (!graph || !id || !type_id) return -1;
    return graph->add_node(id, type_id);
}

MX_WASM_EXPORT("mx_graph_remove_node")
int32_t mx_graph_remove_node(mx::PatchGraph* graph, const char* id) {
    if (!graph || !id) return 0;
    return graph->remove_node(id) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_set_master_output")
void mx_graph_set_master_output(mx::PatchGraph* graph, const char* node_id, const char* port_l, const char* port_r) {
    if (!graph || !node_id || !port_l || !port_r) return;
    graph->set_master_output(node_id, port_l, port_r);
}

MX_WASM_EXPORT("mx_graph_connect")
int32_t mx_graph_connect(
    mx::PatchGraph* graph,
    const char* cable_id,
    const char* from_node,
    const char* from_port,
    const char* to_node,
    const char* to_port,
    uint32_t poly_channels
) {
    if (!graph || !cable_id || !from_node || !from_port || !to_node || !to_port) return 0;
    return graph->connect(cable_id, from_node, from_port, to_node, to_port, static_cast<uint8_t>(poly_channels)) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_disconnect")
int32_t mx_graph_disconnect(mx::PatchGraph* graph, const char* cable_id) {
    if (!graph || !cable_id) return 0;
    return graph->disconnect(cable_id) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_set_param")
int32_t mx_graph_set_param(mx::PatchGraph* graph, uint32_t node_idx, uint32_t param_idx, float norm, int32_t immediate) {
    if (!graph) return 0;
    return graph->set_param_by_index(node_idx, param_idx, norm, immediate != 0) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_set_param_by_id")
int32_t mx_graph_set_param_by_id(mx::PatchGraph* graph, const char* node_id, const char* param_id, float norm, int32_t immediate) {
    if (!graph || !node_id || !param_id) return 0;
    return graph->set_param(node_id, param_id, norm, immediate != 0) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_load_sample")
int32_t mx_graph_load_sample(mx::PatchGraph* graph, const char* node_id, const float* pcm_ptr, uint32_t length) {
    if (!graph || !node_id || !pcm_ptr || length == 0u) return 0;
    return graph->load_oneshot_sample(node_id, pcm_ptr, length) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_load_sample_slot")
int32_t mx_graph_load_sample_slot(
    mx::PatchGraph* graph,
    const char* node_id,
    uint32_t slot_idx,
    uint32_t total_slots,
    const float* pcm_ptr,
    uint32_t length
) {
    if (!graph || !node_id) return 0;
    return graph->load_oneshot_sample_slot(node_id, slot_idx, total_slots, pcm_ptr, length) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_clear_sample")
int32_t mx_graph_clear_sample(mx::PatchGraph* graph, const char* node_id) {
    if (!graph || !node_id) return 0;
    return graph->clear_oneshot_sample(node_id) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_set_seq_cell")
int32_t mx_graph_set_seq_cell(mx::PatchGraph* graph, uint32_t node_idx, uint32_t row, uint32_t step, uint32_t state) {
    if (!graph) return 0;
    return graph->set_seq_cell(node_idx, row, step, static_cast<uint8_t>(state)) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_set_seq_link")
int32_t mx_graph_set_seq_link(mx::PatchGraph* graph, const char* from_node, const char* to_node, int32_t mode) {
    if (!graph || !from_node) return 0;
    return graph->set_seq_link(from_node, to_node ? to_node : "", mode) ? 1 : 0;
}

MX_WASM_EXPORT("mx_graph_morph_1d")
void mx_graph_morph_1d(mx::PatchGraph* graph, float t) {
    if (graph) graph->morph_snapshots_1d(t);
}

MX_WASM_EXPORT("mx_graph_morph_3d")
void mx_graph_morph_3d(mx::PatchGraph* graph, float x, float y, float z) {
    if (graph) graph->morph_snapshots_3d(x, y, z);
}

MX_WASM_EXPORT("mx_graph_feedback_scc_count")
uint32_t mx_graph_feedback_scc_count(mx::PatchGraph* graph) {
    return graph ? graph->feedback_scc_count() : 0u;
}

MX_WASM_EXPORT("mx_graph_process")
void mx_graph_process(mx::PatchGraph* graph, float* out_l, float* out_r, uint32_t num_frames) {
    if (!graph || !out_l || !out_r) return;
    graph->process_quantum(out_l, out_r, num_frames, &g_telemetry);
}

MX_WASM_EXPORT("mx_get_telemetry_ptr")
const mx::MxTelemetrySnapshot* mx_get_telemetry_ptr(void) {
    return &g_telemetry;
}

MX_WASM_EXPORT("mx_get_telemetry_bytes")
uint32_t mx_get_telemetry_bytes(void) {
    return static_cast<uint32_t>(sizeof(mx::MxTelemetrySnapshot));
}

} // extern "C"
