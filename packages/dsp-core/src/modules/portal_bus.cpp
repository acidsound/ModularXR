#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"
#include "mx/simd.hpp"

#include <algorithm>
#include <cmath>

namespace {

struct PortalBusState {
    float gain = 1.0f;
    uint32_t channel = 0u; // 0=A, 1=B, 2=C, 3=D
    bool is_rx = false;    // false=TX, true=RX
};

const MxPortSpec kPorts[] = {
    {"in", "TX IN", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 14.0f, 32.0f, 0.0f},
    {"out", "RX OUT", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 50.0f, 32.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"gain", "LEVEL", MX_CONTROL_DIAL, 0.0f, 1.5f, 0.6667f, 0u, 36.0f, 32.0f, 178.0f},
    {"channel", "BUS", MX_CONTROL_LED_BUTTON, 0.0f, 3.0f, 0.0f, 4u, 22.0f, 32.0f, 128.0f},
    {"mode", "TX/RX", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 32.0f, 92.0f}
};

void* create_fn(double) { return new PortalBusState(); }
void destroy_fn(void* inst) { delete static_cast<PortalBusState*>(inst); }
void reset_fn(void*) {}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<PortalBusState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->gain = n * 1.5f; break;
        case 1: st->channel = std::min(3u, static_cast<uint32_t>(std::round(n * 3.0f))); break;
        case 2: st->is_rx = n >= 0.5f; break;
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
    const MxProcessContext* ctx
) {
    auto* st = static_cast<PortalBusState*>(inst);
    constexpr uint32_t kBusStride = 64u * MX_MAX_POLY_CHANNELS;

    if (!ctx || !ctx->portal_buses || !ctx->portal_poly) {
        for (uint32_t i = 0; i < num_frames * MX_MAX_POLY_CHANNELS; ++i) outputs[0][i] = 0.0f;
        return;
    }

    float* bus = ctx->portal_buses + st->channel * kBusStride;
    const uint32_t start_off = static_cast<uint32_t>(ctx->sample_offset & 63u);

    if (!st->is_rx) {
        const uint8_t in_p = std::max<uint8_t>(1u, input_poly ? input_poly[0] : 1u);
        ctx->portal_poly[st->channel] = std::max(ctx->portal_poly[st->channel], in_p);
        if (output_poly) output_poly[0] = in_p;

        for (uint32_t i = 0; i < num_frames; ++i) {
            const uint32_t f_bus = (start_off + i) & 63u;
            const uint32_t b_row = f_bus * MX_MAX_POLY_CHANNELS;
            const uint32_t i_row = i * MX_MAX_POLY_CHANNELS;
            for (uint32_t ch = 0; ch < in_p; ++ch) {
                const float v = inputs[0][i_row + ch] * st->gain;
                bus[b_row + ch] += v;
                outputs[0][i_row + ch] = v;
            }
        }
    } else {
        const uint8_t rx_p = std::max<uint8_t>(1u, ctx->portal_poly[st->channel]);
        if (output_poly) output_poly[0] = rx_p;
        for (uint32_t i = 0; i < num_frames; ++i) {
            const uint32_t f_bus = (start_off + i) & 63u;
            const uint32_t b_row = f_bus * MX_MAX_POLY_CHANNELS;
            const uint32_t o_row = i * MX_MAX_POLY_CHANNELS;
            for (uint32_t ch = 0; ch < rx_p; ++ch) {
                outputs[0][o_row + ch] = bus[b_row + ch] * st->gain;
            }
        }
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "PortalBus",
    8u,
    2u,
    kPorts,
    3u,
    kParams,
    create_fn,
    destroy_fn,
    reset_fn,
    set_param_fn,
    process_fn
};

} // namespace

namespace mx {
const MxModuleVTable* get_portal_bus_vtable() { return &kVTable; }
} // namespace mx
