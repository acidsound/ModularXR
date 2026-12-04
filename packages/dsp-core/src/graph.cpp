#include "mx/graph.hpp"
#include "mx/modules.hpp"
#include "mx/mxr_json.hpp"
#include "mx/simd.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <stack>

namespace mx {

PatchGraph::PatchGraph(double sample_rate)
    : sample_rate_(sample_rate > 1000.0 ? sample_rate : 48000.0) {
    portal_bus_buffers_.assign(MX_NUM_PORTAL_BUSES * MX_MAX_BLOCK_FRAMES * MX_MAX_POLY_CHANNELS, 0.0f);
    register_builtin_modules();
    for (uint32_t i = 0; i < MX_NUM_SNAPSHOTS; ++i) {
        snapshots_[i].name = "SLOT " + std::to_string(i + 1);
    }
}

PatchGraph::~PatchGraph() {
    clear();
}

void PatchGraph::register_builtin_modules() {
    register_module_vtable(get_master_clock_divider_vtable());
    register_module_vtable(get_step_euclidean_seq_vtable());
    register_module_vtable(get_matrix_seq_16x4_vtable());
    register_module_vtable(get_cv_quantizer_vtable());
    register_module_vtable(get_wavetable_vco_vtable());
    register_module_vtable(get_multimode_ladder_filter_vtable());
    register_module_vtable(get_dual_vca_vtable());
    register_module_vtable(get_envelope_adsr_vtable());
    register_module_vtable(get_wavetable_vclfo_vtable());
    register_module_vtable(get_noise_sample_hold_vtable());
    register_module_vtable(get_matrix_mixer_vtable());
    register_module_vtable(get_oneshot_sampler_vtable());
    register_module_vtable(get_stereo_delay_reverb_vtable());
    register_module_vtable(get_air_ribbon_theremin_vtable());
    register_module_vtable(get_snapshot_morph_orb_vtable());
    register_module_vtable(get_spatial_perc_pads_vtable());
    register_module_vtable(get_portal_bus_vtable());
    register_module_vtable(get_spatial_panner_3d_vtable());
    register_module_vtable(get_monitor_speaker_3d_vtable());
}

void PatchGraph::register_module_vtable(const MxModuleVTable* vtable) {
    if (!vtable || !vtable->module_type_id) return;
    for (auto*& existing : registry_) {
        if (std::string(existing->module_type_id) == vtable->module_type_id) {
            existing = vtable;
            return;
        }
    }
    registry_.push_back(vtable);
}

bool PatchGraph::register_external_module(
    std::string type_id,
    uint16_t hp_width,
    std::vector<ExternalPortDef> ports,
    std::vector<ExternalParamDef> params,
    ExternalPluginCallbacks callbacks
) {
    if (type_id.empty()) return false;
    auto desc = std::make_unique<ExternalPluginDescriptor>(
        std::move(type_id), hp_width, std::move(ports), std::move(params), callbacks);
    const MxModuleVTable* vt = desc->vtable();
    external_descriptors_.push_back(std::move(desc));
    register_module_vtable(vt);
    return true;
}

const MxModuleVTable* PatchGraph::find_vtable(const std::string& type_id) const {
    for (const auto* vt : registry_) {
        if (std::string(vt->module_type_id) == type_id) return vt;
    }
    return nullptr;
}

void PatchGraph::set_sample_rate(double sr) {
    if (sr <= 1000.0 || sr == sample_rate_) return;
    sample_rate_ = sr;
    for (auto& n : nodes_) {
        if (n.instance && n.vtable) {
            n.vtable->destroy(n.instance);
            n.instance = n.vtable->create(sample_rate_);
            for (uint32_t p = 0; p < n.param_values.size(); ++p) {
                n.param_smoothers[p].set_time_ms(6.0f, sample_rate_);
                n.vtable->set_param(n.instance, p, n.param_values[p]);
            }
        }
    }
}

void PatchGraph::clear() {
    for (auto& n : nodes_) {
        if (n.instance && n.vtable) {
            n.vtable->destroy(n.instance);
            n.instance = nullptr;
        }
    }
    nodes_.clear();
    cables_.clear();
    schedule_.clear();
    incoming_cables_by_node_.clear();
    feedback_scc_count_ = 0;
    master_node_idx_ = -1;
    master_port_l_idx_ = -1;
    master_port_r_idx_ = -1;
    std::fill(portal_bus_buffers_.begin(), portal_bus_buffers_.end(), 0.0f);
    portal_bus_poly_.fill(1u);
    for (auto& s : snapshots_) s.entries.clear();
    scope_ring_l_.fill(0.0f);
    scope_ring_r_.fill(0.0f);
    env_peak_l_ = 0.0f;
    env_peak_r_ = 0.0f;
}

int32_t PatchGraph::find_node_index(const std::string& id) const {
    for (size_t i = 0; i < nodes_.size(); ++i) {
        if (nodes_[i].id == id) return static_cast<int32_t>(i);
    }
    return -1;
}

int32_t PatchGraph::find_port_index(const MxModuleVTable* vt, const std::string& port_id, uint8_t direction) {
    if (!vt) return -1;
    int32_t dir_idx = 0;
    for (uint32_t i = 0; i < vt->port_count; ++i) {
        if (vt->ports[i].direction == direction) {
            if (port_id == vt->ports[i].id) return dir_idx;
            dir_idx++;
        }
    }
    return -1;
}

int32_t PatchGraph::find_param_index(const MxModuleVTable* vt, const std::string& param_id) {
    if (!vt) return -1;
    for (uint32_t i = 0; i < vt->param_count; ++i) {
        if (param_id == vt->params[i].id) return static_cast<int32_t>(i);
    }
    return -1;
}

int32_t PatchGraph::add_node(const std::string& id, const std::string& type_id) {
    if (find_node_index(id) >= 0) return -1;
    const MxModuleVTable* vt = find_vtable(type_id);
    if (!vt) return -1;

    ModuleNode node;
    node.id = id;
    node.type_id = type_id;
    node.vtable = vt;
    node.instance = vt->create(sample_rate_);

    uint32_t num_in = 0;
    uint32_t num_out = 0;
    for (uint32_t i = 0; i < vt->port_count; ++i) {
        if (vt->ports[i].direction == MX_PORT_INPUT) num_in++;
        else num_out++;
    }

    node.input_buffers.resize(num_in, std::vector<float>(MX_MAX_BLOCK_FRAMES * MX_MAX_POLY_CHANNELS, 0.0f));
    node.output_buffers.resize(num_out, std::vector<float>(MX_MAX_BLOCK_FRAMES * MX_MAX_POLY_CHANNELS, 0.0f));
    node.input_ptrs.resize(num_in, nullptr);
    node.output_ptrs.resize(num_out, nullptr);
    node.input_poly.assign(num_in, 0u);
    node.output_poly.assign(num_out, 1u);
    node.last_port_ch0.assign(vt->port_count, 0.0f);
    node.prev_sample_outputs.assign(num_out, std::array<float, MX_MAX_POLY_CHANNELS>{});

    node.param_values.resize(vt->param_count, 0.0f);
    node.param_smoothers.resize(vt->param_count);
    for (uint32_t p = 0; p < vt->param_count; ++p) {
        const float def = clampf(vt->params[p].default_value, 0.0f, 1.0f);
        node.param_values[p] = def;
        node.param_smoothers[p].set_time_ms(6.0f, sample_rate_);
        node.param_smoothers[p].snap(def);
        vt->set_param(node.instance, p, def);
    }

    nodes_.push_back(std::move(node));
    rebuild_schedule();
    return static_cast<int32_t>(nodes_.size() - 1);
}

bool PatchGraph::remove_node(const std::string& id) {
    const int32_t idx = find_node_index(id);
    if (idx < 0) return false;
    cables_.erase(
        std::remove_if(cables_.begin(), cables_.end(), [&](const PatchCable& c) {
            return c.from_node_id == id || c.to_node_id == id;
        }),
        cables_.end()
    );
    if (nodes_[idx].instance && nodes_[idx].vtable) {
        nodes_[idx].vtable->destroy(nodes_[idx].instance);
    }
    nodes_.erase(nodes_.begin() + idx);
    rebuild_schedule();
    return true;
}

bool PatchGraph::connect(
    const std::string& cable_id,
    const std::string& from_node_id,
    const std::string& from_port_id,
    const std::string& to_node_id,
    const std::string& to_port_id,
    uint8_t poly_channels,
    const std::string& color
) {
    const int32_t fn = find_node_index(from_node_id);
    const int32_t tn = find_node_index(to_node_id);
    if (fn < 0 || tn < 0) return false;
    if (find_port_index(nodes_[fn].vtable, from_port_id, MX_PORT_OUTPUT) < 0) return false;
    if (find_port_index(nodes_[tn].vtable, to_port_id, MX_PORT_INPUT) < 0) return false;

    for (auto& existing : cables_) {
        if (existing.id == cable_id) {
            existing.from_node_id = from_node_id;
            existing.from_port_id = from_port_id;
            existing.to_node_id = to_node_id;
            existing.to_port_id = to_port_id;
            existing.poly_channels = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS, poly_channels));
            existing.color = color;
            rebuild_schedule();
            return true;
        }
    }

    PatchCable cable;
    cable.id = cable_id;
    cable.from_node_id = from_node_id;
    cable.from_port_id = from_port_id;
    cable.to_node_id = to_node_id;
    cable.to_port_id = to_port_id;
    cable.poly_channels = std::max<uint8_t>(1u, std::min<uint8_t>(MX_MAX_POLY_CHANNELS, poly_channels));
    cable.color = color;
    cables_.push_back(std::move(cable));
    rebuild_schedule();
    return true;
}

