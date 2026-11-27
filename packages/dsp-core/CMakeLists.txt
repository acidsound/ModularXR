cmake_minimum_required(VERSION 3.22)
project(modularxr_dsp_core LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(MX_PLUGIN_SDK_INCLUDE "${CMAKE_CURRENT_SOURCE_DIR}/../plugin-sdk/include")

set(MX_CORE_SOURCES
    src/graph.cpp
    src/mxr_json.cpp
    src/external_plugin.cpp
    src/modules/master_clock_divider.cpp
    src/modules/step_euclidean_seq.cpp
    src/modules/matrix_seq_16x4.cpp
    src/modules/cv_quantizer.cpp
    src/modules/wavetable_vco.cpp
    src/modules/multimode_ladder_filter.cpp
    src/modules/dual_vca.cpp
    src/modules/envelope_adsr.cpp
    src/modules/wavetable_vclfo.cpp
    src/modules/noise_sample_hold.cpp
    src/modules/matrix_mixer.cpp
    src/modules/oneshot_sampler.cpp
    src/modules/stereo_delay_reverb.cpp
    src/modules/air_ribbon_theremin.cpp
    src/modules/snapshot_morph_orb.cpp
    src/modules/spatial_perc_pads.cpp
    src/modules/portal_bus.cpp
    src/modules/spatial_panner_3d.cpp
    src/modules/monitor_speaker_3d.cpp
)

add_library(modularxr STATIC ${MX_CORE_SOURCES})

target_include_directories(modularxr PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
    "${MX_PLUGIN_SDK_INCLUDE}"
)

if(EMSCRIPTEN)
    target_compile_options(modularxr PUBLIC
        -O3
        -msimd128
        -fno-exceptions
        -fno-rtti
        -Wall
        -Wextra
    )

    add_executable(dsp_core_wasm bindings/wasm/wasm_exports.cpp)
    target_link_libraries(dsp_core_wasm PRIVATE modularxr)
    target_compile_options(dsp_core_wasm PRIVATE
        -O3
        -msimd128
        -fno-exceptions
        -fno-rtti
    )
    set_target_properties(dsp_core_wasm PROPERTIES
        OUTPUT_NAME "dsp-core"
        SUFFIX ".wasm"
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/dist"
    )
    target_link_options(dsp_core_wasm PRIVATE
        -O3
        -msimd128
        --no-entry
        -sSTANDALONE_WASM=1
        -sINITIAL_MEMORY=16777216
        -sALLOW_MEMORY_GROWTH=1
        -sERROR_ON_UNDEFINED_SYMBOLS=0
    )
else()
    if(ANDROID)
        target_compile_options(modularxr PUBLIC -O3 -fno-exceptions -fno-rtti -Wall -Wextra)
        if(CMAKE_ANDROID_ARCH_ABI STREQUAL "arm64-v8a")
            target_compile_options(modularxr PUBLIC -march=armv8-a+simd)
        endif()
    else()
        target_compile_options(modularxr PUBLIC -O2 -Wall -Wextra -Wpedantic)
    endif()

    enable_testing()
    add_executable(modularxr_tests tests/test_dsp_core.cpp)
    target_link_libraries(modularxr_tests PRIVATE modularxr)
    add_test(NAME modularxr_tests COMMAND modularxr_tests)
endif()
