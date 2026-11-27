#pragma once

#include <string>

namespace mx {

class PatchGraph;

std::string serialize_graph_to_mxr(const PatchGraph& graph, const std::string& title);
bool deserialize_graph_from_mxr(PatchGraph& graph, const std::string& json_text);

} // namespace mx