bool PatchGraph::disconnect(const std::string& cable_id) {
    const size_t before = cables_.size();
    cables_.erase(
        std::remove_if(cables_.begin(), cables_.end(), [&](const PatchCable& c) {
            return c.id == cable_id;
        }),
        cables_.end()
    );
    if (cables_.size() != before) {
        rebuild_schedule();
        return true;
    }
    return false;
}

bool PatchGraph::set_param(const std::string& node_id, const std::string& param_id, float normalized, bool immediate) {
    const int32_t nidx = find_node_index(node_id);
    if (nidx < 0) return false;
    const int32_t pidx = find_param_index(nodes_[nidx].vtable, param_id);
    if (pidx < 0) return false;
    return set_param_by_index(static_cast<uint32_t>(nidx), static_cast<uint32_t>(pidx), normalized, immediate);
}

bool PatchGraph::set_param_by_index(uint32_t node_idx, uint32_t param_idx, float normalized, bool immediate) {
    if (node_idx >= nodes_.size()) return false;
    auto& node = nodes_[node_idx];
    if (param_idx >= node.param_values.size()) return false;
    const float v = clampf(normalized, 0.0f, 1.0f);
    node.param_values[param_idx] = v;
    if (immediate || (node.vtable->params[param_idx].control_kind == MX_CONTROL_LED_BUTTON)) {
        node.param_smoothers[param_idx].snap(v);
        node.vtable->set_param(node.instance, param_idx, v);
        if (node.type_id == "PortalBus" && param_idx == 2u) {
            rebuild_schedule();
        }
    } else {
        node.param_smoothers[param_idx].target = v;
    }
    return true;
}

