#pragma once

#include "MxPluginAPI.h"
#include "mx/dsp_utils.hpp"
#include "mx/external_plugin.hpp"
#include "mx/telemetry.hpp"

#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace mx {

constexpr uint32_t MX_MAX_BLOCK_FRAMES = 64u;
constexpr uint32_t MX_MICRO_BLOCK_FRAMES = 32u;
constexpr uint32_t MX_NUM_SNAPSHOTS = 8u;
constexpr uint32_t MX_NUM_PORTAL_BUSES = 4u;

struct ModuleNode {
    std::string id;
    std::string type_id;
    const MxModuleVTable* vtable = nullptr;
    void* instance = nullptr;

    std::array<float, 3> position{0.0f, 0.0f, 0.0f};
    std::array<float, 3> rotation{0.0f, 0.0f, 0.0f};
    std::string accent_color = "#38E8DF";
    std::string seq_serial_next_id;
    std::string seq_parallel_sync_id;
    int32_t seq_serial_next_idx = -1;
    int32_t seq_parallel_master_idx = -1;
    uint32_t seq_chain_cursor = 0;
    bool seq_chain_started = false;

    std::vector<float> param_values;
    std::vector<OnePoleSmoother> param_smoothers;

    std::vector<std::vector<float>> input_buffers;
    std::vector<std::vector<float>> output_buffers;
    std::vector<float*> input_ptrs;
    std::vector<float*> output_ptrs;
    std::vector<uint8_t> input_poly;
    std::vector<uint8_t> output_poly;
    std::vector<float> last_port_ch0;
    std::vector<std::array<float, MX_MAX_POLY_CHANNELS>> prev_sample_outputs;
    bool in_current_scc = false;
    bool scc_done_this_frame = false;
};

struct PatchCable {
    std::string id;
    std::string from_node_id;
    std::string from_port_id;
    std::string to_node_id;
    std::string to_port_id;
    std::string color = "#00C8FF";
    uint8_t poly_channels = 1;

    int32_t from_node_idx = -1;
    int32_t from_port_idx = -1;
    int32_t to_node_idx = -1;
    int32_t to_port_idx = -1;
};

struct SnapshotSlot {
    std::string name;
    struct Entry {
        std::string node_id;
        std::string param_id;
        float value = 0.0f;
    };
    std::vector<Entry> entries;
};

struct ScheduleGroup {
    std::vector<uint32_t> node_indices;
    bool is_feedback_scc = false;
};

class PatchGraph {
public:
    explicit PatchGraph(double sample_rate = 48000.0);
    ~PatchGraph();

    PatchGraph(const PatchGraph&) = delete;
    PatchGraph& operator=(const PatchGraph&) = delete;

    void register_builtin_modules();
    void register_module_vtable(const MxModuleVTable* vtable);
    bool register_external_module(
        std::string type_id,
        uint16_t hp_width,
        std::vector<ExternalPortDef> ports,
        std::vector<ExternalParamDef> params,
        ExternalPluginCallbacks callbacks
    );
    const MxModuleVTable* find_vtable(const std::string& type_id) const;

    double sample_rate() const { return sample_rate_; }
    void set_sample_rate(double sr);
    void set_bpm(float bpm) { bpm_ = clampf(bpm, 30.0f, 300.0f); }
    float bpm() const { return bpm_; }
    void set_prng_seed(uint32_t seed) { prng_seed_ = seed; }
    uint32_t prng_seed() const { return prng_seed_; }

    int32_t add_node(const std::string& id, const std::string& type_id);
    bool remove_node(const std::string& id);
    int32_t find_node_index(const std::string& id) const;
    const std::vector<ModuleNode>& nodes() const { return nodes_; }
    std::vector<ModuleNode>& mutable_nodes() { return nodes_; }

    bool connect(
        const std::string& cable_id,
        const std::string& from_node_id,
        const std::string& from_port_id,
        const std::string& to_node_id,
        const std::string& to_port_id,
        uint8_t poly_channels = 1,
        const std::string& color = "#00C8FF"
    );
    bool disconnect(const std::string& cable_id);
    const std::vector<PatchCable>& cables() const { return cables_; }

