#include "mx/mxr_json.hpp"
#include "mx/graph.hpp"
#include "mx/modules.hpp"

#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <sstream>
#include <string>
#include <variant>
#include <vector>

namespace mx {
namespace {

struct JsonVal;
using JsonArr = std::vector<JsonVal>;
using JsonObj = std::map<std::string, JsonVal>;

struct JsonVal {
    std::variant<std::nullptr_t, bool, double, std::string, JsonArr, JsonObj> data = nullptr;

    bool is_obj() const { return std::holds_alternative<JsonObj>(data); }
    bool is_arr() const { return std::holds_alternative<JsonArr>(data); }
    bool is_str() const { return std::holds_alternative<std::string>(data); }
    bool is_num() const { return std::holds_alternative<double>(data); }

    const JsonObj* as_obj() const { return std::get_if<JsonObj>(&data); }
    const JsonArr* as_arr() const { return std::get_if<JsonArr>(&data); }
    const std::string* as_str() const { return std::get_if<std::string>(&data); }
    double as_num(double fallback = 0.0) const {
        if (const auto* d = std::get_if<double>(&data)) return *d;
        return fallback;
    }

    const JsonVal* get(const std::string& key) const {
        if (const auto* o = as_obj()) {
            auto it = o->find(key);
            if (it != o->end()) return &it->second;
        }
        return nullptr;
    }
};

class JsonParser {
public:
    explicit JsonParser(const std::string& s) : s_(s) {}

    bool parse(JsonVal& out) {
        skip_ws();
        if (!parse_val(out)) return false;
        skip_ws();
        return pos_ == s_.size();
    }

private:
    const std::string& s_;
    size_t pos_ = 0;

    void skip_ws() {
        while (pos_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[pos_]))) pos_++;
    }

    bool parse_val(JsonVal& out) {
        skip_ws();
        if (pos_ >= s_.size()) return false;
        char c = s_[pos_];
        if (c == '{') return parse_obj(out);
        if (c == '[') return parse_arr(out);
        if (c == '"') {
            std::string str;
            if (!parse_str(str)) return false;
            out.data = std::move(str);
            return true;
        }
        if (c == 't' && s_.compare(pos_, 4, "true") == 0) { pos_ += 4; out.data = true; return true; }
        if (c == 'f' && s_.compare(pos_, 5, "false") == 0) { pos_ += 5; out.data = false; return true; }
        if (c == 'n' && s_.compare(pos_, 4, "null") == 0) { pos_ += 4; out.data = nullptr; return true; }
        return parse_num(out);
    }

    bool parse_str(std::string& out) {
        if (pos_ >= s_.size() || s_[pos_] != '"') return false;
        pos_++;
        out.clear();
        while (pos_ < s_.size()) {
            char c = s_[pos_++];
            if (c == '"') return true;
            if (c == '\\') {
                if (pos_ >= s_.size()) return false;
                char esc = s_[pos_++];
                switch (esc) {
                    case '"': out.push_back('"'); break;
                    case '\\': out.push_back('\\'); break;
                    case '/': out.push_back('/'); break;
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    default: out.push_back(esc); break;
                }
            } else {
                out.push_back(c);
            }
        }
        return false;
    }

    bool parse_num(JsonVal& out) {
        const char* start = s_.c_str() + pos_;
        char* end = nullptr;
        double d = std::strtod(start, &end);
        if (end == start) return false;
        pos_ = static_cast<size_t>(end - s_.c_str());
        out.data = d;
        return true;
    }

    bool parse_arr(JsonVal& out) {
        pos_++;
        JsonArr arr;
        skip_ws();
        if (pos_ < s_.size() && s_[pos_] == ']') { pos_++; out.data = std::move(arr); return true; }
        while (pos_ < s_.size()) {
            JsonVal elem;
            if (!parse_val(elem)) return false;
            arr.push_back(std::move(elem));
            skip_ws();
            if (pos_ < s_.size() && s_[pos_] == ',') { pos_++; continue; }
            if (pos_ < s_.size() && s_[pos_] == ']') { pos_++; out.data = std::move(arr); return true; }
            return false;
        }
        return false;
    }

    bool parse_obj(JsonVal& out) {
        pos_++;
        JsonObj obj;
        skip_ws();
        if (pos_ < s_.size() && s_[pos_] == '}') { pos_++; out.data = std::move(obj); return true; }
        while (pos_ < s_.size()) {
            skip_ws();
            std::string key;
            if (!parse_str(key)) return false;
            skip_ws();
            if (pos_ >= s_.size() || s_[pos_] != ':') return false;
            pos_++;
            JsonVal val;
            if (!parse_val(val)) return false;
            obj[std::move(key)] = std::move(val);
            skip_ws();
            if (pos_ < s_.size() && s_[pos_] == ',') { pos_++; continue; }
            if (pos_ < s_.size() && s_[pos_] == '}') { pos_++; out.data = std::move(obj); return true; }
            return false;
        }
        return false;
    }
};

