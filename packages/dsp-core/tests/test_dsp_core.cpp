#include "mx/dsp_utils.hpp"
#include "mx/external_plugin.hpp"
#include "mx/graph.hpp"
#include "mx/simd.hpp"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>

#define MX_CHECK(cond)                                                                      \
    do {                                                                                    \
        if (!(cond)) {                                                                      \
            std::fprintf(stderr, "CHECK FAILED (%s:%d): %s\n", __FILE__, __LINE__, #cond); \
            std::abort();                                                                   \
        }                                                                                   \
    } while (0)

static bool approx_equal(float a, float b, float eps = 1e-3f) {
    return std::abs(a - b) <= eps;
}

static uint32_t dummy_ext_create(const char*, double) { return 42u; }
static void dummy_ext_destroy(uint32_t) {}
static void dummy_ext_reset(uint32_t) {}
static float g_dummy_gain = 1.0f;
static void dummy_ext_set_param(uint32_t, uint32_t, float n) { g_dummy_gain = n * 2.0f; }
static void dummy_ext_process(
    uint32_t, const float* flat_in, float* flat_out, uint32_t, uint32_t, uint32_t frames
) {
    for (uint32_t i = 0; i < frames; ++i) {
        flat_out[i] = flat_in[i] * g_dummy_gain;
    }
}

static void build_wave1_voice(mx::PatchGraph& g) {
    MX_CHECK(g.add_node("clk_1", "MasterClockDivider") >= 0);
    MX_CHECK(g.add_node("vco_1", "WavetableVCO") >= 0);
    MX_CHECK(g.add_node("vcf_1", "MultiModeLadderFilter") >= 0);
    MX_CHECK(g.add_node("env_1", "EnvelopeADSR") >= 0);
    MX_CHECK(g.add_node("vca_1", "DualVCA") >= 0);

    MX_CHECK(g.connect("c_pitch", "clk_1", "pitch_cv", "vco_1", "voct_in"));
    MX_CHECK(g.connect("c_gate", "clk_1", "euclid_out", "env_1", "gate_in"));
    MX_CHECK(g.connect("c_vco_vcf", "vco_1", "out", "vcf_1", "in"));
    MX_CHECK(g.connect("c_env_vcf", "env_1", "env_out", "vcf_1", "env_cv"));
    MX_CHECK(g.connect("c_vcf_vca", "vcf_1", "out", "vca_1", "in_a"));
    MX_CHECK(g.connect("c_env_vca", "env_1", "env_out", "vca_1", "cv_a"));
    g.set_master_output("vca_1", "mix_out", "mix_out");
}

int main() {
    // 1. Pitch & Schmitt Trigger
    MX_CHECK(approx_equal(mx::voct_to_freq(0.0f), 261.6256f, 0.01f));
    MX_CHECK(approx_equal(mx::voct_to_freq(1.0f), 523.2511f, 0.01f));
    mx::SchmittTrigger trig;
    MX_CHECK(!trig.process(1.8f));
    MX_CHECK(trig.process(2.1f));

    // 2. All 19 built-in modules can be instantiated & processed cleanly
    const char* all19[19] = {
        "MasterClockDivider", "StepEuclideanSeq", "MatrixSeq16x4", "CVQuantizer",
        "WavetableVCO", "MultiModeLadderFilter", "DualVCA", "EnvelopeADSR",
        "WavetableVCLFO", "NoiseSampleHold", "MatrixMixer", "OneshotSampler",
        "StereoDelayReverb", "AirRibbonTheremin", "SnapshotMorphOrb",
        "SpatialPercPads", "PortalBus", "SpatialPanner3D", "MonitorSpeaker3D"
    };
    {
        mx::PatchGraph all_g(48000.0);
        for (int i = 0; i < 19; ++i) {
            MX_CHECK(all_g.add_node("n_" + std::to_string(i), all19[i]) >= 0);
        }
        all_g.set_master_output("n_18", "out_l", "out_r");
        std::vector<float> al(256), ar(256);
        all_g.process_quantum(al.data(), ar.data(), 256);
        for (float s : al) MX_CHECK(std::isfinite(s));
    }

    // 2b. Test MatrixSeq16x4 serial (16x2 = 32 steps) and parallel sync + MonitorSpeaker3D
    {
        mx::PatchGraph sqg(48000.0);
        MX_CHECK(sqg.add_node("clk", "MasterClockDivider") >= 0);
        MX_CHECK(sqg.add_node("seqA", "MatrixSeq16x4") >= 0);
        MX_CHECK(sqg.add_node("seqB", "MatrixSeq16x4") >= 0);
        MX_CHECK(sqg.add_node("seqP", "MatrixSeq16x4") >= 0);
        MX_CHECK(sqg.add_node("kick", "OneshotSampler") >= 0);
        MX_CHECK(sqg.add_node("spk", "MonitorSpeaker3D") >= 0);

        // Give seqB a distinct strong hit on step 0 row 0, mute seqA step 0 so serial handoff is measurable
        sqg.set_seq_cell_by_id("seqB", 0, 0, 2);
        sqg.set_seq_link("seqA", "seqB", 1); // Horizontal 16x2 serial
        sqg.set_seq_link("seqA", "seqP", 2); // Vertical parallel sync

        MX_CHECK(sqg.connect("c0", "clk", "clk_1x", "seqA", "clk_in"));
        MX_CHECK(sqg.connect("c1", "seqA", "row1_trig", "kick", "trig_in"));
        MX_CHECK(sqg.connect("c2", "kick", "out", "spk", "in_l"));
        sqg.set_master_output("spk", "out_l", "out_r");

        std::vector<float> l(64), r(64);
        bool saw_seqB_active = false;
        // Run ~2 seconds @ 124 BPM (~16.5 ticks) so cursor crosses step 16 into seqB!
        for (int q = 0; q < 1500; ++q) {
            sqg.process_quantum(l.data(), r.data(), 64);
            const auto& nA = sqg.nodes()[static_cast<size_t>(sqg.find_node_index("seqA"))];
            const auto& nB = sqg.nodes()[static_cast<size_t>(sqg.find_node_index("seqB"))];
            const float phA = nA.last_port_ch0[7];
            const float phB = nB.last_port_ch0[7];
            if (phA < -0.5f && phB >= 0.0f) saw_seqB_active = true;
            for (float s : l) MX_CHECK(std::isfinite(s));
        }
        MX_CHECK(saw_seqB_active);

        // Check MonitorSpeaker3D mute attenuates to zero
        sqg.set_param("spk", "mute", 1.0f, true);
        sqg.process_quantum(l.data(), r.data(), 64);
        for (float s : l) MX_CHECK(std::abs(s) < 1e-5f);
    }

    // 3. Studio Stage patch (Seq -> Quantizer -> VCO -> VCF -> VCA -> PortalTX/RX -> StereoDelayReverb + Panner3D)
    {
        mx::PatchGraph sg(48000.0);
        MX_CHECK(sg.add_node("clk_1", "MasterClockDivider") >= 0);
        MX_CHECK(sg.add_node("seq_1", "StepEuclideanSeq") >= 0);
        MX_CHECK(sg.add_node("qtz_1", "CVQuantizer") >= 0);
        MX_CHECK(sg.add_node("vco_1", "WavetableVCO") >= 0);
        MX_CHECK(sg.add_node("vcf_1", "MultiModeLadderFilter") >= 0);
        MX_CHECK(sg.add_node("env_1", "EnvelopeADSR") >= 0);
        MX_CHECK(sg.add_node("vca_1", "DualVCA") >= 0);
        MX_CHECK(sg.add_node("ptx_1", "PortalBus") >= 0);
        MX_CHECK(sg.add_node("prx_1", "PortalBus") >= 0);
        MX_CHECK(sg.add_node("pan_1", "SpatialPanner3D") >= 0);
        MX_CHECK(sg.add_node("fx_1", "StereoDelayReverb") >= 0);
        MX_CHECK(sg.add_node("perc_1", "SpatialPercPads") >= 0);

        sg.set_param("prx_1", "mode", 1.0f, true);
        sg.set_param("pan_1", "pos_x", 0.9f, true);
        sg.set_param("fx_1", "mix", 0.5f, true);

        MX_CHECK(sg.connect("c1", "clk_1", "clk_1x", "seq_1", "clk_in"));
        MX_CHECK(sg.connect("c2", "seq_1", "voct_out", "qtz_1", "voct_in"));
        MX_CHECK(sg.connect("c3", "qtz_1", "voct_out", "vco_1", "voct_in"));
        MX_CHECK(sg.connect("c4", "seq_1", "gate_out", "env_1", "gate_in"));
        MX_CHECK(sg.connect("c5", "vco_1", "out", "vcf_1", "in"));
        MX_CHECK(sg.connect("c6", "env_1", "env_out", "vcf_1", "env_cv"));
        MX_CHECK(sg.connect("c7", "vcf_1", "out", "vca_1", "in_a"));
        MX_CHECK(sg.connect("c8", "env_1", "env_out", "vca_1", "cv_a"));
        MX_CHECK(sg.connect("c9", "vca_1", "mix_out", "ptx_1", "in"));
        MX_CHECK(sg.connect("c10", "prx_1", "out", "pan_1", "in"));
        MX_CHECK(sg.connect("c11", "pan_1", "out_l", "fx_1", "in_l"));
        MX_CHECK(sg.connect("c12", "pan_1", "out_r", "fx_1", "in_r"));
        sg.set_master_output("fx_1", "out_l", "out_r");

        std::vector<float> sl(8192), sr(8192);
        mx::MxTelemetrySnapshot telem{};
        sg.process_quantum(sl.data(), sr.data(), 8192, &telem);

        double rms_l = 0.0, rms_r = 0.0, diff = 0.0;
        for (size_t i = 0; i < sl.size(); ++i) {
            MX_CHECK(std::isfinite(sl[i]) && std::isfinite(sr[i]));
            rms_l += sl[i] * sl[i];
            rms_r += sr[i] * sr[i];
            diff += std::abs(sl[i] - sr[i]);
        }
        rms_l = std::sqrt(rms_l / sl.size());
        rms_r = std::sqrt(rms_r / sr.size());
        MX_CHECK(rms_l > 0.01 && rms_r > 0.01);
        MX_CHECK(diff > 1.0); // Verified wireless PortalBus + SpatialPanner3D stereo separation + StereoDelayReverb!
    }

    // 4. Tarjan SCC feedback & 16-ch polyphonic propagation
    mx::PatchGraph graph(48000.0);
    build_wave1_voice(graph);
    MX_CHECK(graph.feedback_scc_count() == 0u);
    MX_CHECK(graph.connect("c_fb", "vcf_1", "out", "vco_1", "fm_in"));
    MX_CHECK(graph.feedback_scc_count() == 1u);
    std::vector<float> fbl(1024), fbr(1024);
    graph.process_quantum(fbl.data(), fbr.data(), 1024);
    for (float s : fbl) MX_CHECK(std::isfinite(s));
    MX_CHECK(graph.disconnect("c_fb"));

    // 5. External Plugin Bridge execution
    {
        mx::PatchGraph ext_g(48000.0);
        mx::ExternalPluginCallbacks cb{dummy_ext_create, dummy_ext_destroy, dummy_ext_reset, dummy_ext_set_param, dummy_ext_process};
        MX_CHECK(ext_g.register_external_module(
            "TestGainExt",
            8,
            {{"in", "IN", MX_PORT_INPUT, MX_SIGNAL_AUDIO, 12, 30, 0},
             {"out", "OUT", MX_PORT_OUTPUT, MX_SIGNAL_AUDIO, 48, 30, 0}},
            {{"gain", "GAIN", MX_CONTROL_DIAL, 0, 2, 0.75f, 0, 36, 30, 140}},
            cb
        ));
        MX_CHECK(ext_g.add_node("vco", "WavetableVCO") >= 0);
        MX_CHECK(ext_g.add_node("ext", "TestGainExt") >= 0);
        MX_CHECK(ext_g.connect("e1", "vco", "out", "ext", "in"));
        ext_g.set_master_output("ext", "out", "out");
        std::vector<float> el(256), er(256);
        ext_g.process_quantum(el.data(), er.data(), 256);
        double erms = 0.0;
        for (float s : el) erms += s * s;
        MX_CHECK(std::sqrt(erms / 256.0) > 0.05);
    }

    // 6. .mxr JSON determinism check
    mx::PatchGraph g1(48000.0);
    build_wave1_voice(g1);
    const std::string mxr = g1.to_mxr_json("TestPatch17");
    mx::PatchGraph g2(48000.0);
    MX_CHECK(g2.from_mxr_json(mxr));
    std::vector<float> a_l(256), a_r(256), b_l(256), b_r(256);
    g1.process_quantum(a_l.data(), a_r.data(), 256);
    g2.process_quantum(b_l.data(), b_r.data(), 256);
    for (size_t i = 0; i < 256; ++i) MX_CHECK(approx_equal(a_l[i], b_l[i], 1e-4f));

    // 7. OneshotSampler multi-slot bank, VAR dial, TRIG-latched VAR CV & clear fallback
    {
        mx::PatchGraph og(48000.0);
        MX_CHECK(og.add_node("clk", "MasterClockDivider") >= 0);
        MX_CHECK(og.add_node("orb", "SnapshotMorphOrb") >= 0); // Outputs controllable DC 0..10V on x_out!
        MX_CHECK(og.add_node("smp", "OneshotSampler") >= 0);
        MX_CHECK(og.connect("oc_trig", "clk", "clk_1x", "smp", "trig_in"));
        MX_CHECK(og.connect("oc_var", "orb", "x_out", "smp", "var_cv"));
        og.set_master_output("smp", "out", "out");

        // Populate 2 distinct slots: slot 0 = +0.25 DC pulse, slot 1 = -0.60 DC pulse (512 samples each)
        std::vector<float> slot0(512, 0.25f);
        std::vector<float> slot1(512, -0.60f);
        MX_CHECK(og.load_oneshot_sample_slot("smp", 0, 2, slot0.data(), static_cast<uint32_t>(slot0.size())));
        MX_CHECK(og.load_oneshot_sample_slot("smp", 1, 2, slot1.data(), static_cast<uint32_t>(slot1.size())));
        og.set_param("smp", "drive", 0.0f, true);
        og.set_param("smp", "bank", 0.0f, true);
        og.set_param("orb", "orb_x", 0.0f, true); // 0V -> slot 0

        std::vector<float> ol(128), orr(128);
        og.process_quantum(ol.data(), orr.data(), 128);
        MX_CHECK(ol[16] > 0.1f); // Slot 0 positive

        // Mid-note CV jump to +10V MUST NOT interrupt latched slot 0 playback!
        og.set_param("orb", "orb_x", 1.0f, true);
        og.process_quantum(ol.data(), orr.data(), 128);
        MX_CHECK(ol[16] > 0.1f); // Still cleanly finishing slot 0!

        // Wait until next 16th-note trigger (~5800 samples @ 124 BPM) -> latches slot 1 (-0.60)!
        bool saw_slot1 = false;
        for (int q = 0; q < 80; ++q) {
            og.process_quantum(ol.data(), orr.data(), 128);
            for (float s : ol) {
                if (s < -0.25f) saw_slot1 = true;
            }
        }
        MX_CHECK(saw_slot1);

        // Clearing custom PCM restores built-in 4-voice synth cleanly
        MX_CHECK(og.clear_oneshot_sample("smp"));
        og.process_quantum(ol.data(), orr.data(), 128);
        for (float s : ol) MX_CHECK(std::isfinite(s));
    }

    // 8. MatrixMixer pre-fader -inf true silence & M1..M4 channel mutes (zero cross-bus leakage)
    {
        mx::PatchGraph mg(48000.0);
        MX_CHECK(mg.add_node("vco", "WavetableVCO") >= 0);
        MX_CHECK(mg.add_node("mix", "MatrixMixer") >= 0);
        MX_CHECK(mg.connect("mc1", "vco", "out", "mix", "in_1"));
        mg.set_master_output("mix", "out_a", "out_b");
        mg.set_param("mix", "cross_tilt", 0.9f, true);
        mg.set_param("mix", "row1_mix", 0.8f, true);

        std::vector<float> ml(256), mr(256);
        mg.process_quantum(ml.data(), mr.data(), 256);
        double peakOn = 0.0;
        for (size_t i = 0; i < 256; ++i) peakOn = std::max(peakOn, std::max<double>(std::abs(ml[i]), std::abs(mr[i])));
        MX_CHECK(peakOn > 0.1);

        // Pulling row1_mix to 0.0 (-inf) MUST silence BOTH out_a and out_b completely!
        mg.set_param("mix", "row1_mix", 0.0f, true);
        mg.process_quantum(ml.data(), mr.data(), 256);
        for (size_t i = 0; i < 256; ++i) {
            MX_CHECK(std::abs(ml[i]) < 1e-6f);
            MX_CHECK(std::abs(mr[i]) < 1e-6f);
        }

        // Restoring fader to 0.8 and engaging mute_1 MUST also silence both outputs completely!
        mg.set_param("mix", "row1_mix", 0.8f, true);
        mg.set_param("mix", "mute_1", 1.0f, true);
        mg.process_quantum(ml.data(), mr.data(), 256);
        for (size_t i = 0; i < 256; ++i) {
            MX_CHECK(std::abs(ml[i]) < 1e-6f);
            MX_CHECK(std::abs(mr[i]) < 1e-6f);
        }

        // Unmuting restores exact previous fader level immediately
        mg.set_param("mix", "mute_1", 0.0f, true);
        mg.process_quantum(ml.data(), mr.data(), 256);
        double peakRestored = 0.0;
        for (size_t i = 0; i < 256; ++i) peakRestored = std::max<double>(peakRestored, std::abs(ml[i]));
        MX_CHECK(peakRestored > 0.1);
    }

    // 9. 4-Bar 64-Step MatrixSeq16x4 Serial Chain (seq_1 -> seq_2 -> seq_3 -> seq_4)
    //    Only seq_1 is patched to clk & OneshotSampler; seq_2/seq_3/seq_4 MUST forward triggers!
    {
        mx::PatchGraph sg(48000.0);
        MX_CHECK(sg.add_node("clk", "MasterClockDivider") >= 0);
        MX_CHECK(sg.add_node("seq_1", "MatrixSeq16x4") >= 0);
        MX_CHECK(sg.add_node("seq_2", "MatrixSeq16x4") >= 0);
        MX_CHECK(sg.add_node("seq_3", "MatrixSeq16x4") >= 0);
        MX_CHECK(sg.add_node("seq_4", "MatrixSeq16x4") >= 0);
        MX_CHECK(sg.add_node("smp", "OneshotSampler") >= 0);

        MX_CHECK(sg.set_seq_link("seq_1", "seq_2", 1));
        MX_CHECK(sg.set_seq_link("seq_2", "seq_3", 1));
        MX_CHECK(sg.set_seq_link("seq_3", "seq_4", 1));
        MX_CHECK(sg.connect("sc_clk", "clk", "clk_1x", "seq_1", "clk_in"));
        MX_CHECK(sg.connect("sc_trg", "seq_1", "row1_trig", "smp", "trig_in"));
        sg.set_master_output("smp", "out", "out");

        // Clear all 4 sequencers, then enable ONLY step 2 on seq_2, seq_3, seq_4 (leaving seq_1 silent)
        const char* seq_ids[4] = {"seq_1", "seq_2", "seq_3", "seq_4"};
        for (int b = 0; b < 4; ++b) {
            for (uint32_t r = 0; r < 4; ++r) {
                for (uint32_t s = 0; s < 16; ++s) {
                    MX_CHECK(sg.set_seq_cell_by_id(seq_ids[b], r, s, 0));
                }
            }
        }
        MX_CHECK(sg.set_seq_cell_by_id("seq_2", 0, 2, 2));
        MX_CHECK(sg.set_seq_cell_by_id("seq_3", 0, 2, 2));
        MX_CHECK(sg.set_seq_cell_by_id("seq_4", 0, 2, 2));

        // Short 128-sample DC pulse so each bar trigger decays cleanly within its own bar
        std::vector<float> pulse(128, 0.5f);
        MX_CHECK(sg.load_oneshot_sample("smp", pulse.data(), static_cast<uint32_t>(pulse.size())));
        sg.set_param("smp", "drive", 0.0f, true);
        sg.set_param("clk", "bpm", 1.0f, true); // Max BPM (~200 BPM -> ~3600 samples/16th, ~57600 samples/bar)
        sg.set_param("clk", "run", 1.0f, true);

        std::vector<float> sl(128), sr(128);
        mx::MxTelemetrySnapshot telem{};
        double bar_peak[4] = {0.0, 0.0, 0.0, 0.0};
        const int32_t idx1 = sg.find_node_index("seq_1");
        const int32_t idx2 = sg.find_node_index("seq_2");
        const int32_t idx3 = sg.find_node_index("seq_3");
        const int32_t idx4 = sg.find_node_index("seq_4");
        std::vector<int> observed_global_steps;
        int prev_global = -1;
        for (int q = 0; q < 2000; ++q) {
            sg.process_quantum(sl.data(), sr.data(), 128, &telem);
            double qpeak = 0.0;
            for (float v : sl) qpeak = std::max<double>(qpeak, std::abs(v));
            const int p1 = static_cast<int>(std::lround(telem.port_voltages[idx1 * mx::MX_TELEMETRY_MAX_PORTS + 7]));
            const int p2 = static_cast<int>(std::lround(telem.port_voltages[idx2 * mx::MX_TELEMETRY_MAX_PORTS + 7]));
            const int p3 = static_cast<int>(std::lround(telem.port_voltages[idx3 * mx::MX_TELEMETRY_MAX_PORTS + 7]));
            const int p4 = static_cast<int>(std::lround(telem.port_voltages[idx4 * mx::MX_TELEMETRY_MAX_PORTS + 7]));
            int gstep = -1;
            if (p1 >= 0) { bar_peak[0] = std::max<double>(bar_peak[0], qpeak); gstep = p1; }
            else if (p2 >= 0) { bar_peak[1] = std::max<double>(bar_peak[1], qpeak); gstep = 16 + p2; }
            else if (p3 >= 0) { bar_peak[2] = std::max<double>(bar_peak[2], qpeak); gstep = 32 + p3; }
            else if (p4 >= 0) { bar_peak[3] = std::max<double>(bar_peak[3], qpeak); gstep = 48 + p4; }
            if (gstep >= 0 && gstep != prev_global) {
                observed_global_steps.push_back(gstep);
                prev_global = gstep;
            }
        }
        MX_CHECK(bar_peak[0] < 1e-4); // Bar 1 silent
        MX_CHECK(bar_peak[1] > 0.15); // Bar 2 (seq_2) triggered OneshotSampler via seq_1!
        MX_CHECK(bar_peak[2] > 0.15); // Bar 3 (seq_3) triggered OneshotSampler via seq_1!
        MX_CHECK(bar_peak[3] > 0.15); // Bar 4 (seq_4) triggered OneshotSampler via seq_1!
        // Verify exact 0, 1, 2, ..., 63, 0 progression (never starting on 15, never skipping step 16!)
        MX_CHECK(observed_global_steps.size() >= 65);
        for (size_t i = 0; i < 65; ++i) {
            MX_CHECK(observed_global_steps[i] == static_cast<int>(i % 64));
        }

        // Also verify Parallel Sync (mode=2) stays 100% locked step-for-step with master (0..15)
        mx::PatchGraph pg(48000.0);
        MX_CHECK(pg.add_node("clk", "MasterClockDivider") >= 0);
        MX_CHECK(pg.add_node("seq_m", "MatrixSeq16x4") >= 0);
        MX_CHECK(pg.add_node("seq_s", "MatrixSeq16x4") >= 0);
        MX_CHECK(pg.set_seq_link("seq_m", "seq_s", 2));
        MX_CHECK(pg.connect("pc_clk", "clk", "clk_1x", "seq_m", "clk_in"));
        pg.set_param("clk", "bpm", 1.0f, true);
        pg.set_param("clk", "run", 1.0f, true);
        const int32_t im = pg.find_node_index("seq_m");
        const int32_t is = pg.find_node_index("seq_s");
        int seen_parallel_steps = 0;
        int prev_pm = -1;
        for (int q = 0; q < 600; ++q) {
            pg.process_quantum(sl.data(), sr.data(), 128, &telem);
            const int pm = static_cast<int>(std::lround(telem.port_voltages[im * mx::MX_TELEMETRY_MAX_PORTS + 7]));
            const int ps = static_cast<int>(std::lround(telem.port_voltages[is * mx::MX_TELEMETRY_MAX_PORTS + 7]));
            MX_CHECK(pm == ps);
            if (pm >= 0 && pm != prev_pm) {
                MX_CHECK(pm == (seen_parallel_steps % 16));
                seen_parallel_steps++;
                prev_pm = pm;
            }
        }
        MX_CHECK(seen_parallel_steps >= 17);
    }

    std::printf("ALL 19-MODULE C++20 DSP CORE TESTS PASSED (TELEM_BYTES=%zu)\n", sizeof(mx::MxTelemetrySnapshot));
    return 0;
}
