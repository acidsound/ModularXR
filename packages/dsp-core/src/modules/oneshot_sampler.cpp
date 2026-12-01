#include "mx/modules.hpp"
#include "mx/dsp_utils.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>
#include <vector>

namespace {

struct OneshotSamplerState {
    double sample_rate = 48000.0;
    float pitch_oct = 0.0f;
    float start_norm = 0.0f;
    float decay = 0.72f;
    float drive = 0.25f;
    int bank = 0; // 0: KICK, 1: SNARE, 2: HAT, 3: CHORD/PCM
    bool reverse = false;

    std::vector<float> custom_pcm;
    double play_pos = -1.0;
    float env_vel = 1.0f;
    mx::SchmittTrigger trig;
};

const MxPortSpec kPorts[] = {
    {"trig_in", "TRIG", MX_PORT_INPUT, MX_SIGNAL_GATE_TRIGGER, 14.0f, 30.0f, 0.0f},
    {"voct_in", "1V/OCT", MX_PORT_INPUT, MX_SIGNAL_PITCH_1VOCT, 52.0f, 30.0f, 0.0f},
    {"vel_in", "VEL", MX_PORT_INPUT, MX_SIGNAL_UNIPOLAR_CV, 90.0f, 30.0f, 10.0f},
    {"out", "OUT", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 90.0f, 70.0f, 0.0f}
};

const MxParamSpec kParams[] = {
    {"pitch", "PITCH", MX_CONTROL_DIAL, -2.0f, 2.0f, 0.5f, 0u, 48.0f, 36.0f, 182.0f},
    {"start", "START", MX_CONTROL_DIAL, 0.0f, 0.9f, 0.0f, 0u, 36.0f, 114.0f, 182.0f},
    {"decay", "DECAY", MX_CONTROL_DIAL, 0.05f, 1.0f, 0.72f, 0u, 36.0f, 36.0f, 118.0f},
    {"drive", "DRIVE", MX_CONTROL_DIAL, 0.0f, 1.0f, 0.25f, 0u, 36.0f, 114.0f, 118.0f},
    {"bank", "BANK", MX_CONTROL_LED_BUTTON, 0.0f, 3.0f, 0.0f, 4u, 22.0f, 36.0f, 90.0f},
    {"reverse", "REV", MX_CONTROL_LED_BUTTON, 0.0f, 1.0f, 0.0f, 2u, 22.0f, 114.0f, 90.0f}
};

float synth_bank_sample(int bank, double t_sec, double sr, mx::XorShift32& rng) {
    (void)sr;
    const double two_pi = 2.0 * std::numbers::pi_v<double>;
    switch (bank) {
        case 0: { // Analog punch kick
            const double env = std::exp(-t_sec * 9.5);
            const double f = 48.0 + 165.0 * std::exp(-t_sec * 38.0);
            return static_cast<float>(std::sin(two_pi * f * t_sec) * env);
        }
        case 1: { // Crispy snare
            const double tone = std::sin(two_pi * 185.0 * t_sec) * std::exp(-t_sec * 18.0);
            const double noise = rng.next_bipolar() * std::exp(-t_sec * 12.0);
            return static_cast<float>(0.55 * tone + 0.65 * noise);
        }
        case 2: // Metallic hat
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
        case 4: st->bank = std::min(3, static_cast<int>(std::round(n * 3.0f))); break;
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
    if (output_poly) output_poly[0] = 1u;

    mx::XorShift32 rng;
    rng.seed(static_cast<uint32_t>((ctx ? ctx->prng_seed : 99u) ^ 0xA511E9B3u));

    const double bank_len_samples = st->custom_pcm.empty() ? (sr * 0.65 * st->decay) : static_cast<double>(st->custom_pcm.size());

    for (uint32_t i = 0; i < num_frames; ++i) {
        const uint32_t base = i * MX_MAX_POLY_CHANNELS;
        if (st->trig.process(inputs[0][base])) {
            st->play_pos = st->reverse
                ? std::max(0.0, bank_len_samples * (1.0 - st->start_norm) - 1.0)
                : bank_len_samples * st->start_norm;
            st->env_vel = has_vel ? mx::clampf(inputs[2][base] * 0.1f, 0.05f, 1.2f) : 1.0f;
        }

        float s = 0.0f;
        if (st->play_pos >= 0.0 && st->play_pos < bank_len_samples) {
            const float rate = std::exp2(mx::clampf(inputs[1][base] + st->pitch_oct, -4.0f, 4.0f));
            if (!st->custom_pcm.empty()) {
                const uint32_t idx = std::min<uint32_t>(static_cast<uint32_t>(st->custom_pcm.size() - 1), static_cast<uint32_t>(st->play_pos));
                s = st->custom_pcm[idx];
            } else {
                const double t_sec = st->play_pos / sr;
                s = synth_bank_sample(st->bank, t_sec, sr, rng);
            }
            s = mx::fast_tanh(s * (1.0f + st->drive * 2.5f)) * st->env_vel;
            st->play_pos += st->reverse ? -static_cast<double>(rate) : static_cast<double>(rate);
            if (st->play_pos < 0.0 || st->play_pos >= bank_len_samples) st->play_pos = -1.0;
        }
        outputs[0][base] = s * MX_AUDIO_NOMINAL_V;
    }
}

const MxModuleVTable kVTable = {
    MX_ABI_VERSION,
    "OneshotSampler",
    16u,
    4u,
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

void oneshot_sampler_load_pcm(void* instance, const float* samples, uint32_t length) {
    auto* st = static_cast<OneshotSamplerState*>(instance);
    if (!st) return;
    if (!samples || length == 0u) {
        st->custom_pcm.clear();
        return;
    }
    st->custom_pcm.assign(samples, samples + length);
    st->bank = 3;
}
} // namespace mx
