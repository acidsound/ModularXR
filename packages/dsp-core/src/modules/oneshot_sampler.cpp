#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>
#include <vector>

namespace {

constexpr uint32_t kMaxSampleSlots = 16u;

struct OneshotSamplerState {
    double sample_rate = 48000.0;
    float pitch_oct = 0.0f;
    float start_norm = 0.0f;
    float decay = 0.72f;
    float drive = 0.25f;
    float var_norm = 0.0f; // [0..1] base variant selector (builtin 0..3 or custom 0..slot_count-1)
    bool reverse = false;

    std::vector<std::vector<float>> custom_slots;
    uint32_t custom_slot_count = 0u;
    uint32_t latched_slot = 0u;
    bool latched_is_custom = false;

    double play_pos = -1.0;
    float env_vel = 1.0f;
    mx::SchmittTrigger trig;
};

const MxPortSpec kPorts[] = {
    {"trig_in", "TRIG", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 14.0f, 30.0f, 0.0f},
    {"voct_in", "1V/OCT", MX_PORT_INPUT, MX_SIGNAL_PITCH_1VOCT, 52.0f, 30.0f, 0.0f},
    {"vel_in", "VEL", MX_PORT_INPUT, MX_SIGNAL_UNIPOLAR_CV, 90.0f, 30.0f, 10.0f},
    {"var_cv", "VAR CV", MX_PORT_INPUT, MX_SIGNAL_BIPOLAR_CV, 14.0f, 70.0f, 0.0f},
    {"out", "OUT", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 90.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"pitch", "PITCH", MX_CONTROL_DIAL, -2.0f, 2.0f, 0.5f, 0u, 48.0f, 36.0f, 182.0f},
    {"start", "START", MX_CONTROL_DIAL, 0.0f, 0.9f, 0.0f, 0u, 36.0f, 114.0f, 182.0f},
    {"decay", "DECAY", MX_CONTROL_DIAL, 0.05f, 1.0f, 0.72f, 0u, 36.0f, 36.0f, 118.0f},
    {"drive", "DRIVE", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.25f, 0u, 36.0f, 114.0f, 118.0f},
    {"bank", "VAR", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.0f, 0u, 36.0f, 36.0f, 90.0f},
    {"reverse", "REV", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 114.0f, 90.0f}
};

int32_t find_populated_slot(const OneshotSamplerState& st, uint32_t desired) {
    const uint32_t count = std::min<uint32_t>(st.custom_slot_count, static_cast<uint32_t>(st.custom_slots.size()));
    if (count == 0u) return -1;
    const uint32_t clamped = std::min(desired, count - 1u);
    if (!st.custom_slots[clamped].empty()) return static_cast<int32_t>(clamped);
    for (uint32_t dist = 1u; dist < count; ++dist) {
        if (clamped >= dist && !st.custom_slots[clamped - dist].empty()) {
            return static_cast<int32_t>(clamped - dist);
        }
        if (clamped + dist < count && !st.custom_slots[clamped + dist].empty()) {
            return static_cast<int32_t>(clamped + dist);
        }
    }
    return -1;
}

float synth_bank_sample(uint32_t bank, double t_sec, double sr, mx::XorShift32& rng) {
    (void)sr;
    const double two_pi = 2.0 * std::numbers::pi_v<double>;
    switch (bank) {
        case 0u: { // Analog punch kick
            const double env = std::exp(-t_sec * 9.5);
            const double f = 48.0 + 165.0 * std::exp(-t_sec * 38.0);
            return static_cast<float>(std::sin(two_pi * f * t_sec) * env);
        }
        case 1u: { // Crispy snare
            const double tone = std::sin(two_pi * 185.0 * t_sec) * std::exp(-t_sec * 18.0);
            const double noise = rng.next_bipolar() * std::exp(-t_sec * 12.0);
            return static_cast<float>(0.55 * tone + 0.65 * noise);
        }
        case 2u: // Metallic hat
            return rng.next_bipolar() * static_cast<float>(std::exp(-t_sec * 36.0));
        default: { // FM chord stab
            const double env = std::exp(-t_sec * 4.5);
            const double f1 = std::sin(two_pi * 261.63 * t_sec);
            const double f2 = std::sin(two_pi * 311.13 * t_sec);
            const double f3 = std::sin(two_pi * 392.00 * t_sec);
            return static_cast<float>((f1 + f2 + f3) * 0.33 * env);
        }
    }
}

void* create_fn(double sr) {
    auto* st = new OneshotSamplerState();
    st->sample_rate = sr > 1000.0 ? sr : 48000.0;
    return st;
}

void destroy_fn(void* inst) { delete static_cast<OneshotSamplerState*>(inst); }

void reset_fn(void* inst) {
    auto* st = static_cast<OneshotSamplerState*>(inst);
    st->play_pos = -1.0;
    st->trig.reset();
}

void set_param_fn(void* inst, uint32_t idx, float norm) {
    auto* st = static_cast<OneshotSamplerState*>(inst);
    const float n = mx::clampf(norm, 0.0f, 1.0f);
    switch (idx) {
        case 0: st->pitch_oct = (n - 0.5f) * 4.0f; break;
        case 1: st->start_norm = n * 0.9f; break;
        case 2: st->decay = 0.05f + n * 0.95f; break;
        case 3: st->drive = n; break;
        case 4: st->var_norm = n; break;
        case 5: st->reverse = n >= 0.5f; break;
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
    auto* st = static_cast<OneshotSamplerState*>(inst);
    const double sr = (ctx && ctx->sample_rate > 1000.0) ? ctx->sample_rate : st->sample_rate;
    const bool has_vel = input_poly && input_poly[2] > 0;
    const bool has_var_cv = input_poly && input_poly[3] > 0;
    if (output_poly) output_poly[0] = 1u;

    mx::XorShift32 rng;
    rng.seed(static_cast<uint32_t>((ctx ? ctx->prng_seed : 99u) ^ 0xA511E9B3u));

    auto active_len_samples = [&]() -> double {
        if (st->latched_is_custom &&
            st->latched_slot < st->custom_slots.size() &&
            !st->custom_slots[st->latched_slot].empty()) {
            return static_cast<double>(st->custom_slots[st->latched_slot].size());
        }
        return sr * 0.65 * st->decay;
    };

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;

        // Latch variant slot strictly on TRIG IN rising edge (prevents mid-hit clicks/tearing)
        if (st->trig.process(inputs[0][base])) {
            const float var_cv_v = has_var_cv ? inputs[3][base] : 0.0f;
            const float eff_var = mx::clampf(st->var_norm + var_cv_v * 0.1f, 0.0f, 1.0f);

            if (st->custom_slot_count > 0u) {
                const uint32_t max_idx = st->custom_slot_count - 1u;
                const uint32_t target = (max_idx == 0u)
                    ? 0u
                    : std::min(max_idx, static_cast<uint32_t>(std::round(eff_var * static_cast<float>(max_idx))));
                const int32_t resolved = find_populated_slot(*st, target);
                if (resolved >= 0) {
                    st->latched_is_custom = true;
                    st->latched_slot = static_cast<uint32_t>(resolved);
                } else {
                    st->latched_is_custom = false;
                    st->latched_slot = std::min(3u, static_cast<uint32_t>(std::round(eff_var * 3.0f)));
                }
            } else {
                st->latched_is_custom = false;
                st->latched_slot = std::min(3u, static_cast<uint32_t>(std::round(eff_var * 3.0f)));
            }

            const double len = active_len_samples();
            st->play_pos = st->reverse
                ? std::max(0.0, len * (1.0 - st->start_norm) - 1.0)
                : len * st->start_norm;
            st->env_vel = has_vel ? mx::clampf(inputs[2][base] * 0.1f, 0.05f, 1.2f) : 1.0f;
        }

        float s = 0.0f;
        const double len = active_len_samples();
        if (st->play_pos >= 0.0 && st->play_pos < len) {
            const float rate = std::exp2(mx::clampf(inputs[1][base] + st->pitch_oct, -4.0f, 4.0f));
            if (st->latched_is_custom &&
                st->latched_slot < st->custom_slots.size() &&
                !st->custom_slots[st->latched_slot].empty()) {
                const auto& pcm = st->custom_slots[st->latched_slot];
                const uint32_t idx0 = std::min<uint32_t>(
                    static_cast<uint32_t>(pcm.size() - 1u),
                    static_cast<uint32_t>(st->play_pos)
                );
                const uint32_t idx1 = std::min<uint32_t>(
                    static_cast<uint32_t>(pcm.size() - 1u),
                    idx0 + 1u
                );
                const float frac = static_cast<float>(st->play_pos - static_cast<double>(idx0));
                s = pcm[idx0] + (pcm[idx1] - pcm[idx0]) * frac;
            } else {
                const double t_sec = st->play_pos / sr;
                s = synth_bank_sample(st->latched_slot, t_sec, sr, rng);
            }
            s = mx::fast_tanh(s * (1.0f + st->drive * 2.5f)) * st->env_vel;
            st->play_pos += st->reverse ? -static_cast<double>(rate) : static_cast<double>(rate);
            if (st->play_pos < 0.0 || st->play_pos >= len) st->play_pos = -1.0;
        }
        outputs[0][base] = s * MX_AUDIO_NOMINAL_V;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "OneshotSampler",
    16u,
    5u,
    kPorts,
    6u,
    kParams,
    create_fn,
    destroy_fn,
    reset_fn,
    set_param_fn,
    process_fn
};

} // namespace

namespace mx {
const MxModuleVTable* get_oneshot_sampler_vtable() { return &kVTable; }

void oneshot_sampler_clear_pcm(void* instance) {
    auto* st = static_cast<OneshotSamplerState*>(instance);
    if (!st) return;
    st->custom_slots.clear();
    st->custom_slot_count = 0u;
    st->latched_is_custom = false;
    st->play_pos = -1.0;
}

void oneshot_sampler_load_pcm(void* instance, const float* samples, uint32_t length) {
    auto* st = static_cast<OneshotSamplerState*>(instance);
    if (!st) return;
    if (!samples || length == 0u) {
        oneshot_sampler_clear_pcm(instance);
        return;
    }
    st->custom_slots.resize(1u);
    st->custom_slots[0].assign(samples, samples + length);
    st->custom_slot_count = 1u;
}

void oneshot_sampler_load_pcm_slot(
    void* instance,
    uint32_t slot_idx,
    uint32_t total_slots,
    const float* samples,
    uint32_t length
) {
    auto* st = static_cast<OneshotSamplerState*>(instance);
    if (!st) return;
    if (total_slots == 0u) {
        oneshot_sampler_clear_pcm(instance);
        return;
    }
    const uint32_t clamped_total = std::min<uint32_t>(kMaxSampleSlots, std::max<uint32_t>(1u, total_slots));
    if (slot_idx >= clamped_total) return;
    if (st->custom_slots.size() != clamped_total) {
        st->custom_slots.resize(clamped_total);
    }
    st->custom_slot_count = clamped_total;
    if (!samples || length == 0u) {
        st->custom_slots[slot_idx].clear();
    } else {
        st->custom_slots[slot_idx].assign(samples, samples + length);
    }
}
} // namespace mx
