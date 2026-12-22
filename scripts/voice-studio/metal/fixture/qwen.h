#pragma once
// A deterministic test double for the functions used by the bridge.
// No GGML weights, microphone, GPU, or external libraries are involved.
#include <chrono>
#include <thread>
#include <cmath>
#include <cstring>
#include <cstdint>
#include <cstdlib>
#define QT_ABI_VERSION 5

enum qt_log_level { QT_LOG_ERROR };
enum qt_status { QT_STATUS_OK, QT_STATUS_CANCELLED, QT_STATUS_GENERATE_FAILED };
struct qt_context { const float* speaker; };
struct qt_init_params { const char* talker_path; const char* codec_path; int max_batch; };
struct qt_tts_params {
    const char* text;
    const char* lang;
    const char* ref_text;
    const float* ref_spk_emb;
    const int32_t* ref_codes;
    int ref_spk_dim, ref_T, top_k, subtalker_top_k, max_new_tokens;
    float temperature, top_p, repetition_penalty, subtalker_temperature, subtalker_top_p;
    int64_t seed;
    bool (*on_chunk)(const float*, int, void*);
    bool (*cancel)(void*);
    void* cancel_user_data;
    void* on_chunk_user_data;
};
struct qt_voice_ref { const float* ref_spk_emb; int ref_spk_dim; };
struct qt_audio {};
inline void qt_log_set(void (*)(qt_log_level, const char*, void*), void*) {}
inline const char* qt_version() { return "6fae929 (fixture)"; }
inline void qt_init_default_params(qt_init_params*) {}
inline void qt_tts_default_params(qt_tts_params*) {}
inline qt_context* qt_init(qt_init_params* p) {
    static qt_context q{};
    return p->max_batch == 1 && p->talker_path && p->codec_path ? &q : nullptr;
}
inline int qt_num_codebooks(qt_context*) { return 16; }
inline const char* qt_model_type(qt_context*) { return "base"; }
inline void qt_audio_free(qt_audio*) {}
inline void qt_voice_ref_free(qt_voice_ref*) {}
inline qt_status qt_extract_voice_ref(qt_context* q, const float* pcm, int count, qt_voice_ref* ref) {
    static float invalid[2048]{};
    ref->ref_spk_emb = pcm[0] < 0 ? invalid : q->speaker;
    ref->ref_spk_dim = 2048;
    return count > 0 ? QT_STATUS_OK : QT_STATUS_GENERATE_FAILED;
}
inline qt_status qt_synthesize(qt_context* q, const qt_tts_params* p, qt_audio*) {
    if (!p->ref_text || !p->ref_spk_emb || !p->ref_codes || p->ref_T < 12 || p->ref_spk_dim != 2048 ||
        !p->on_chunk || !p->cancel || std::strcmp(p->lang, "english") || p->top_k != 40 || p->subtalker_top_k != 50)
        return QT_STATUS_GENERATE_FAILED;
    q->speaker = p->ref_spk_emb;
    const bool slow = !std::strcmp(p->text, "slow");
    const bool retry = !std::strcmp(p->text, "retry") && p->seed == 24607;
    const bool bad = !std::strcmp(p->text, "unstable") || retry;
    float buf[1920];
    for (int i = 0; i < (slow ? 150 : 14); ++i) {
        if (p->cancel(p->cancel_user_data)) return QT_STATUS_CANCELLED;
        for (auto& value : buf) value = bad ? -.1f : float(p->ref_T) / 1000;
        if (!std::strcmp(p->text, "invalid")) buf[0] = NAN;
        if (!p->on_chunk(buf, 1920, p->on_chunk_user_data)) return QT_STATUS_CANCELLED;
        if (slow) std::this_thread::sleep_for(std::chrono::milliseconds(25));
    }
    return QT_STATUS_OK;
}
