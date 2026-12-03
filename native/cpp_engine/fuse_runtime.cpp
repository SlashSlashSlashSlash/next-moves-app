#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

extern "C" uint64_t nm_asm_fnv1a64(const uint8_t* buf, size_t len);

enum class MemoryTier {
    ACTIVE = 0,
    COMPRESSED = 1,
    PAGED_OUT = 2
};

struct FuseSlot {
    std::string id;
    size_t raw_bytes;
    size_t resident_bytes;
    uint64_t digest64;
    MemoryTier tier;
};

class FuseMemoryLadder {
public:
    explicit FuseMemoryLadder(size_t budget_mb) : budget_bytes_(budget_mb * 1024ULL * 1024ULL) {}

    void register_slot(const std::string& id, const std::string& payload) {
        uint64_t h = nm_asm_fnv1a64(reinterpret_cast<const uint8_t*>(payload.data()), payload.size());
        slots_.push_back({id, payload.size(), payload.size(), h, MemoryTier::ACTIVE});
        enforce_ladder();
    }

    void demote_background(const std::string& id) {
        for (auto& s : slots_) {
            if (s.id == id && s.tier == MemoryTier::ACTIVE) {
                s.tier = MemoryTier::COMPRESSED;
                s.resident_bytes = (s.raw_bytes * 42) / 100;
            }
        }
        enforce_ladder();
    }

    size_t total_resident() const {
        size_t sum = 0;
        for (const auto& s : slots_) sum += s.resident_bytes;
        return sum;
    }

    void print_json() const {
        std::printf("{\"engine\":\"fuse_cpp\",\"tradeExecutionEnabled\":false,\"budgetBytes\":%zu,\"residentBytes\":%zu,\"slots\":[",
                    budget_bytes_, total_resident());
        for (size_t i = 0; i < slots_.size(); ++i) {
            const auto& s = slots_[i];
            std::printf("%s{\"id\":\"%s\",\"digest64\":\"%016llx\",\"tier\":%d,\"residentBytes\":%zu}",
                        i ? "," : "", s.id.c_str(),
                        static_cast<unsigned long long>(s.digest64),
                        static_cast<int>(s.tier), s.resident_bytes);
        }
        std::printf("]}\n");
    }

private:
    void enforce_ladder() {
        for (auto& s : slots_) {
            if (total_resident() <= budget_bytes_) break;
            if (s.tier == MemoryTier::ACTIVE) {
                s.tier = MemoryTier::COMPRESSED;
                s.resident_bytes = (s.raw_bytes * 42) / 100;
            }
        }
        for (auto& s : slots_) {
            if (total_resident() <= budget_bytes_) break;
            if (s.tier == MemoryTier::COMPRESSED) {
                s.tier = MemoryTier::PAGED_OUT;
                s.resident_bytes = 0;
            }
        }
    }

    size_t budget_bytes_;
    std::vector<FuseSlot> slots_;
};

int main(int argc, char** argv) {
    FuseMemoryLadder ladder(128);
    ladder.register_slot("next_moves_ui", "NextMovesDesktop.exe#native_wpf_shell");
    ladder.register_slot("swarm_9node", "9_node_swarm_pretrain_cache");
    if (argc > 1 && std::strcmp(argv[1], "--demote") == 0) {
        ladder.demote_background("swarm_9node");
    }
    ladder.print_json();
    return 0;
}