float PatchGraph::get_param(const std::string& node_id, const std::string& param_id) const {
    const int32_t nidx = find_node_index(node_id);
    if (nidx < 0) return 0.0f;
    const int32_t pidx = find_param_index(nodes_[nidx].vtable, param_id);
    if (pidx < 0) return 0.0f;
    return nodes_[nidx].param_values[pidx];
}

void PatchGraph::set_master_output(const std::string& node_id, const std::string& port_l, const std::string& port_r) {
    master_node_id_ = node_id;
    master_port_l_ = port_l;
    master_port_r_ = port_r;
    master_node_idx_ = find_node_index(master_node_id_);
    if (master_node_idx_ >= 0) {
        const auto* vt = nodes_[master_node_idx_].vtable;
        master_port_l_idx_ = find_port_index(vt, master_port_l_, MX_PORT_OUTPUT);
        master_port_r_idx_ = find_port_index(vt, master_port_r_, MX_PORT_OUTPUT);
    } else {
        master_port_l_idx_ = -1;
        master_port_r_idx_ = -1;
    }
}

bool PatchGraph::load_oneshot_sample(const std::string& node_id, const float* samples, uint32_t length) {
    const int32_t idx = find_node_index(node_id);
    if (idx < 0) return false;
    if (nodes_[idx].type_id != "OneshotSampler") return false;
    oneshot_sampler_load_pcm(nodes_[idx].instance, samples, length);
    return true;
}

bool PatchGraph::load_oneshot_sample_slot(
    const std::string& node_id,
    uint32_t slot_idx,
    uint32_t total_slots,
    const float* samples,
    uint32_t length
) {
    const int32_t idx = find_node_index(node_id);
    if (idx < 0) return false;
    if (nodes_[idx].type_id != "OneshotSampler") return false;
    oneshot_sampler_load_pcm_slot(nodes_[idx].instance, slot_idx, total_slots, samples, length);
    return true;
}

bool PatchGraph::clear_oneshot_sample(const std::string& node_id) {
    const int32_t idx = find_node_index(node_id);
    if (idx < 0) return false;
    if (nodes_[idx].type_id != "OneshotSampler") return false;
    oneshot_sampler_clear_pcm(nodes_[idx].instance);
    return true;
}

bool PatchGraph::set_seq_cell(uint32_t node_idx, uint32_t row, uint32_t step, uint8_t state) {
    if (node_idx >= nodes_.size() || nodes_[node_idx].type_id != "MatrixSeq16x4") return false;
    matrix_seq_set_cell(nodes_[node_idx].instance, row, step, state);
    return true;
}

bool PatchGraph::set_seq_cell_by_id(const std::string& node_id, uint32_t row, uint32_t step, uint8_t state) {
    const int32_t idx = find_node_index(node_id);
    if (idx < 0) return false;
    return set_seq_cell(static_cast<uint32_t>(idx), row, step, state);
}

bool PatchGraph::set_seq_link(const std::string& from_node_id, const std::string& to_node_id, int mode) {
    const int32_t fn = find_node_index(from_node_id);
    const int32_t tn = find_node_index(to_node_id);
    if (fn < 0) return false;
    if (mode == 0) {
        nodes_[fn].seq_serial_next_id.clear();
        if (tn >= 0) nodes_[tn].seq_parallel_sync_id.clear();
        rebuild_schedule();
        return true;
    }
    if (tn < 0 || fn == tn) return false;
    if (mode == 1) {
        nodes_[fn].seq_serial_next_id = to_node_id;
        nodes_[tn].seq_parallel_sync_id.clear();
    } else if (mode == 2) {
        nodes_[tn].seq_parallel_sync_id = from_node_id;
        // Disconnect prior serial tail pointing to slave
        for (auto& n : nodes_) {
            if (n.seq_serial_next_id == to_node_id) n.seq_serial_next_id.clear();
        }
    }
    rebuild_schedule();
    return true;
}

void PatchGraph::capture_snapshot(uint32_t slot_idx, const std::string& name) {
    if (slot_idx >= MX_NUM_SNAPSHOTS) return;
    auto& slot = snapshots_[slot_idx];
    slot.name = name;
    slot.entries.clear();
    for (const auto& n : nodes_) {
        for (uint32_t p = 0; p < n.vtable->param_count; ++p) {
            slot.entries.push_back({n.id, n.vtable->params[p].id, n.param_values[p]});
        }
    }
}

void PatchGraph::morph_snapshots_1d(float t) {
    const float clamped = clampf(t, 0.0f, 1.0f) * static_cast<float>(MX_NUM_SNAPSHOTS - 1u);
    const uint32_t i0 = std::min(MX_NUM_SNAPSHOTS - 2u, static_cast<uint32_t>(std::floor(clamped)));
    const uint32_t i1 = i0 + 1u;
    const float f = clamped - static_cast<float>(i0);
    const auto& s0 = snapshots_[i0];
    const auto& s1 = snapshots_[i1];
    for (const auto& e0 : s0.entries) {
        const int32_t nidx = find_node_index(e0.node_id);
        if (nidx < 0 || nodes_[nidx].type_id == "SnapshotMorphOrb") continue;
        float v1 = e0.value;
        for (const auto& e1 : s1.entries) {
            if (e1.node_id == e0.node_id && e1.param_id == e0.param_id) {
                v1 = e1.value;
                break;
            }
        }
        set_param(e0.node_id, e0.param_id, e0.value + (v1 - e0.value) * f, false);
    }
}