std::string escape_json(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 4);
    for (char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n') out += "\\n";
        else out.push_back(c);
    }
    return out;
}

} // namespace

std::string serialize_graph_to_mxr(const PatchGraph& graph, const std::string& title) {
    std::ostringstream os;
    os << "{\n";
    os << "  \"schemaVersion\": \"1.0.0\",\n";
    os << "  \"title\": \"" << escape_json(title) << "\",\n";
    os << "  \"bpm\": " << graph.bpm() << ",\n";
    os << "  \"prngSeed\": " << graph.prng_seed() << ",\n";

    os << "  \"modules\": [\n";
    const auto& nodes = graph.nodes();
    for (size_t ni = 0; ni < nodes.size(); ++ni) {
        const auto& n = nodes[ni];
        os << "    {\n";
        os << "      \"id\": \"" << escape_json(n.id) << "\",\n";
        os << "      \"typeId\": \"" << escape_json(n.type_id) << "\",\n";
        os << "      \"accentColor\": \"" << escape_json(n.accent_color) << "\",\n";
        os << "      \"position\": [" << n.position[0] << ", " << n.position[1] << ", " << n.position[2] << "],\n";
        os << "      \"params\": {";
        for (uint32_t p = 0; p < n.vtable->param_count; ++p) {
            if (p > 0) os << ", ";
            os << "\"" << escape_json(n.vtable->params[p].id) << "\": " << n.param_values[p];
        }
        os << "}";
        if (n.type_id == "MatrixSeq16x4") {
            os << ",\n      \"seqCells\": [";
            for (uint32_t r = 0; r < 4; ++r) {
                if (r > 0) os << ", ";
                os << "[";
                for (uint32_t s = 0; s < 16; ++s) {
                    if (s > 0) os << ",";
                    os << static_cast<int>(matrix_seq_get_cell(n.instance, r, s));
                }
                os << "]";
            }
            os << "]";
            if (!n.seq_serial_next_id.empty()) {
                os << ",\n      \"seqSerialNextId\": \"" << escape_json(n.seq_serial_next_id) << "\"";
            }
            if (!n.seq_parallel_sync_id.empty()) {
                os << ",\n      \"seqParallelSyncId\": \"" << escape_json(n.seq_parallel_sync_id) << "\"";
            }
        }
        os << "\n";
        os << "    }" << (ni + 1 < nodes.size() ? "," : "") << "\n";
    }
    os << "  ],\n";

    os << "  \"cables\": [\n";
    const auto& cables = graph.cables();
    for (size_t ci = 0; ci < cables.size(); ++ci) {
        const auto& c = cables[ci];
        os << "    {\"id\": \"" << escape_json(c.id)
           << "\", \"fromNode\": \"" << escape_json(c.from_node_id)
           << "\", \"fromPort\": \"" << escape_json(c.from_port_id)
           << "\", \"toNode\": \"" << escape_json(c.to_node_id)
           << "\", \"toPort\": \"" << escape_json(c.to_port_id)
           << "\", \"polyChannels\": " << static_cast<int>(c.poly_channels)
           << ", \"color\": \"" << escape_json(c.color) << "\"}"
           << (ci + 1 < cables.size() ? "," : "") << "\n";
    }
    os << "  ],\n";

    os << "  \"snapshots\": [\n";
    const auto& snaps = graph.snapshots();
    for (size_t si = 0; si < snaps.size(); ++si) {
        os << "    {\"name\": \"" << escape_json(snaps[si].name) << "\", \"params\": {";
        for (size_t ei = 0; ei < snaps[si].entries.size(); ++ei) {
            const auto& e = snaps[si].entries[ei];
            if (ei > 0) os << ", ";
            os << "\"" << escape_json(e.node_id + "." + e.param_id) << "\": " << e.value;
        }
        os << "}}" << (si + 1 < snaps.size() ? "," : "") << "\n";
    }
    os << "  ]\n";
    os << "}";
    return os.str();
}

