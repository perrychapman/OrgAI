// Native Apple silicon Studio worker. The only input is the private pipe
// from the desktop voice controller. All speaker conditioning is immutable.
#include <algorithm>
#include <atomic>
#include <charconv>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <sys/stat.h>
#include <thread>
#include <vector>
#include "qwen.h"

#ifdef ORGAI_APPLE_SILICON
bool studioMetalAvailable();
#endif

static_assert(QT_ABI_VERSION == 5 && sizeof(float) == 4);
struct Profile {
    int id;
    const char* transcript;
    const float* speaker;
    const int32_t* codes;
    int frames;
};
struct Weight { const char* file; int64_t bytes; const char* digest; };
#include "profiles.h"
static_assert(std::size(profiles) == 6 && std::size(weights) == 2);

namespace {
using Id = uint64_t;
constexpr size_t packet = 6 * 1920; // 480 ms, matching Studio's IPC bound
constexpr size_t maximum = 60 * 24000;
struct Task { Id id; const Profile* voice; float temperature; std::string text; };
std::mutex inputLock;
std::condition_variable inputChanged;
std::optional<Task> pending;
std::atomic<Id> latest{0};

void emit(const char* kind, Id id, const float* pcm = nullptr, size_t count = 0) {
    std::string payload = "null";
    if (pcm) {
        constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        auto data = reinterpret_cast<const uint8_t*>(pcm);
        const size_t bytes = count * sizeof(float);
        payload.assign("\"");
        payload.reserve(2 + ((bytes + 2) / 3) * 4);
        for (size_t i = 0; i < bytes; i += 3) {
            uint32_t v = data[i] << 16;
            if (i + 1 < bytes) v |= data[i + 1] << 8;
            if (i + 2 < bytes) v |= data[i + 2];
            payload += alphabet[v >> 18];
            payload += alphabet[(v >> 12) & 63];
            payload += i + 1 < bytes ? alphabet[(v >> 6) & 63] : '=';
            payload += i + 2 < bytes ? alphabet[v & 63] : '=';
        }
        payload += '"';
    }
    std::printf("[\"%s\",%llu,%s]\n", kind, static_cast<unsigned long long>(id), payload.c_str());
    if (std::fflush(stdout) != 0) std::_Exit(0);
}

Id number(std::string_view part) {
    Id value = 0;
    auto end = part.data() + part.size();
    auto result = std::from_chars(part.data(), end, value);
    if (result.ec != std::errc() || result.ptr != end || !value || value > 9007199254740991ULL) std::_Exit(2);
    return value;
}

// No JSON parser in the native helper. Tabs and newlines are removed from
// text in the main process. An ID on its own cancels only that generation.
void readCommands() {
    char line[4096];
    while (std::fgets(line, sizeof(line), stdin)) {
        std::string_view s(line);
        if (s.empty() || s.back() != '\n') break;
        s.remove_suffix(1);
        auto split = s.find('\t');
        Id id = number(s.substr(0, split));
        std::lock_guard<std::mutex> lock(inputLock);
        if (split == s.npos) {
            if (latest == id) { latest = 0; pending.reset(); }
            continue;
        }
        s.remove_prefix(split + 1);
        split = s.find('\t');
        if (split == s.npos) break;
        Id speaker = number(s.substr(0, split));
        const Profile* selected = nullptr;
        for (const auto& p : profiles) if (static_cast<Id>(p.id) == speaker) selected = &p;
        if (!selected) break;
        s.remove_prefix(split + 1);
        split = s.find('\t');
        if (split == s.npos) break;
        const auto delivery = s.substr(0, split);
        float temperature = delivery == "expressive" ? .64f : delivery == "conversational" ? .60f :
                            delivery == "steady" ? .55f : 0;
        s.remove_prefix(split + 1);
        if (!temperature || s.empty() || s.size() > 3200 || s.find_first_of("<>|\t\r") != s.npos) break;
        latest = id;
        pending = Task{id, selected, temperature, std::string(s)};
        inputChanged.notify_one();
    }
    std::_Exit(0); // parent gone, including during a long response
}

struct Audio {
    Id id;
    std::atomic_bool stop{false};
    std::mutex mutex;
    std::condition_variable changed;
    std::vector<float> samples;
    bool done = false;
    bool invalid = false;
    qt_status status = QT_STATUS_GENERATE_FAILED;
    explicit Audio(Id value) : id(value) {}
};

bool cancelled(void* user) {
    auto& data = *static_cast<Audio*>(user);
    return data.stop || latest != data.id;
}

// Called on the library's compute thread. Never call the library or wait
// for the output device from here. A slow client cannot grow this unbounded.
bool receive(const float* pcm, int count, void* user) {
    auto& data = *static_cast<Audio*>(user);
    if (cancelled(user)) return false;
    std::lock_guard<std::mutex> lock(data.mutex);
    if (!pcm || count <= 0 || size_t(count) > maximum - data.samples.size() ||
        !std::all_of(pcm, pcm + count, [](float x) { return std::isfinite(x) && std::abs(x) <= 4; })) {
        data.invalid = true;
        return false;
    }
    data.samples.insert(data.samples.end(), pcm, pcm + count);
    data.changed.notify_one();
    return true;
}

double similarity(const float* a, const float* b) {
    double aa = 0, bb = 0, dot = 0;
    for (int i = 0; i < 2048; i++) {
        aa += a[i] * a[i];
        bb += b[i] * b[i];
        dot += a[i] * b[i];
    }
    return dot / std::sqrt(aa * bb);
}

// Only the generated opening goes to the model's speaker encoder. The v5
// backend queues this request between codec frames on the existing context.
bool matches(qt_context* context, const Profile& speaker, const std::vector<float>& audio) {
    if (!std::any_of(audio.begin(), audio.end(), [](float v) { return std::abs(v) > .01f; })) return false;
    if (audio.size() < 4800) return true; // too little speech for the encoder
    qt_voice_ref ref{};
    const auto status = qt_extract_voice_ref(context, audio.data(), static_cast<int>(audio.size()), &ref);
    bool valid = false;
    if (status == QT_STATUS_OK && ref.ref_spk_dim == 2048 && ref.ref_spk_emb) {
        const double own = similarity(speaker.speaker, ref.ref_spk_emb);
        double other = -1;
        for (const Profile& p : profiles) {
            if (p.id != speaker.id) other = std::max(other, similarity(p.speaker, ref.ref_spk_emb));
        }
        // The same opening, context and retry policy as the CUDA worker.
        const double lead = own - other;
        const double floor = audio.size() >= 32000 ? .963 : .956;
        valid = std::isfinite(own) && (audio.size() <= packet
          ? lead >= -.001 && (audio.size() < 9600 || own >= .942)
          : lead >= -.002 && (audio.size() < 22000 || own >= floor || lead >= .008));
    }
    qt_voice_ref_free(&ref);
    return valid;
}

enum class Result { done, retry, failed, cancelled };

Result synthesize(qt_context* context, const Task& task, int attempt) {
    Audio data(task.id);
    qt_tts_params p{};
    qt_tts_default_params(&p);
    p.text = task.text.c_str();
    p.lang = "english";
    p.ref_text = task.voice->transcript;
    p.ref_spk_emb = task.voice->speaker;
    p.ref_spk_dim = 2048;
    p.ref_codes = task.voice->codes;
    p.ref_T = task.voice->frames;
    constexpr int64_t seeds[] = {24607, 7301, 311};
    p.seed = seeds[attempt];
    p.temperature = attempt == 0 ? task.temperature : .58f;
    p.top_k = 40;
    p.top_p = .94f;
    p.repetition_penalty = 1.05f;
    p.subtalker_top_k = 50;
    p.subtalker_top_p = 1;
    p.subtalker_temperature = .9f;
    p.max_new_tokens = std::clamp(2 * int(task.text.size()) + 20, 62, 700);
    p.cancel = cancelled;
    p.cancel_user_data = &data;
    p.on_chunk = receive;
    p.on_chunk_user_data = &data;
    std::thread generate([&] {
        qt_audio out{};
        const auto status = qt_synthesize(context, &p, &out);
        qt_audio_free(&out);
        std::lock_guard<std::mutex> lock(data.mutex);
        data.status = status;
        data.done = true;
        data.changed.notify_one();
    });

    size_t sent = 0;
    size_t needed = packet;
    bool rejected = false;
    while (latest == task.id) {
        std::unique_lock<std::mutex> lock(data.mutex);
        data.changed.wait(lock, [&] { return data.done || data.samples.size() >= needed; });
        if (latest != task.id || data.invalid || (data.done && data.status != QT_STATUS_OK)) break;
        const size_t end = std::min(data.samples.size(), needed);
        if (end <= sent) break;
        std::vector<float> batch(data.samples.begin() + sent, data.samples.begin() + end);
        const bool final = data.done && end == data.samples.size();
        lock.unlock();
        if (!sent && !matches(context, *task.voice, batch)) {
            if (final || needed >= 3 * packet) {
                rejected = true;
                data.stop = true;
                break;
            }
            needed += packet;
            continue;
        }
        for (size_t offset = 0; offset < batch.size() && latest == task.id; offset += packet) {
            if (task.id) emit("pcm", task.id, batch.data() + offset, std::min(packet, batch.size() - offset));
        }
        sent = end;
        needed = sent + packet;
        if (final) break;
    }
    generate.join();
    if (latest != task.id) return Result::cancelled;
    if (rejected && !sent && !data.invalid) return Result::retry;
    if (data.invalid || data.status != QT_STATUS_OK || !sent || sent != data.samples.size() ||
        sent >= size_t(p.max_new_tokens - 1) * 1920) return Result::failed;
    return Result::done;
}
} // namespace