void PatchGraph::morph_snapshots_3d(float x, float y, float z) {
    const float ux = clampf(x, 0.0f, 1.0f);
    const float uy = clampf(y, 0.0f, 1.0f);
    const float uz = clampf(z, 0.0f, 1.0f);
    const float weights[8] = {
        (1.0f - ux) * (1.0f - uy) * (1.0f - uz),
        ux * (1.0f - uy) * (1.0f - uz),
        (1.0f - ux) * uy * (1.0f - uz),
        ux * uy * (1.0f - uz),
        (1.0f - ux) * (1.0f - uy) * uz,
        ux * (1.0f - uy) * uz,
        (1.0f - ux) * uy * uz,
        ux * uy * uz
    };
    const auto& base = snapshots_[0];
    for (const auto& entry : base.entries) {
        const int32_t nidx = find_node_index(entry.node_id);
        if (nidx < 0 || nodes_[nidx].type_id == "SnapshotMorphOrb") continue;
        const int32_t pidx = find_param_index(nodes_[nidx].vtable, entry.param_id);
        if (pidx < 0) continue;
        if (nodes_[nidx].vtable->params[pidx].control_kind == MX_CONTROL_LED_BUTTON) continue;
        float accum = 0.0f;
        for (uint32_t corner = 0; corner < MX_NUM_SNAPSHOTS; ++corner) {
            float cv = entry.value;
            for (const auto& candidate : snapshots_[corner].entries) {
                if (candidate.node_id == entry.node_id && candidate.param_id == entry.param_id) {
                    cv = candidate.value;
                    break;
                }
            }
            accum += cv * weights[corner];
        }
        set_param_by_index(static_cast<uint32_t>(nidx), static_cast<uint32_t>(pidx), accum, false);
    }
}

void PatchGraph::rebuild_schedule() {
    const uint32_t N = static_cast<uint32_t>(nodes_.size());
    incoming_cables_by_node_.assign(N, {});
    std::vector<std::vector<uint32_t>> adj(N);
    std::vector<bool> self_loop(N, false);

    for (uint32_t ci = 0; ci < cables_.size(); ++ci) {
        auto& c = cables_[ci];
        c.from_node_idx = find_node_index(c.from_node_id);
        c.to_node_idx = find_node_index(c.to_node_id);
        c.from_port_idx = (c.from_node_idx >= 0)
            ? find_port_index(nodes_[c.from_node_idx].vtable, c.from_port_id, MX_PORT_OUTPUT)
            : -1;
        c.to_port_idx = (c.to_node_idx >= 0)
            ? find_port_index(nodes_[c.to_node_idx].vtable, c.to_port_id, MX_PORT_INPUT)
            : -1;

        if (c.from_node_idx >= 0 && c.to_node_idx >= 0 && c.from_port_idx >= 0 && c.to_port_idx >= 0) {
            const uint32_t u = static_cast<uint32_t>(c.from_node_idx);
            const uint32_t v = static_cast<uint32_t>(c.to_node_idx);
            incoming_cables_by_node_[v].push_back(ci);
            if (u == v) {
                self_loop[u] = true;
            } else {
                adj[u].push_back(v);
            }
        }
    }

    // Order PortalBus TX nodes ahead of RX nodes with matching bus channel
    std::vector<std::vector<uint32_t>> sched_adj = adj;
    for (uint32_t tx = 0; tx < N; ++tx) {
        if (nodes_[tx].type_id != "PortalBus" || nodes_[tx].param_values.size() < 3) continue;
        if (nodes_[tx].param_values[2] >= 0.5f) continue;
        const int tx_ch = static_cast<int>(std::round(nodes_[tx].param_values[1] * 3.0f));
        for (uint32_t rx = 0; rx < N; ++rx) {
            if (tx == rx || nodes_[rx].type_id != "PortalBus" || nodes_[rx].param_values.size() < 3) continue;
            if (nodes_[rx].param_values[2] < 0.5f) continue;
            const int rx_ch = static_cast<int>(std::round(nodes_[rx].param_values[1] * 3.0f));
            if (tx_ch == rx_ch && std::find(sched_adj[tx].begin(), sched_adj[tx].end(), rx) == sched_adj[tx].end()) {
                sched_adj[tx].push_back(rx);
            }
        }
    }

    // Resolve MatrixSeq16x4 horizontal serial (16xN) and vertical parallel sync chains
    for (uint32_t i = 0; i < N; ++i) {
        nodes_[i].seq_serial_next_idx = nodes_[i].seq_serial_next_id.empty() ? -1 : find_node_index(nodes_[i].seq_serial_next_id);
        nodes_[i].seq_parallel_master_idx = nodes_[i].seq_parallel_sync_id.empty() ? -1 : find_node_index(nodes_[i].seq_parallel_sync_id);
    }
    for (uint32_t i = 0; i < N; ++i) {
        if (nodes_[i].seq_serial_next_idx >= 0) {
            const uint32_t nxt = static_cast<uint32_t>(nodes_[i].seq_serial_next_idx);
            if (nxt != i && std::find(sched_adj[i].begin(), sched_adj[i].end(), nxt) == sched_adj[i].end()) {
                sched_adj[i].push_back(nxt);
            }
            // If i is a serial chain head, ensure ALL tail units in the chain (seq_2, seq_3, seq_4, ...)
            // execute strictly BEFORE every downstream consumer of the head so forwarded outputs are ready!
            bool is_tail = false;
            for (uint32_t k = 0; k < N; ++k) {
                if (nodes_[k].seq_serial_next_idx == static_cast<int32_t>(i)) {
                    is_tail = true;
                    break;
                }
            }
            if (!is_tail) {
                uint32_t chain[8]{i};
                uint32_t chain_len = 1u;
                int32_t cur = nodes_[i].seq_serial_next_idx;
                while (cur >= 0 && chain_len < 8u) {
                    const uint32_t cu = static_cast<uint32_t>(cur);
                    bool seen = false;
                    for (uint32_t j = 0; j < chain_len; ++j) {
                        if (chain[j] == cu) { seen = true; break; }
                    }
                    if (seen) break;
                    chain[chain_len++] = cu;
                    cur = nodes_[cu].seq_serial_next_idx;
                }
                for (uint32_t k = 1u; k < chain_len; ++k) {
                    const uint32_t tail_u = chain[k];
                    for (uint32_t cons : adj[i]) {
                        bool in_chain = false;
                        for (uint32_t j = 0; j < chain_len; ++j) {
                            if (chain[j] == cons) { in_chain = true; break; }
                        }
                        if (!in_chain && std::find(sched_adj[tail_u].begin(), sched_adj[tail_u].end(), cons) == sched_adj[tail_u].end()) {
                            sched_adj[tail_u].push_back(cons);
                        }
                    }
                }
            }
        }
        if (nodes_[i].seq_parallel_master_idx >= 0) {
            const uint32_t m = static_cast<uint32_t>(nodes_[i].seq_parallel_master_idx);
            if (m != i && std::find(sched_adj[m].begin(), sched_adj[m].end(), i) == sched_adj[m].end()) {
                sched_adj[m].push_back(i);
            }
        }
    }

    // Tarjan SCC algorithm on physical graph (plus portal bus ordering)
    std::vector<int32_t> index_of(N, -1);
    std::vector<int32_t> lowlink(N, 0);
    std::vector<bool> on_stack(N, false);
    std::stack<uint32_t> st;
    int32_t current_index = 0;

    std::vector<std::vector<uint32_t>> sccs;
    std::vector<uint32_t> node_to_scc(N, 0);

    auto strongconnect = [&](auto& self, uint32_t v) -> void {
        index_of[v] = current_index;
        lowlink[v] = current_index;
        current_index++;
        st.push(v);
        on_stack[v] = true;

        for (uint32_t w : sched_adj[v]) {
            if (index_of[w] < 0) {
                self(self, w);
                lowlink[v] = std::min(lowlink[v], lowlink[w]);
            } else if (on_stack[w]) {
                lowlink[v] = std::min(lowlink[v], index_of[w]);
            }
        }

        if (lowlink[v] == index_of[v]) {
            const uint32_t scc_id = static_cast<uint32_t>(sccs.size());
            std::vector<uint32_t> comp;
            while (true) {
                uint32_t w = st.top();
                st.pop();
                on_stack[w] = false;
                node_to_scc[w] = scc_id;
                comp.push_back(w);
                if (w == v) break;
            }
            std::sort(comp.begin(), comp.end());
            sccs.push_back(std::move(comp));
        }
    };

    for (uint32_t v = 0; v < N; ++v) {
        if (index_of[v] < 0) strongconnect(strongconnect, v);
    }

    const uint32_t S = static_cast<uint32_t>(sccs.size());
    std::vector<std::vector<uint32_t>> scc_adj(S);
    std::vector<uint32_t> indegree(S, 0);
    for (uint32_t u = 0; u < N; ++u) {
        for (uint32_t v : sched_adj[u]) {
            const uint32_t su = node_to_scc[u];
            const uint32_t sv = node_to_scc[v];
            if (su != sv && std::find(scc_adj[su].begin(), scc_adj[su].end(), sv) == scc_adj[su].end()) {
                scc_adj[su].push_back(sv);
                indegree[sv]++;
            }
        }
    }

    std::vector<uint32_t> queue;
    for (uint32_t s = 0; s < S; ++s) {
        if (indegree[s] == 0) queue.push_back(s);
    }

    schedule_.clear();
    feedback_scc_count_ = 0;
    size_t qhead = 0;
    while (qhead < queue.size()) {
        const uint32_t s = queue[qhead++];
        ScheduleGroup g;
        g.node_indices = sccs[s];
        g.is_feedback_scc = (g.node_indices.size() > 1) ||
            (g.node_indices.size() == 1 && self_loop[g.node_indices[0]]);
        if (g.is_feedback_scc) feedback_scc_count_++;
        schedule_.push_back(std::move(g));

        for (uint32_t nxt : scc_adj[s]) {
            if (--indegree[nxt] == 0) queue.push_back(nxt);
        }
    }

    set_master_output(master_node_id_, master_port_l_, master_port_r_);
}