bool deserialize_graph_from_mxr(PatchGraph& graph, const std::string& json_text) {
    JsonVal root;
    JsonParser parser(json_text);
    if (!parser.parse(root) || !root.is_obj()) return false;

    graph.clear();
    if (const auto* bpm_v = root.get("bpm")) {
        graph.set_bpm(static_cast<float>(bpm_v->as_num(120.0)));
    }
    if (const auto* seed_v = root.get("prngSeed")) {
        graph.set_prng_seed(static_cast<uint32_t>(seed_v->as_num(1337.0)));
    }

    if (const auto* mods_v = root.get("modules")) {
        if (const auto* mods = mods_v->as_arr()) {
            for (const auto& mv : *mods) {
                const auto* id_v = mv.get("id");
                const auto* type_v = mv.get("typeId");
                if (!id_v || !type_v || !id_v->is_str() || !type_v->is_str()) continue;
                const int32_t idx = graph.add_node(*id_v->as_str(), *type_v->as_str());
                if (idx < 0) continue;

                auto& node = graph.mutable_nodes()[static_cast<size_t>(idx)];
                if (const auto* col_v = mv.get("accentColor")) {
                    if (col_v->is_str()) node.accent_color = *col_v->as_str();
                }
                if (const auto* pos_v = mv.get("position")) {
                    if (const auto* pa = pos_v->as_arr()) {
                        for (size_t k = 0; k < std::min<size_t>(3, pa->size()); ++k) {
                            node.position[k] = static_cast<float>((*pa)[k].as_num(0.0));
                        }
                    }
                }
                if (const auto* params_v = mv.get("params")) {
                    if (const auto* po = params_v->as_obj()) {
                        for (const auto& [pk, pv] : *po) {
                            graph.set_param(node.id, pk, static_cast<float>(pv.as_num(0.0)), true);
                        }
                    }
                }
                if (node.type_id == "MatrixSeq16x4") {
                    if (const auto* cells_v = mv.get("seqCells")) {
                        if (const auto* rows = cells_v->as_arr()) {
                            for (size_t r = 0; r < std::min<size_t>(4, rows->size()); ++r) {
                                if (const auto* cols = (*rows)[r].as_arr()) {
                                    for (size_t s = 0; s < std::min<size_t>(16, cols->size()); ++s) {
                                        matrix_seq_set_cell(node.instance, static_cast<uint32_t>(r), static_cast<uint32_t>(s), static_cast<uint8_t>((*cols)[s].as_num(0.0)));
                                    }
                                }
                            }
                        }
                    }
                    if (const auto* sn = mv.get("seqSerialNextId")) {
                        if (sn->is_str()) node.seq_serial_next_id = *sn->as_str();
                    }
                    if (const auto* ps = mv.get("seqParallelSyncId")) {
                        if (ps->is_str()) node.seq_parallel_sync_id = *ps->as_str();
                    }
                }
            }
        }
    }

    if (const auto* cables_v = root.get("cables")) {
        if (const auto* cables = cables_v->as_arr()) {
            for (const auto& cv : *cables) {
                const auto* cid = cv.get("id");
                const auto* fn = cv.get("fromNode");
                const auto* fp = cv.get("fromPort");
                const auto* tn = cv.get("toNode");
                const auto* tp = cv.get("toPort");
                if (!cid || !fn || !fp || !tn || !tp) continue;
                if (!cid->is_str() || !fn->is_str() || !fp->is_str() || !tn->is_str() || !tp->is_str()) continue;
                const uint8_t poly = cv.get("polyChannels") ? static_cast<uint8_t>(cv.get("polyChannels")->as_num(1.0)) : 1u;
                const std::string col = (cv.get("color") && cv.get("color")->is_str()) ? *cv.get("color")->as_str() : "#00C8FF";
                graph.connect(*cid->as_str(), *fn->as_str(), *fp->as_str(), *tn->as_str(), *tp->as_str(), poly, col);
            }
        }
    }

    if (const auto* master_v = root.get("masterOutput")) {
        const auto* nid = master_v->get("nodeId");
        const auto* pl = master_v->get("portL");
        const auto* pr = master_v->get("portR");
        if (nid && pl && nid->is_str() && pl->is_str()) {
            graph.set_master_output(*nid->as_str(), *pl->as_str(), (pr && pr->is_str()) ? *pr->as_str() : *pl->as_str());
        }
    }

    if (const auto* snaps_v = root.get("snapshots")) {
        if (const auto* snaps = snaps_v->as_arr()) {
            auto& dst_snaps = graph.mutable_snapshots();
            for (size_t si = 0; si < std::min<size_t>(MX_NUM_SNAPSHOTS, snaps->size()); ++si) {
                const auto& sv = (*snaps)[si];
                if (const auto* nm = sv.get("name")) {
                    if (nm->is_str()) dst_snaps[si].name = *nm->as_str();
                }
                dst_snaps[si].entries.clear();
                if (const auto* pv = sv.get("params")) {
                    if (const auto* po = pv->as_obj()) {
                        for (const auto& [dotted, val] : *po) {
                            const size_t dot = dotted.find('.');
                            if (dot == std::string::npos) continue;
                            dst_snaps[si].entries.push_back({
                                dotted.substr(0, dot),
                                dotted.substr(dot + 1),
                                static_cast<float>(val.as_num(0.0))
                            });
                        }
                    }
                }
            }
        }
    }

    graph.rebuild_schedule();
    return true;
}

} // namespace mx