    bool set_param(const std::string& node_id, const std::string& param_id, float normalized, bool immediate = false);
    bool set_param_by_index(uint32_t node_idx, uint32_t param_idx, float normalized, bool immediate = false);
    float get_param(const std::string& node_id, const std::string& param_id) const;

    void set_master_output(const std::string& node_id, const std::string& port_l, const std::string& port_r);
    bool load_oneshot_sample(const std::string& node_id, const float* samples, uint32_t length);
    bool load_oneshot_sample_slot(
        const std::string& node_id,
        uint32_t slot_idx,
        uint32_t total_slots,
        const float* samples,
        uint32_t length
    );
    bool clear_oneshot_sample(const std::string& node_id);
    bool set_seq_cell(uint32_t node_idx, uint32_t row, uint32_t step, uint8_t state);
    bool set_seq_cell_by_id(const std::string& node_id, uint32_t row, uint32_t step, uint8_t state);
    bool set_seq_link(const std::string& from_node_id, const std::string& to_node_id, int mode);

    void capture_snapshot(uint32_t slot_idx, const std::string& name);
    void morph_snapshots_1d(float t);
    void morph_snapshots_3d(float x, float y, float z);
    const std::array<SnapshotSlot, MX_NUM_SNAPSHOTS>& snapshots() const { return snapshots_; }
    std::array<SnapshotSlot, MX_NUM_SNAPSHOTS>& mutable_snapshots() { return snapshots_; }

    void rebuild_schedule();
    const std::vector<ScheduleGroup>& schedule_groups() const { return schedule_; }
    uint32_t feedback_scc_count() const { return feedback_scc_count_; }

    void process_quantum(float* out_l, float* out_r, uint32_t num_frames, MxTelemetrySnapshot* telemetry = nullptr);

    void clear();
    std::string to_mxr_json(const std::string& title = "ModularXR Studio Stage") const;
    bool from_mxr_json(const std::string& json);

private:
    static int32_t find_port_index(const MxModuleVTable* vt, const std::string& port_id, uint8_t direction);
    static int32_t find_param_index(const MxModuleVTable* vt, const std::string& param_id);
    void process_group(const ScheduleGroup& group, uint32_t chunk_frames, bool feedback);
    void gather_inputs_for_node(uint32_t node_idx, uint32_t frames, bool feedback_scc, uint32_t frame_offset);
    void commit_outputs_for_node(uint32_t node_idx, uint32_t frames);

    double sample_rate_ = 48000.0;
    float bpm_ = 124.0f;
    uint32_t prng_seed_ = 1337u;
    uint64_t sample_offset_ = 0;

    std::vector<const MxModuleVTable*> registry_;
    std::vector<std::unique_ptr<ExternalPluginDescriptor>> external_descriptors_;
    std::vector<ModuleNode> nodes_;
    std::vector<PatchCable> cables_;
    std::vector<ScheduleGroup> schedule_;
    std::vector<std::vector<uint32_t>> incoming_cables_by_node_;
    uint32_t feedback_scc_count_ = 0;

    std::string master_node_id_ = "vca_1";
    std::string master_port_l_ = "mix_out";
    std::string master_port_r_ = "mix_out";
    int32_t master_node_idx_ = -1;
    int32_t master_port_l_idx_ = -1;
    int32_t master_port_r_idx_ = -1;

    std::vector<float> portal_bus_buffers_;
    std::array<uint8_t, MX_NUM_PORTAL_BUSES> portal_bus_poly_{1, 1, 1, 1};

    std::array<SnapshotSlot, MX_NUM_SNAPSHOTS> snapshots_{};
    float env_peak_l_ = 0.0f;
    float env_peak_r_ = 0.0f;
    uint32_t scope_write_idx_ = 0;
    std::array<float, MX_TELEMETRY_SCOPE_SAMPLES> scope_ring_l_{};
    std::array<float, MX_TELEMETRY_SCOPE_SAMPLES> scope_ring_r_{};
};

} // namespace mx