void PatchGraph::gather_inputs_for_node(uint32_t node_idx, uint32_t frames, bool feedback_scc, uint32_t frame_offset) {
    auto& node = nodes_[node_idx];
    const MxModuleVTable* vt = node.vtable;

    uint32_t in_idx = 0;
    for (uint32_t p = 0; p < vt->port_count; ++p) {
        if (vt->ports[p].direction != MX_PORT_INPUT) continue;
        const float def = vt->ports[p].default_value;
        float* dst = node.input_buffers[in_idx].data();
        for (uint32_t f = 0; f < frames; ++f) {
            const uint32_t row = f * MX_MAX_POLY_CHANNELS;
            dst[row] = def;
            for (uint32_t ch = 1; ch < MX_MAX_POLY_CHANNELS; ++ch) {
                dst[row + ch] = 0.0f;
            }
        }
        node.input_poly[in_idx] = 0u;
        node.input_ptrs[in_idx] = dst;
        in_idx++;
    }

    for (uint32_t ci : incoming_cables_by_node_[node_idx]) {
        const auto& c = cables_[ci];
        const auto& src = nodes_[static_cast<uint32_t>(c.from_node_idx)];
        const uint32_t to_p = static_cast<uint32_t>(c.to_port_idx);
        const uint32_t from_p = static_cast<uint32_t>(c.from_port_idx);
        const uint8_t src_poly = std::min<uint8_t>(MX_MAX_POLY_CHANNELS, std::max<uint8_t>(1u, src.output_poly[from_p]));
        const uint8_t cable_poly = std::max(src_poly, c.poly_channels);
        const bool had_existing = node.input_poly[to_p] > 0;
        if (!had_existing) {
            std::fill_n(node.input_buffers[to_p].data(), frames * MX_MAX_POLY_CHANNELS, 0.0f);
        }
        node.input_poly[to_p] = std::max(node.input_poly[to_p], cable_poly);

        float* dst = node.input_buffers[to_p].data();
        const bool use_prev_sample = feedback_scc && src.in_current_scc && !src.scc_done_this_frame;
        if (use_prev_sample) {
            const float* prev_row = src.prev_sample_outputs[from_p].data();
            for (uint32_t ch = 0; ch < cable_poly; ++ch) {
                const float sample = prev_row[src_poly > 1 ? ch : 0];
                if (had_existing) dst[ch] += sample;
                else dst[ch] = sample;
            }
        } else {
            const float* src_buf = src.output_buffers[from_p].data();
            for (uint32_t f = 0; f < frames; ++f) {
                const uint32_t src_row = (frame_offset + f) * MX_MAX_POLY_CHANNELS;
                const uint32_t dst_row = f * MX_MAX_POLY_CHANNELS;
                for (uint32_t ch = 0; ch < cable_poly; ++ch) {
                    const float sample = src_buf[src_row + (src_poly > 1 ? ch : 0)];
                    if (had_existing) dst[dst_row + ch] += sample;
                    else dst[dst_row + ch] = sample;
                }
            }
        }
    }

    in_idx = 0;
    for (uint32_t p = 0; p < vt->port_count; ++p) {
        if (vt->ports[p].direction == MX_PORT_INPUT) {
            node.last_port_ch0[p] = node.input_buffers[in_idx][0];
            in_idx++;
        }
    }
}