int main(int argc, char** argv) {
    if (argc != 2) return 2;
    qt_log_set([](qt_log_level, const char*, void*) {}, nullptr);
    if (std::strncmp(qt_version(), "6fae929", 7)) return 3;
    if (std::strcmp(argv[1], "--probe") == 0) {
        std::puts("OrgAI Studio Metal ABI 5");
        return 0;
    }
    bool qualifyCPU = false;
#ifdef ORGAI_APPLE_SILICON
    const bool hasGPU = studioMetalAvailable();
    const char* backend = hasGPU ? "MTL0" : "CPU";
    if (std::strcmp(argv[1], "--device") == 0) {
        std::puts(backend);
        return 0;
    }
    // Only the explicit, offline qualification command may run on a
    // virtual machine. Desktop launches never inherit this variable.
    qualifyCPU = !hasGPU && std::getenv("ORGAI_STUDIO_CPU_CHECK") != nullptr;
    if (!hasGPU && !qualifyCPU) return 4;
    if (setenv("GGML_BACKEND", backend, 1) != 0) return 4;
#endif
    const std::string root(argv[1]);
    struct stat st{};
    if (root.empty() || root[0] != '/' || lstat(root.c_str(), &st) || !S_ISDIR(st.st_mode)) return 4;
    const std::string talker = root + "/" + weights[0].file;
    const std::string codec = root + "/" + weights[1].file;
    for (const auto& w : weights) {
        if (lstat((root + "/" + w.file).c_str(), &st) || !S_ISREG(st.st_mode) || st.st_size != w.bytes) return 4;
    }
    qt_init_params options{};
    qt_init_default_params(&options);
    options.talker_path = talker.c_str();
    options.codec_path = codec.c_str();
    options.max_batch = 1;
    qt_context* context = qt_init(&options);
    if (!context || qt_num_codebooks(context) != 16 || std::strcmp(qt_model_type(context), "base")) return 5;
    if (!qualifyCPU) {
        const Task hello{0, &profiles[0], .64f, "Got it. Give me a moment."};
        Result warm = Result::retry;
        for (int attempt = 0; attempt < 3 && warm == Result::retry; ++attempt) {
            warm = synthesize(context, hello, attempt);
        }
        if (warm != Result::done) return 6;
    }
    std::thread(readCommands).detach();
    emit("ready", 0);
    for (;;) {
        std::unique_lock<std::mutex> lock(inputLock);
        inputChanged.wait(lock, [] { return pending.has_value(); });
        Task task = std::move(*pending);
        pending.reset();
        lock.unlock();
        for (int attempt = 0; attempt < 3 && latest == task.id; attempt++) {
            const Result result = synthesize(context, task, attempt);
            if (result == Result::cancelled || latest != task.id) break;
            if (result == Result::retry && attempt < 2) continue;
            emit(result == Result::done ? "done" : result == Result::retry ? "unstable" : "failed", task.id);
            break;
        }
    }
}