void PatchGraph::commit_outputs_for_node(uint32_t node_idx, uint32_t frames) {
    auto& node = nodes_[node_idx];
    const MxModuleVTable* vt = node.vtable;
    uint32_t out_idx = 0;
    for (uint32_t p = 0; p < vt->port_count; ++p) {
        if (vt->ports[p].direction == MX_PORT_OUTPUT) {
            if (frames > 0) {
                const float* row = &node.output_buffers[out_idx][(frames - 1u) * MX_MAX_POLY_CHANNELS];
                std::copy_n(row, MX_MAX_POLY_CHANNELS, node.prev_sample_outputs[out_idx].data());
                node.last_port_ch0[p] = row[0];
            }
            out_idx++;
        }
    }
}

void PatchGraph::process_group(const ScheduleGroup& group, uint32_t chunk_frames, bool feedback) {
    if (feedback) {
        for (uint32_t node_idx : group.node_indices) {
            nodes_[node_idx].in_current_scc = true;
        }
    }
    const uint32_t step = feedback ? 1u : MX_MICRO_BLOCK_FRAMES;
    for (uint32_t f_off = 0; f_off < chunk_frames; f_off += step) {
        const uint32_t sub = std::min(step, chunk_frames - f_off);
        if (feedback) {
            for (uint32_t node_idx : group.node_indices) {
                nodes_[node_idx].scc_done_this_frame = false;
            }
        }
        for (uint32_t node_idx : group.node_indices) {
            auto& node = nodes_[node_idx];
            if (!node.instance || !node.vtable) continue;

            for (uint32_t p = 0; p < node.param_smoothers.size(); ++p) {
                if (node.vtable->params[p].control_kind != MX_CONTROL_LED_BUTTON) {
                    float s = node.param_smoothers[p].value;
                    for (uint32_t k = 0; k < sub; ++k) s = node.param_smoothers[p].next();
                    node.vtable->set_param(node.instance, p, s);
                }
            }

            gather_inputs_for_node(node_idx, sub, feedback, f_off);
            for (size_t op = 0; op < node.output_buffers.size(); ++op) {
                node.output_ptrs[op] = node.output_buffers[op].data() + f_off * MX_MAX_POLY_CHANNELS;
            }

            const MxProcessContext ctx{
                sample_rate_,
                sample_offset_ + f_off,
                bpm_,
                prng_seed_,
                portal_bus_buffers_.data(),
                portal_bus_poly_.data()
            };
            node.vtable->process(
                node.instance,
                node.input_ptrs.data(),
                node.output_ptrs.data(),
                node.input_poly.data(),
                node.output_poly.data(),
                sub,
                &ctx
            );

            if (feedback) {
                for (size_t op = 0; op < node.output_buffers.size(); ++op) {
                    const float* row = node.output_buffers[op].data() + f_off * MX_MAX_POLY_CHANNELS;
                    std::copy_n(row, MX_MAX_POLY_CHANNELS, node.prev_sample_outputs[op].data());
                }
                node.scc_done_this_frame = true;
            }
        }
    }

    for (uint32_t node_idx : group.node_indices) {
        nodes_[node_idx].in_current_scc = false;
        commit_outputs_for_node(node_idx, chunk_frames);
    }
}

void PatchGraph::process_quantum(float* out_l, float* out_r, uint32_t num_frames, MxTelemetrySnapshot* telemetry) {
    if (!out_l || !out_r || num_frames == 0) return;

    double sum_sq_l = 0.0;
    double sum_sq_r = 0.0;
    float max_l = 0.0f;
    float max_r = 0.0f;

    uint32_t done = 0;
    while (done < num_frames) {
        const uint32_t chunk = std::min(MX_MAX_BLOCK_FRAMES, num_frames - done);
        std::fill(portal_bus_buffers_.begin(), portal_bus_buffers_.end(), 0.0f);
        portal_bus_poly_.fill(1u);

        for (const auto& group : schedule_) {
            // Prepare MatrixSeq16x4 parallel slaves & unstarted serial heads before they run
            for (uint32_t ni : group.node_indices) {
                auto& n = nodes_[ni];
                if (n.type_id != "MatrixSeq16x4") continue;
                if (n.seq_parallel_master_idx >= 0) {
                    const auto& master = nodes_[static_cast<uint32_t>(n.seq_parallel_master_idx)];
                    if (master.output_buffers.size() >= 6 && chunk > 0) {
                        const int32_t ms = static_cast<int32_t>(std::round(master.output_buffers[5][(chunk - 1u) * MX_MAX_POLY_CHANNELS]));
                        matrix_seq_force_step(n.instance, ms < 0 ? -2 : (ms & 15));
                    }
                } else if (n.seq_serial_next_idx >= 0) {
                    bool is_tail = false;
                    for (const auto& other : nodes_) {
                        if (other.seq_serial_next_idx == static_cast<int32_t>(ni)) { is_tail = true; break; }
                    }
                    if (!is_tail && !n.seq_chain_started) {
                        // Keep unstarted serial head in externally-stepped sleep until first clock edge
                        matrix_seq_force_step(n.instance, -2);
                    }
                } else {
                    // Check if standalone (neither chained from nor parallel slave)
                    bool is_tail = false;
                    for (const auto& other : nodes_) {
                        if (other.seq_serial_next_idx == static_cast<int32_t>(ni)) { is_tail = true; break; }
                    }
                    if (!is_tail) matrix_seq_force_step(n.instance, -1);
                }
            }

            process_group(group, chunk, group.is_feedback_scc);

            // Handle MatrixSeq16x4 serial head advancing, chain handoff, and immediate tail->head forwarding
            // (must happen INSIDE the schedule loop BEFORE downstream Sampler/VCO/ADSR consumers execute!)
            for (uint32_t ni : group.node_indices) {
                auto& node = nodes_[ni];
                if (node.type_id != "MatrixSeq16x4") continue;

                // Check if ni is a serial chain head
                if (node.seq_serial_next_idx >= 0) {
                    bool is_tail = false;
                    for (const auto& other : nodes_) {
                        if (other.seq_serial_next_idx == static_cast<int32_t>(ni)) { is_tail = true; break; }
                    }
                    if (!is_tail) {
                        uint32_t chain[8]{ni};
                        uint32_t chain_len = 1u;
                        int32_t cur = node.seq_serial_next_idx;
                        while (cur >= 0 && chain_len < 8u) {
                            const uint32_t cu = static_cast<uint32_t>(cur);
                            bool seen = false;
                            for (uint32_t j = 0; j < chain_len; ++j) {
                                if (chain[j] == cu) { seen = true; break; }
                            }
                            if (seen) break;
                            chain[chain_len++] = cu;
                            cur = nodes_[cu].seq_serial_next_idx;
                        }

                        const uint32_t ticks = matrix_seq_consume_ticks(node.instance);
                        if (ticks > 0u) {
                            if (!node.seq_chain_started) {
                                node.seq_chain_started = true;
                                node.seq_chain_cursor = 0u;
                            } else {
                                node.seq_chain_cursor = (node.seq_chain_cursor + ticks) % (chain_len * 16u);
                            }
                        }

                        const uint32_t active_k = node.seq_chain_cursor / 16u;
                        const uint32_t local_step = node.seq_chain_cursor % 16u;
                        for (uint32_t k = 0; k < chain_len; ++k) {
                            matrix_seq_force_step(
                                nodes_[chain[k]].instance,
                                (node.seq_chain_started && k == active_k) ? static_cast<int32_t>(local_step) : -2
                            );
                        }

                        // If active unit is head and a clock tick just arrived, re-run head immediately
                        // so Bar 1 steps trigger on the exact same chunk with zero latency
                        if (node.seq_chain_started && active_k == 0u && ticks > 0u) {
                            ScheduleGroup single{{ni}, false};
                            process_group(single, chunk, false);
                            (void)matrix_seq_consume_ticks(node.instance);
                        }
                        continue;
                    }
                }

                // Otherwise, if ni is the active tail of a serial chain, immediately forward its
                // triggers/gate/1V-oct outputs onto the chain head BEFORE downstream consumers run!
                for (uint32_t hi = 0; hi < nodes_.size(); ++hi) {
                    auto& head = nodes_[hi];
                    if (head.type_id != "MatrixSeq16x4" || head.seq_serial_next_idx < 0 || !head.seq_chain_started) continue;
                    bool head_is_tail = false;
                    for (const auto& other : nodes_) {
                        if (other.seq_serial_next_idx == static_cast<int32_t>(hi)) { head_is_tail = true; break; }
                    }
                    if (head_is_tail) continue;

                    uint32_t chain[8]{hi};
                    uint32_t chain_len = 1u;
                    int32_t cur = head.seq_serial_next_idx;
                    while (cur >= 0 && chain_len < 8u) {
                        const uint32_t cu = static_cast<uint32_t>(cur);
                        bool seen = false;
                        for (uint32_t j = 0; j < chain_len; ++j) {
                            if (chain[j] == cu) { seen = true; break; }
                        }
                        if (seen) break;
                        chain[chain_len++] = cu;
                        cur = nodes_[cu].seq_serial_next_idx;
                    }
                    const uint32_t active_k = head.seq_chain_cursor / 16u;
                    if (active_k > 0u && active_k < chain_len && chain[active_k] == ni) {
                        for (size_t op = 0; op < 5 && op < node.output_buffers.size() && op < head.output_buffers.size(); ++op) {
                            head.output_buffers[op] = node.output_buffers[op];
                            head.prev_sample_outputs[op] = node.prev_sample_outputs[op];
                        }
                        for (size_t p = 2; p < 7 && p < node.last_port_ch0.size() && p < head.last_port_ch0.size(); ++p) {
                            head.last_port_ch0[p] = node.last_port_ch0[p];
                        }
                        if (head.output_buffers.size() >= 6 && chunk > 0) {
                            head.output_buffers[5][(chunk - 1u) * MX_MAX_POLY_CHANNELS] = -1.0f;
                            head.last_port_ch0[7] = -1.0f;
                        }
                        break;
                    }
                }
            }
        }

        // Apply active SnapshotMorphOrb CV modulation if CV inputs are patched or orb active
        for (const auto& n : nodes_) {
            if (n.type_id == "SnapshotMorphOrb" && n.param_values.size() >= 5 && n.param_values[4] >= 0.5f) {
                const bool cv_patched = (n.input_poly[0] > 0 || n.input_poly[1] > 0 || n.input_poly[2] > 0);
                if (cv_patched && n.output_buffers.size() >= 3 && !snapshots_[0].entries.empty()) {
                    const float x = n.output_buffers[0][0] * 0.1f;
                    const float y = n.output_buffers[1][0] * 0.1f;
                    const float z = n.output_buffers[2][0] * 0.1f;
                    morph_snapshots_3d(x, y, z);
                }
                break;
            }
        }

        for (uint32_t f = 0; f < chunk; ++f) {
            float vl = 0.0f;
            float vr = 0.0f;
            if (master_node_idx_ >= 0 && master_port_l_idx_ >= 0) {
                const auto& mn = nodes_[static_cast<uint32_t>(master_node_idx_)];
                const uint32_t pl_idx = static_cast<uint32_t>(master_port_l_idx_);
                const uint32_t pr_idx = static_cast<uint32_t>(master_port_r_idx_ >= 0 ? master_port_r_idx_ : master_port_l_idx_);

                const uint8_t poly_l = std::max<uint8_t>(1u, mn.output_poly[pl_idx]);
                const uint8_t poly_r = std::max<uint8_t>(1u, mn.output_poly[pr_idx]);
                const uint32_t row = f * MX_MAX_POLY_CHANNELS;

                for (uint32_t ch = 0; ch < poly_l; ++ch) vl += mn.output_buffers[pl_idx][row + ch];
                for (uint32_t ch = 0; ch < poly_r; ++ch) vr += mn.output_buffers[pr_idx][row + ch];

                if (poly_l > 1u) vl /= std::sqrt(static_cast<float>(poly_l));
                if (poly_r > 1u) vr /= std::sqrt(static_cast<float>(poly_r));
            }

            const float sl = fast_tanh(sanitize_float(vl) / MX_AUDIO_NOMINAL_V);
            const float sr = fast_tanh(sanitize_float(vr) / MX_AUDIO_NOMINAL_V);

            out_l[done + f] = sl;
            out_r[done + f] = sr;

            sum_sq_l += static_cast<double>(sl * sl);
            sum_sq_r += static_cast<double>(sr * sr);
            max_l = std::max(max_l, std::abs(sl));
            max_r = std::max(max_r, std::abs(sr));

            scope_ring_l_[scope_write_idx_] = sl;
            scope_ring_r_[scope_write_idx_] = sr;
            scope_write_idx_ = (scope_write_idx_ + 1u) & (MX_TELEMETRY_SCOPE_SAMPLES - 1u);
        }

        sample_offset_ += chunk;
        done += chunk;
    }

    const float rms_l = static_cast<float>(std::sqrt(sum_sq_l / static_cast<double>(num_frames)));
    const float rms_r = static_cast<float>(std::sqrt(sum_sq_r / static_cast<double>(num_frames)));
    env_peak_l_ = std::max(max_l, env_peak_l_ * 0.92f);
    env_peak_r_ = std::max(max_r, env_peak_r_ * 0.92f);

    if (telemetry) {
        telemetry->rms_l = rms_l;
        telemetry->rms_r = rms_r;
        telemetry->peak_l = env_peak_l_;
        telemetry->peak_r = env_peak_r_;
        telemetry->bpm = bpm_;
        telemetry->step_index = static_cast<uint32_t>(sample_offset_ / std::max(1.0, sample_rate_ * 60.0 / (bpm_ * 4.0))) & 15u;
        telemetry->active_nodes = static_cast<uint32_t>(std::min<size_t>(nodes_.size(), MX_TELEMETRY_MAX_NODES));
        telemetry->active_feedback_sccs = feedback_scc_count_;

        std::fill_n(telemetry->port_voltages, MX_TELEMETRY_MAX_NODES * MX_TELEMETRY_MAX_PORTS, 0.0f);
        for (uint32_t ni = 0; ni < telemetry->active_nodes; ++ni) {
            const auto& n = nodes_[ni];
            const uint32_t np = static_cast<uint32_t>(std::min<size_t>(n.last_port_ch0.size(), MX_TELEMETRY_MAX_PORTS));
            for (uint32_t pi = 0; pi < np; ++pi) {
                telemetry->port_voltages[ni * MX_TELEMETRY_MAX_PORTS + pi] = n.last_port_ch0[pi];
            }
        }

        for (uint32_t i = 0; i < MX_TELEMETRY_SCOPE_SAMPLES; ++i) {
            const uint32_t idx = (scope_write_idx_ + i) & (MX_TELEMETRY_SCOPE_SAMPLES - 1u);
            telemetry->scope_l[i] = scope_ring_l_[idx];
            telemetry->scope_r[i] = scope_ring_r_[idx];
        }
    }
}

std::string PatchGraph::to_mxr_json(const std::string& title) const {
    return serialize_graph_to_mxr(*this, title);
}

bool PatchGraph::from_mxr_json(const std::string& json) {
    return deserialize_graph_from_mxr(*this, json);
}

} // namespace mx
