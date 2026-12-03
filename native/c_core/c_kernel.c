#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define TRADE_EXECUTION_ENABLED 0
#define NM_INPUT_DIM 8
#define NM_HIDDEN_DIM 16
#define NM_SWARM_NODES 5
#define NM_MAX_FAIL_STREAK 8
#define NM_ECE_BINS 10

#define NM_BINSNAP1_MAGIC "BINSNAP1"
#define NM_BINSNAP2_MAGIC "BINSNAP2"
#define NM_BINSNAP1_HEADER_BYTES 44u
#define NM_BINSNAP2_HEADER_BYTES 24u
#define NM_BINSNAP2_PAYLOAD_FIXED_BYTES 32u

typedef struct {
    double open_time_ms;
    double open;
    double high;
    double low;
    double close;
    double volume;
} NmBar;

typedef struct {
    double open_time_ms;
    double radiation_mj_m2;
    double anomaly_pct;
} NmSolarPoint;

typedef struct {
    int32_t guess_index;
    int32_t horizon_sec;
    int32_t predicted_dir; /* -1 = DOWN, 0 = FLAT, 1 = UP */
    int32_t realized_dir;  /* -1 = DOWN, 0 = FLAT, 1 = UP */
    int32_t correct;
    int32_t slight_increase;
    double predicted01;
    double realized01;
    double logit;
    double residual_error;
    double rvol;
    double noise_ratio;
} NmAuditItem;

typedef struct {
    int32_t total_guesses;
    int32_t correct_count;
    double accuracy_pct;
    double cold_start_accuracy_pct;
    double improvement_pct;
    double brier_score;
    double ece;
    double rvol_latest;
    int32_t rvol_spike_count;
    double noise_change_pct;
    int32_t slight_increase_count;
    double slight_increase_rate_pct;
    double solar_avg_mj_m2;
    double solar_anomaly_pct;
    double calibrated_weights[NM_INPUT_DIM];
    uint64_t final_word64;
    double final_score;
    double final_punishment;
    int32_t total_rollbacks;
} NmPretrainSummary;

typedef struct {
    double best_lr;
    double best_momentum;
    double best_l2;
    double best_temperature;
    double best_enter_deadband;
    double best_exit_deadband;
    double brier_score;
    double ece;
    double flip_flop_rate;
    double accuracy_pct;
    double objective_loss;
} NmSweetSpotResult;

typedef struct {
    uint32_t step;
    uint32_t version;
    uint64_t word64;
    double score;
    double residual_error;
} NmVaultRecord;

typedef struct {
    double rvol_latest;
    double rvol_max;
    int32_t rvol_spike_count;
    double z_score;
    double volume_z_score;
    double price_change_pct;
    double last_price;
    double microstructure_score;
    double news_score;
    double composite_score;
    int32_t surge_detected;
} NmRvolMetrics;

static inline double nm_clamp01(double v) {
    if (!isfinite(v)) return 0.0;
    if (v < 0.0) return 0.0;
    if (v > 1.0) return 1.0;
    return v;
}

static inline double nm_clamp(double v, double lo, double hi) {
    if (!isfinite(v)) return lo;
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static inline double nm_sigmoid(double z) {
    double c = nm_clamp(z, -24.0, 24.0);
    return 1.0 / (1.0 + exp(-c));
}

static inline double nm_safe_logit(double p) {
    double c = nm_clamp(p, 1e-4, 1.0 - 1e-4);
    return log(c / (1.0 - c));
}

static inline uint32_t nm_read_u32_le(const uint8_t *p) {
    return ((uint32_t)p[0]) |
           ((uint32_t)p[1] << 8) |
           ((uint32_t)p[2] << 16) |
           ((uint32_t)p[3] << 24);
}

static inline uint64_t nm_read_u64_le(const uint8_t *p) {
    return ((uint64_t)nm_read_u32_le(p)) |
           (((uint64_t)nm_read_u32_le(p + 4)) << 32);
}

static inline double nm_read_f64_le(const uint8_t *p) {
    uint64_t u = nm_read_u64_le(p);
    double d = 0.0;
    memcpy(&d, &u, sizeof(d));
    return d;
}

static inline void nm_write_u32_le(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xffu);
    p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu);
    p[3] = (uint8_t)((v >> 24) & 0xffu);
}

static inline void nm_write_u64_le(uint8_t *p, uint64_t v) {
    nm_write_u32_le(p, (uint32_t)(v & 0xffffffffu));
    nm_write_u32_le(p + 4, (uint32_t)((v >> 32) & 0xffffffffu));
}

static inline void nm_write_f64_le(uint8_t *p, double d) {
    uint64_t u = 0;
    memcpy(&u, &d, sizeof(u));
    nm_write_u64_le(p, u);
}

/* ============================================================================
 * IEEE 802.3 CRC32 & XTEA-CTR Authenticated Binary Vault (BINSNAP2 / BINSNAP1)
 * ============================================================================ */

static const uint32_t NM_VAULT_ROOT_KEY[4] = {
    0x4e455854u, /* "NEXT" */
    0x4d4f5645u, /* "MOVE" */
    0x53564155u, /* "SVAU" */
    0x4c543032u  /* "LT02" */
};

uint32_t nm_crc32_ieee_update(uint32_t crc_state, const uint8_t *data, size_t len) {
    uint32_t crc = crc_state ^ 0xffffffffu;
    for (size_t i = 0; i < len; ++i) {
        crc ^= (uint32_t)data[i];
        for (int b = 0; b < 8; ++b) {
            uint32_t mask = (uint32_t)(-(int32_t)(crc & 1u));
            crc = (crc >> 1) ^ (0xedb88320u & mask);
        }
    }
    return crc ^ 0xffffffffu;
}

uint32_t nm_crc32_ieee(const uint8_t *data, size_t len) {
    return nm_crc32_ieee_update(0u, data, len);
}

static void nm_xtea_encrypt_block(uint32_t v0_in, uint32_t v1_in, const uint32_t key[4], uint32_t *out0, uint32_t *out1) {
    uint32_t v0 = v0_in;
    uint32_t v1 = v1_in;
    uint32_t sum = 0u;
    const uint32_t delta = 0x9e3779b9u;
    for (int i = 0; i < 32; ++i) {
        v0 += (((v1 << 4) ^ (v1 >> 5)) + v1) ^ (sum + key[sum & 3u]);
        sum += delta;
        v1 += (((v0 << 4) ^ (v0 >> 5)) + v0) ^ (sum + key[(sum >> 11) & 3u]);
    }
    *out0 = v0;
    *out1 = v1;
}

static void nm_derive_vault_subkey(uint32_t version, uint32_t nonce, const uint32_t root_key[4], uint32_t subkey[4]) {
    subkey[0] = root_key[0] ^ ((version ^ 0x9e3779b9u) * 0x85ebca6bu);
    subkey[1] = root_key[1] ^ ((nonce ^ 0xc2b2ae35u) * 0x27d4eb2fu);
    subkey[2] = root_key[2] ^ ((version << 13) | (version >> 19)) ^ nonce;
    subkey[3] = root_key[3] ^ ((nonce << 7) | (nonce >> 25)) ^ version;
}

uint32_t nm_derive_vault_nonce(uint32_t version, uint64_t word64, uint32_t weight_count) {
    uint32_t lo = (uint32_t)(word64 & 0xffffffffu);
    uint32_t hi = (uint32_t)((word64 >> 32) & 0xffffffffu);
    return ((version ^ 0x4e4d5632u) * 0x9e3779b1u) ^
           ((lo ^ hi) * 0x85ebca6bu) ^
           (weight_count * 0xc2b2ae35u);
}

void nm_xtea_ctr_crypt(uint32_t version, uint32_t nonce, const uint32_t *custom_root_key, const uint8_t *in_buf, uint8_t *out_buf, size_t len) {
    const uint32_t *rk = custom_root_key ? custom_root_key : NM_VAULT_ROOT_KEY;
    uint32_t subkey[4];
    nm_derive_vault_subkey(version, nonce, rk, subkey);

    uint32_t counter = 0u;
    for (size_t offset = 0; offset < len; offset += 8u) {
        uint32_t k0 = 0u, k1 = 0u;
        nm_xtea_encrypt_block(nonce, counter, subkey, &k0, &k1);
        uint8_t block[8];
        nm_write_u32_le(block, k0);
        nm_write_u32_le(block + 4, k1);
        size_t limit = len - offset;
        if (limit > 8u) limit = 8u;
        for (size_t j = 0; j < limit; ++j) {
            out_buf[offset + j] = in_buf[offset + j] ^ block[j];
        }
        counter += 1u;
    }
}

/* Pack BINSNAP2 byte-for-byte compatible with lib/binary-vault.ts.
 * Returns total bytes written (>0), or -1 on invalid args / small buffer / safety lock. */
int32_t nm_pack_binsnap2(
    uint32_t version,
    uint64_t word64,
    double score,
    double punishment_total,
    uint32_t rollbacks,
    const double *weights,
    uint32_t weight_count,
    const uint32_t *custom_root_key,
    uint8_t *out_buf,
    size_t out_cap,
    uint32_t *out_crc32
) {
    if (TRADE_EXECUTION_ENABLED != 0) return -1;
    if (weight_count > 1000000u) return -1;
    size_t payload_len = (size_t)NM_BINSNAP2_PAYLOAD_FIXED_BYTES + (size_t)weight_count * 8u;
    size_t total_len = (size_t)NM_BINSNAP2_HEADER_BYTES + payload_len;
    if (!out_buf || out_cap < total_len) return -1;

    uint8_t *plain = (uint8_t *)malloc(payload_len);
    if (!plain) return -1;

    double clean_score = isfinite(score) ? score : 0.0;
    double clean_punish = isfinite(punishment_total) ? punishment_total : 0.0;
    nm_write_u64_le(plain + 0, word64);
    nm_write_f64_le(plain + 8, clean_score);
    nm_write_f64_le(plain + 16, clean_punish);
    nm_write_u32_le(plain + 24, rollbacks);
    nm_write_u32_le(plain + 28, 0u);
    for (uint32_t i = 0; i < weight_count; ++i) {
        double w = (weights && isfinite(weights[i])) ? weights[i] : 0.0;
        nm_write_f64_le(plain + NM_BINSNAP2_PAYLOAD_FIXED_BYTES + (size_t)i * 8u, w);
    }

    uint32_t nonce = nm_derive_vault_nonce(version, word64, weight_count);
    memcpy(out_buf, NM_BINSNAP2_MAGIC, 8);
    nm_write_u32_le(out_buf + 8, version);
    nm_write_u32_le(out_buf + 12, nonce);
    nm_write_u32_le(out_buf + 16, weight_count);

    uint32_t crc = nm_crc32_ieee_update(0u, out_buf, 20u);
    crc = nm_crc32_ieee_update(crc, plain, payload_len);
    nm_write_u32_le(out_buf + 20, crc);

    nm_xtea_ctr_crypt(version, nonce, custom_root_key, plain, out_buf + NM_BINSNAP2_HEADER_BYTES, payload_len);
    free(plain);

    if (out_crc32) *out_crc32 = crc;
    return (int32_t)total_len;
}

/* Unpack BINSNAP2 or legacy BINSNAP1.
 * Returns format version (1 or 2) on success, or negative error code on failure. */
int32_t nm_unpack_binsnap(
    const uint8_t *raw,
    size_t raw_len,
    const uint32_t *custom_root_key,
    uint32_t *out_version,
    uint64_t *out_word64,
    double *out_score,
    double *out_punishment,
    uint32_t *out_rollbacks,
    double *out_weights,
    uint32_t weights_cap,
    uint32_t *out_weight_count,
    uint32_t *out_crc32
) {
    if (!raw || raw_len < 8u) return -1;

    if (memcmp(raw, NM_BINSNAP2_MAGIC, 8) == 0) {
        size_t min_bytes = (size_t)NM_BINSNAP2_HEADER_BYTES + (size_t)NM_BINSNAP2_PAYLOAD_FIXED_BYTES;
        if (raw_len < min_bytes) return -2;

        uint32_t version = nm_read_u32_le(raw + 8);
        uint32_t nonce = nm_read_u32_le(raw + 12);
        uint32_t weight_count = nm_read_u32_le(raw + 16);
        uint32_t expected_crc = nm_read_u32_le(raw + 20);
        if (weight_count > 1000000u) return -3;

        size_t payload_len = (size_t)NM_BINSNAP2_PAYLOAD_FIXED_BYTES + (size_t)weight_count * 8u;
        size_t expected_len = (size_t)NM_BINSNAP2_HEADER_BYTES + payload_len;
        if (raw_len != expected_len) return -4;

        uint8_t *plain = (uint8_t *)malloc(payload_len);
        if (!plain) return -5;

        nm_xtea_ctr_crypt(version, nonce, custom_root_key, raw + NM_BINSNAP2_HEADER_BYTES, plain, payload_len);
        uint32_t computed_crc = nm_crc32_ieee_update(0u, raw, 20u);
        computed_crc = nm_crc32_ieee_update(computed_crc, plain, payload_len);
        if (computed_crc != expected_crc) {
            free(plain);
            return -6; /* CRC32 integrity mismatch */
        }

        if (out_version) *out_version = version;
        if (out_word64) *out_word64 = nm_read_u64_le(plain + 0);
        if (out_score) *out_score = nm_read_f64_le(plain + 8);
        if (out_punishment) *out_punishment = nm_read_f64_le(plain + 16);
        if (out_rollbacks) *out_rollbacks = nm_read_u32_le(plain + 24);
        if (out_weight_count) *out_weight_count = weight_count;
        if (out_crc32) *out_crc32 = expected_crc;

        if (out_weights && weights_cap > 0u) {
            uint32_t copy_n = weight_count < weights_cap ? weight_count : weights_cap;
            for (uint32_t i = 0; i < copy_n; ++i) {
                out_weights[i] = nm_read_f64_le(plain + NM_BINSNAP2_PAYLOAD_FIXED_BYTES + (size_t)i * 8u);
            }
        }
        free(plain);
        return 2;
    }

    if (memcmp(raw, NM_BINSNAP1_MAGIC, 8) == 0) {
        if (raw_len < (size_t)NM_BINSNAP1_HEADER_BYTES) return -2;
        uint32_t version = nm_read_u32_le(raw + 8);
        uint64_t word64 = nm_read_u64_le(raw + 12);
        double score = nm_read_f64_le(raw + 20);
        double punishment = nm_read_f64_le(raw + 28);
        uint32_t rollbacks = nm_read_u32_le(raw + 36);
        uint32_t weight_count = nm_read_u32_le(raw + 40);
        if (weight_count > 1000000u) return -3;
        size_t expected_len = (size_t)NM_BINSNAP1_HEADER_BYTES + (size_t)weight_count * 8u;
        if (raw_len != expected_len) return -4;

        if (out_version) *out_version = version;
        if (out_word64) *out_word64 = word64;
        if (out_score) *out_score = score;
        if (out_punishment) *out_punishment = punishment;
        if (out_rollbacks) *out_rollbacks = rollbacks;
        if (out_weight_count) *out_weight_count = weight_count;
        if (out_crc32) *out_crc32 = 0u;

        if (out_weights && weights_cap > 0u) {
            uint32_t copy_n = weight_count < weights_cap ? weight_count : weights_cap;
            for (uint32_t i = 0; i < copy_n; ++i) {
                out_weights[i] = nm_read_f64_le(raw + NM_BINSNAP1_HEADER_BYTES + (size_t)i * 8u);
            }
        }
        return 1;
    }

    return -1;
}

static int nm_cmp_best_checkpoint(const void *a_ptr, const void *b_ptr) {
    const NmVaultRecord *a = (const NmVaultRecord *)a_ptr;
    const NmVaultRecord *b = (const NmVaultRecord *)b_ptr;
    if (b->score > a->score) return 1;
    if (b->score < a->score) return -1;
    if (a->residual_error < b->residual_error) return -1;
    if (a->residual_error > b->residual_error) return 1;
    return (b->version > a->version) ? 1 : (b->version < a->version ? -1 : 0);
}

static int nm_cmp_worst_failure(const void *a_ptr, const void *b_ptr) {
    const NmVaultRecord *a = (const NmVaultRecord *)a_ptr;
    const NmVaultRecord *b = (const NmVaultRecord *)b_ptr;
    if (b->residual_error > a->residual_error) return 1;
    if (b->residual_error < a->residual_error) return -1;
    if (a->score < b->score) return -1;
    if (a->score > b->score) return 1;
    return (b->version > a->version) ? 1 : (b->version < a->version ? -1 : 0);
}

/* Bounded pruning of redundant median records while preserving best checkpoints
 * and top worst instructive failures in-place. */
int32_t nm_prune_vault_records(
    NmVaultRecord *records,
    size_t count,
    size_t max_records,
    size_t *out_retained,
    size_t *out_best_kept,
    size_t *out_worst_kept
) {
    if (!records && count > 0u) return -1;
    if (max_records == 0u) max_records = 32u;
    if (count <= max_records) {
        size_t half = count / 2u;
        if (out_retained) *out_retained = count;
        if (out_best_kept) *out_best_kept = count - half;
        if (out_worst_kept) *out_worst_kept = half;
        return 0;
    }

    if (max_records < 2u) max_records = 2u;
    size_t keep_best = max_records / 2u;
    if (keep_best == 0u) keep_best = 1u;
    size_t keep_worst = max_records - keep_best;

    NmVaultRecord *tmp = (NmVaultRecord *)malloc(count * sizeof(NmVaultRecord));
    uint8_t *used = (uint8_t *)calloc(count, sizeof(uint8_t));
    if (!tmp || !used) {
        free(tmp);
        free(used);
        return -1;
    }
    memcpy(tmp, records, count * sizeof(NmVaultRecord));

    /* Build index list sorted by best checkpoint */
    size_t *idx = (size_t *)malloc(count * sizeof(size_t));
    if (!idx) {
        free(tmp);
        free(used);
        return -1;
    }

    /* Sort tmp by best checkpoint using simple insertion/selection or qsort on copy */
    NmVaultRecord *best_sorted = (NmVaultRecord *)malloc(count * sizeof(NmVaultRecord));
    NmVaultRecord *worst_sorted = (NmVaultRecord *)malloc(count * sizeof(NmVaultRecord));
    if (!best_sorted || !worst_sorted) {
        free(idx);
        free(best_sorted);
        free(worst_sorted);
        free(tmp);
        free(used);
        return -1;
    }
    memcpy(best_sorted, tmp, count * sizeof(NmVaultRecord));
    memcpy(worst_sorted, tmp, count * sizeof(NmVaultRecord));
    qsort(best_sorted, count, sizeof(NmVaultRecord), nm_cmp_best_checkpoint);
    qsort(worst_sorted, count, sizeof(NmVaultRecord), nm_cmp_worst_failure);

    size_t out_n = 0u;
    size_t best_n = 0u;
    size_t worst_n = 0u;

    for (size_t i = 0; i < count && best_n < keep_best; ++i) {
        for (size_t j = 0; j < count; ++j) {
            if (!used[j] &&
                tmp[j].step == best_sorted[i].step &&
                tmp[j].version == best_sorted[i].version &&
                tmp[j].word64 == best_sorted[i].word64 &&
                tmp[j].score == best_sorted[i].score) {
                used[j] = 1u;
                records[out_n++] = tmp[j];
                best_n++;
                break;
            }
        }
    }

    for (size_t i = 0; i < count && worst_n < keep_worst; ++i) {
        for (size_t j = 0; j < count; ++j) {
            if (!used[j] &&
                tmp[j].step == worst_sorted[i].step &&
                tmp[j].version == worst_sorted[i].version &&
                tmp[j].word64 == worst_sorted[i].word64 &&
                tmp[j].residual_error == worst_sorted[i].residual_error) {
                used[j] = 1u;
                records[out_n++] = tmp[j];
                worst_n++;
                break;
            }
        }
    }

    free(best_sorted);
    free(worst_sorted);
    free(idx);
    free(tmp);
    free(used);

    if (out_retained) *out_retained = out_n;
    if (out_best_kept) *out_best_kept = best_n;
    if (out_worst_kept) *out_worst_kept = worst_n;
    return 0;
}

/* ============================================================================
 * 64-Bit Fused State & Hamming Distance
 * ============================================================================ */

static uint64_t nm_q_bits(double val, int bits, double lo, double hi) {
    uint64_t levels = (1ULL << bits) - 1ULL;
    double span = (hi - lo) > 1e-9 ? (hi - lo) : 1e-9;
    double norm = nm_clamp01((val - lo) / span);
    return (uint64_t)llround(norm * (double)levels);
}

uint64_t nm_encode_64bit_state(
    int32_t tier_idx,
    double graph_level01,
    double momentum,
    double rvol,
    double news_pressure,
    uint32_t version,
    double score100,
    uint32_t fail_streak,
    const double *fusion_weights,
    const double *neuron_gains
) {
    uint64_t b_tier = ((uint64_t)(tier_idx < 0 ? 0 : (tier_idx > 63 ? 63 : tier_idx))) & 0x3fULL;
    uint64_t b_grp = nm_q_bits(graph_level01, 5, 0.0, 1.5);
    uint64_t b_mom = nm_q_bits(momentum, 5, -1.0, 1.0);
    uint64_t b_graph10 = ((b_grp << 5) | b_mom) & 0x3ffULL;

    uint64_t b_rv6 = nm_q_bits(rvol, 6, 0.0, 5.0);
    uint64_t b_rv4 = nm_q_bits(rvol >= 2.0 ? 1.0 : rvol * 0.5, 4, 0.0, 1.0);
    uint64_t b_rvol10 = ((b_rv6 << 4) | b_rv4) & 0x3ffULL;

    uint64_t b_news10 = nm_q_bits(news_pressure, 10, 0.0, 1.0);
    uint64_t b_ver4 = ((uint64_t)version) & 0xfULL;
    uint64_t b_scr4 = nm_q_bits(score100 * 0.01, 4, 0.0, 1.0);
    uint64_t b_fl4 = nm_q_bits((double)fail_streak, 4, 0.0, 8.0);
    uint64_t b_meta12 = ((b_ver4 << 8) | (b_scr4 << 4) | b_fl4) & 0xfffULL;

    uint64_t b_wg16 = 0ULL;
    for (int i = 0; i < 4; ++i) {
        double w_val = fusion_weights ? fusion_weights[i] : 0.5;
        double g_val = (neuron_gains && i < 3) ? neuron_gains[i] : 1.0;
        uint64_t q2w = nm_q_bits(fabs(w_val * g_val), 2, 0.0, 2.5) & 0x3ULL;
        uint64_t q2g = nm_q_bits(g_val, 2, 0.2, 3.0) & 0x3ULL;
        b_wg16 |= q2w << (i * 2);
        b_wg16 |= q2g << (8 + i * 2);
    }

    return (b_tier << 58) |
           (b_graph10 << 48) |
           (b_rvol10 << 38) |
           (b_news10 << 28) |
           (b_meta12 << 16) |
           b_wg16;
}

uint32_t nm_popcount64(uint64_t x) {
#if defined(__GNUC__) || defined(__clang__)
    return (uint32_t)__builtin_popcountll(x);
#else
    uint32_t c = 0u;
    while (x) {
        x &= (x - 1ULL);
        c++;
    }
    return c;
#endif
}

uint32_t nm_hamming_distance_64(uint64_t a, uint64_t b) {
    return nm_popcount64(a ^ b);
}

/* ============================================================================
 * 5-Node Swarm + 8x16x1 tanh/sigmoid MLP with L2 Decay, Temperature & 8-Fail Rollback
 * ============================================================================ */

typedef struct {
    uint32_t version;
    double score;
    uint64_t u64;
    double rvol_layer[3];
    double context_layer[3];
    double fusion_layer[4];
    double biases[3];
    double neuron_gains[3];
} NmSwarmSnapshot;

typedef struct {
    uint32_t version;
    double score;
    double punishment_total;
    int32_t rollbacks;
    double last_pred01;
    uint64_t current_u64;
    double rvol_layer[3];
    double context_layer[3];
    double fusion_layer[4];
    double rvol_vel[3];
    double context_vel[3];
    double fusion_vel[4];
    double biases[3];
    double neuron_gains[3];
    uint8_t recent8[NM_MAX_FAIL_STREAK];
    int32_t recent8_len;
    NmSwarmSnapshot best_snapshot;
} NmSwarmNode;

typedef struct {
    uint64_t u64;
    double severity;
} NmFailedPattern64;

typedef struct {
    double w1[NM_HIDDEN_DIM][NM_INPUT_DIM];
    double b1[NM_HIDDEN_DIM];
    double w2[NM_HIDDEN_DIM];
    double b2;

    double vw1[NM_HIDDEN_DIM][NM_INPUT_DIM];
    double vb1[NM_HIDDEN_DIM];
    double vw2[NM_HIDDEN_DIM];
    double vb2;

    double lr;
    double base_lr;
    double momentum;
    double l2_decay;
    double temperature;

    uint32_t steps;
    uint32_t version;
    double reinforcement_score;
    double punishment_total;
    int32_t streak_errors;
    double last_predicted01;
    uint64_t last_u64;

    int32_t has_prev;
    double prev_base[3];
    double prev_vel[3];

    double bit_penalty64[64];
    double bit_reward64[64];
    NmFailedPattern64 failed_patterns[64];
    int32_t failed_count;
    int32_t failed_head;

    NmSwarmNode swarm[NM_SWARM_NODES];
} NmCoreModel;

static void nm_swarm_save_snapshot(NmSwarmNode *n, int force) {
    if (force || n->score >= n->best_snapshot.score) {
        n->best_snapshot.version = n->version;
        n->best_snapshot.score = n->score;
        n->best_snapshot.u64 = n->current_u64;
        memcpy(n->best_snapshot.rvol_layer, n->rvol_layer, sizeof(n->rvol_layer));
        memcpy(n->best_snapshot.context_layer, n->context_layer, sizeof(n->context_layer));
        memcpy(n->best_snapshot.fusion_layer, n->fusion_layer, sizeof(n->fusion_layer));
        memcpy(n->best_snapshot.biases, n->biases, sizeof(n->biases));
        memcpy(n->best_snapshot.neuron_gains, n->neuron_gains, sizeof(n->neuron_gains));
    }
}

static void nm_swarm_forward(
    const NmSwarmNode *n,
    const double r_in[3],
    const double c_in[3],
    double penalty_drag,
    double temperature,
    double *out_r_act,
    double *out_c_act,
    double out_f_in[4],
    double *out_logit
) {
    double r_sum = n->neuron_gains[0] * (n->rvol_layer[0] * r_in[0] + n->rvol_layer[1] * r_in[1] + n->rvol_layer[2] * r_in[2]) + n->biases[0];
    double r_act = tanh(r_sum);

    double c_sum = n->neuron_gains[1] * (n->context_layer[0] * c_in[0] + n->context_layer[1] * c_in[1] + n->context_layer[2] * c_in[2]) + n->biases[1];
    double c_act = tanh(c_sum);

    out_f_in[0] = r_act;
    out_f_in[1] = c_act;
    out_f_in[2] = n->last_pred01 - 0.5;
    out_f_in[3] = 1.0;

    double f_sum = n->neuron_gains[2] * (
        n->fusion_layer[0] * out_f_in[0] +
        n->fusion_layer[1] * out_f_in[1] +
        n->fusion_layer[2] * out_f_in[2] +
        n->fusion_layer[3] * out_f_in[3]
    ) + n->biases[2] - penalty_drag;

    double inv_t = 1.0 / (temperature > 0.2 ? temperature : 1.0);
    *out_r_act = r_act;
    *out_c_act = c_act;
    *out_logit = f_sum * inv_t;
}

static void nm_swarm_adapt(
    NmSwarmNode *n,
    const double r_in[3],
    const double c_in[3],
    double target01,
    uint64_t u64,
    double penalty_drag,
    double tolerance,
    double momentum,
    double l2_decay,
    double temperature,
    int32_t *out_rolled_back
) {
    n->current_u64 = u64;
    double r_act = 0.0, c_act = 0.0, f_in[4] = {0}, logit = 0.0;
    nm_swarm_forward(n, r_in, c_in, penalty_drag, temperature, &r_act, &c_act, f_in, &logit);
    double pred01 = nm_sigmoid(logit);
    double abs_err = fabs(pred01 - target01);
    uint8_t passed = abs_err <= tolerance ? 1u : 0u;

    if (n->recent8_len < NM_MAX_FAIL_STREAK) {
        n->recent8[n->recent8_len++] = passed;
    } else {
        memmove(n->recent8, n->recent8 + 1, NM_MAX_FAIL_STREAK - 1);
        n->recent8[NM_MAX_FAIL_STREAK - 1] = passed;
    }

    int all_failed = (n->recent8_len == NM_MAX_FAIL_STREAK);
    if (all_failed) {
        for (int i = 0; i < NM_MAX_FAIL_STREAK; ++i) {
            if (n->recent8[i]) {
                all_failed = 0;
                break;
            }
        }
    }

    if (all_failed) {
        memcpy(n->rvol_layer, n->best_snapshot.rvol_layer, sizeof(n->rvol_layer));
        memcpy(n->context_layer, n->best_snapshot.context_layer, sizeof(n->context_layer));
        memcpy(n->fusion_layer, n->best_snapshot.fusion_layer, sizeof(n->fusion_layer));
        memcpy(n->biases, n->best_snapshot.biases, sizeof(n->biases));
        memcpy(n->neuron_gains, n->best_snapshot.neuron_gains, sizeof(n->neuron_gains));
        n->score = n->best_snapshot.score > 50.0 ? n->best_snapshot.score : 50.0;
        memset(n->rvol_vel, 0, sizeof(n->rvol_vel));
        memset(n->context_vel, 0, sizeof(n->context_vel));
        memset(n->fusion_vel, 0, sizeof(n->fusion_vel));
        n->recent8_len = 0;
        n->rollbacks += 1;
        n->version += 1u;
        nm_swarm_save_snapshot(n, 1);

        nm_swarm_forward(n, r_in, c_in, penalty_drag, temperature, &r_act, &c_act, f_in, &logit);
        n->last_pred01 = nm_sigmoid(logit);
        if (out_rolled_back) *out_rolled_back = 1;
        return;
    }

    if (out_rolled_back) *out_rolled_back = 0;
    int fail_streak = 0;
    for (int i = n->recent8_len - 1; i >= 0; --i) {
        if (!n->recent8[i]) fail_streak++;
        else break;
    }
    int shock = (!passed) && (fail_streak >= 2 || abs_err > 0.25);

    if (passed) {
        n->score = nm_clamp(n->score + 0.35, 0.0, 100.0);
        nm_swarm_save_snapshot(n, 0);
    } else {
        double excess = abs_err - tolerance;
        double sub_pts = nm_clamp((0.25 + excess * 22.0) * (shock ? 1.8 : 1.0), 0.0, 14.0);
        n->score = nm_clamp(n->score - sub_pts, 0.0, 100.0);
        n->punishment_total += sub_pts;
    }

    double lr = passed
        ? 0.02
        : nm_clamp((0.10 + (abs_err - tolerance) * 1.1) * (shock ? 1.35 : 1.0), 0.02, 0.42);
    int max_iters = passed ? 1 : (shock ? 14 : 8);
    double cur_pred = pred01;
    double cur_r = r_act;
    double cur_c = c_act;
    double cur_f[4];
    memcpy(cur_f, f_in, sizeof(cur_f));

    for (int it = 0; it < max_iters; ++it) {
        double g_out = cur_pred - target01;
        if (fabs(g_out) <= tolerance * 0.65 && it > 0) break;

        for (int i = 0; i < 4; ++i) {
            double grad = g_out * cur_f[i] + l2_decay * n->fusion_layer[i];
            double beta = (n->fusion_vel[i] * grad < 0.0) ? 0.25 : momentum;
            n->fusion_vel[i] = beta * n->fusion_vel[i] + grad;
            n->fusion_layer[i] = nm_clamp(n->fusion_layer[i] - lr * n->fusion_vel[i], -3.0, 3.0);
        }
        n->biases[2] = nm_clamp(n->biases[2] - lr * g_out * 0.55, -3.0, 3.0);
        n->neuron_gains[2] = nm_clamp(n->neuron_gains[2] - lr * g_out * 0.12, 0.25, 2.5);

        double g_r = g_out * n->fusion_layer[0] * (1.0 - cur_r * cur_r);
        double g_c = g_out * n->fusion_layer[1] * (1.0 - cur_c * cur_c);

        for (int i = 0; i < 3; ++i) {
            double grad_r = g_r * r_in[i] + l2_decay * n->rvol_layer[i];
            double beta_r = (n->rvol_vel[i] * grad_r < 0.0) ? 0.25 : momentum;
            n->rvol_vel[i] = beta_r * n->rvol_vel[i] + grad_r;
            n->rvol_layer[i] = nm_clamp(n->rvol_layer[i] - lr * n->rvol_vel[i], -3.0, 3.0);

            double grad_c = g_c * c_in[i] + l2_decay * n->context_layer[i];
            double beta_c = (n->context_vel[i] * grad_c < 0.0) ? 0.25 : momentum;
            n->context_vel[i] = beta_c * n->context_vel[i] + grad_c;
            n->context_layer[i] = nm_clamp(n->context_layer[i] - lr * n->context_vel[i], -3.0, 3.0);
        }
        n->biases[0] = nm_clamp(n->biases[0] - lr * g_r * 0.5, -3.0, 3.0);
        n->biases[1] = nm_clamp(n->biases[1] - lr * g_c * 0.5, -3.0, 3.0);
        n->neuron_gains[0] = nm_clamp(n->neuron_gains[0] - lr * g_r * 0.10, 0.25, 2.5);
        n->neuron_gains[1] = nm_clamp(n->neuron_gains[1] - lr * g_c * 0.10, 0.25, 2.5);

        nm_swarm_forward(n, r_in, c_in, penalty_drag, temperature, &cur_r, &cur_c, cur_f, &logit);
        cur_pred = nm_sigmoid(logit);
    }

    n->version += 1u;
    n->last_pred01 = cur_pred;
}

static void nm_model_init(NmCoreModel *m, double lr, double momentum, double l2_decay, double temperature) {
    memset(m, 0, sizeof(*m));
    uint32_t s = 42u;
    for (int h = 0; h < NM_HIDDEN_DIM; ++h) {
        for (int i = 0; i < NM_INPUT_DIM; ++i) {
            s = s * 1664525u + 1013904223u;
            m->w1[h][i] = ((double)s / 4294967296.0 - 0.5) * 0.36;
        }
        s = s * 1664525u + 1013904223u;
        m->w2[h] = ((double)s / 4294967296.0 - 0.5) * 0.36;
    }

    m->base_lr = nm_clamp(lr, 0.005, 0.5);
    m->lr = m->base_lr;
    m->momentum = nm_clamp(momentum, 0.0, 0.98);
    m->l2_decay = nm_clamp(l2_decay, 0.0, 0.2);
    m->temperature = nm_clamp(temperature, 0.25, 8.0);
    m->version = 1u;
    m->reinforcement_score = 100.0;
    m->last_predicted01 = 0.5;

    static const double init_r[NM_SWARM_NODES][3] = {
        {0.55, 0.30, 0.10},
        {0.40, 0.25, 0.15},
        {0.35, 0.20, 0.10},
        {0.48, 0.35, 0.12},
        {0.32, 0.28, 0.15}
    };
    static const double init_c[NM_SWARM_NODES][3] = {
        {0.35, 0.25, 0.10},
        {0.45, 0.35, 0.10},
        {0.55, 0.30, 0.15},
        {0.30, 0.40, 0.15},
        {0.48, 0.38, 0.18}
    };
    static const double init_f[NM_SWARM_NODES][4] = {
        {0.50, 0.30, 0.15, 0.05},
        {0.45, 0.40, 0.15, 0.05},
        {0.40, 0.45, 0.15, 0.05},
        {0.48, 0.32, 0.20, 0.05},
        {0.38, 0.42, 0.15, 0.08}
    };

    for (int k = 0; k < NM_SWARM_NODES; ++k) {
        NmSwarmNode *n = &m->swarm[k];
        n->version = 1u;
        n->score = 100.0;
        n->last_pred01 = 0.5;
        memcpy(n->rvol_layer, init_r[k], sizeof(n->rvol_layer));
        memcpy(n->context_layer, init_c[k], sizeof(n->context_layer));
        memcpy(n->fusion_layer, init_f[k], sizeof(n->fusion_layer));
        n->neuron_gains[0] = 1.0;
        n->neuron_gains[1] = 1.0;
        n->neuron_gains[2] = 1.0;
        nm_swarm_save_snapshot(n, 1);
    }
}

static double nm_hamming_drag64(const NmCoreModel *m, uint64_t u64) {
    double drag = 0.0;
    const uint32_t max_dist = 12u;
    for (int i = 0; i < m->failed_count; ++i) {
        uint32_t dist = nm_hamming_distance_64(u64, m->failed_patterns[i].u64);
        if (dist <= max_dist) {
            double prox = (double)(max_dist - dist + 1u) / (double)(max_dist + 1u);
            drag += m->failed_patterns[i].severity * prox * prox;
        }
    }
    return drag < 1.2 ? drag : 1.2;
}

static double nm_bit_net_bias64(const NmCoreModel *m, uint64_t u64) {
    double net = 0.0;
    for (int b = 0; b < 64; ++b) {
        if ((u64 >> b) & 1ULL) {
            net += m->bit_reward64[b] - m->bit_penalty64[b];
        }
    }
    return nm_clamp(net * 0.04, -1.2, 1.2);
}

static void nm_mlp_forward(
    const NmCoreModel *m,
    const double x[NM_INPUT_DIM],
    double penalty_drag,
    double out_hidden[NM_HIDDEN_DIM],
    double *out_logit,
    double *out_prob
) {
    for (int h = 0; h < NM_HIDDEN_DIM; ++h) {
        double sum = m->b1[h];
        for (int i = 0; i < NM_INPUT_DIM; ++i) {
            sum += m->w1[h][i] * x[i];
        }
        out_hidden[h] = tanh(sum);
    }
    double logit = m->b2 - penalty_drag;
    for (int h = 0; h < NM_HIDDEN_DIM; ++h) {
        logit += m->w2[h] * out_hidden[h];
    }
    double scaled_logit = logit / (m->temperature > 0.2 ? m->temperature : 1.0);
    *out_logit = scaled_logit;
    *out_prob = nm_sigmoid(scaled_logit);
}

static double nm_mlp_backprop_step(
    NmCoreModel *m,
    const double x[NM_INPUT_DIM],
    double target01,
    double penalty_drag
) {
    double hidden[NM_HIDDEN_DIM];
    double logit = 0.0, pred = 0.0;
    nm_mlp_forward(m, x, penalty_drag, hidden, &logit, &pred);

    double err = (pred - target01) / (m->temperature > 0.2 ? m->temperature : 1.0);

    for (int h = 0; h < NM_HIDDEN_DIM; ++h) {
        double grad_w2 = err * hidden[h] + m->l2_decay * m->w2[h];
        double delta2 = -m->lr * grad_w2;
        double beta2 = (m->vw2[h] * delta2 < 0.0) ? 0.25 : m->momentum;
        m->vw2[h] = beta2 * m->vw2[h] + delta2;
        m->w2[h] = nm_clamp(m->w2[h] + m->vw2[h], -3.0, 3.0);
    }
    double delta_b2 = -m->lr * err;
    double beta_b2 = (m->vb2 * delta_b2 < 0.0) ? 0.25 : m->momentum;
    m->vb2 = beta_b2 * m->vb2 + delta_b2;
    m->b2 = nm_clamp(m->b2 + m->vb2, -3.0, 3.0);

    for (int h = 0; h < NM_HIDDEN_DIM; ++h) {
        double d_hidden = err * m->w2[h] * (1.0 - hidden[h] * hidden[h]);
        for (int i = 0; i < NM_INPUT_DIM; ++i) {
            double grad_w1 = d_hidden * x[i] + m->l2_decay * m->w1[h][i];
            double delta1 = -m->lr * grad_w1;
            double beta1 = (m->vw1[h][i] * delta1 < 0.0) ? 0.25 : m->momentum;
            m->vw1[h][i] = beta1 * m->vw1[h][i] + delta1;
            m->w1[h][i] = nm_clamp(m->w1[h][i] + m->vw1[h][i], -3.0, 3.0);
        }
        double delta_b1 = -m->lr * d_hidden;
        double beta_b1 = (m->vb1[h] * delta_b1 < 0.0) ? 0.25 : m->momentum;
        m->vb1[h] = beta_b1 * m->vb1[h] + delta_b1;
        m->b1[h] = nm_clamp(m->b1[h] + m->vb1[h], -3.0, 3.0);
    }
    return pred;
}

static void nm_sync_and_buff_swarm(NmCoreModel *m, double buff_rate) {
    int leader_idx = 0;
    for (int k = 1; k < NM_SWARM_NODES; ++k) {
        if (m->swarm[k].score >= m->swarm[leader_idx].score) {
            leader_idx = k;
        }
    }
    const NmSwarmNode *leader = &m->swarm[leader_idx];
    for (int k = 0; k < NM_SWARM_NODES; ++k) {
        if (k == leader_idx) continue;
        NmSwarmNode *n = &m->swarm[k];
        for (int i = 0; i < 3; ++i) {
            n->rvol_layer[i] += buff_rate * (leader->rvol_layer[i] - n->rvol_layer[i]);
            n->context_layer[i] += buff_rate * (leader->context_layer[i] - n->context_layer[i]);
            n->neuron_gains[i] += buff_rate * (leader->neuron_gains[i] - n->neuron_gains[i]);
        }
        for (int i = 0; i < 4; ++i) {
            n->fusion_layer[i] += buff_rate * (leader->fusion_layer[i] - n->fusion_layer[i]);
        }
    }
}

static void nm_build_bar_features(
    const NmBar *bars,
    size_t idx,
    double recent_vol_mean,
    double solar_norm,
    double news_pressure,
    NmCoreModel *m,
    int update_kinematics,
    double out_x[NM_INPUT_DIM],
    double out_r_in[3],
    double out_c_in[3],
    double *out_rvol_raw,
    double *out_range_pct,
    double *out_cur_ret_pct,
    double *out_lead_vel
) {
    const NmBar *prev = &bars[idx - 1u];
    const NmBar *cur = &bars[idx];
    double rvol_raw = recent_vol_mean > 0.0 ? cur->volume / recent_vol_mean : 1.0;
    double range_pct = cur->close > 0.0 ? ((cur->high - cur->low) / cur->close) * 100.0 : 0.0;
    double cur_ret_pct = prev->close > 0.0 ? ((cur->close - prev->close) / prev->close) * 100.0 : 0.0;

    double rvol_norm = nm_clamp01(rvol_raw / 3.5);
    double news_norm = nm_clamp01(news_pressure);
    double mom_energy = nm_clamp01(0.5 + cur_ret_pct * 2.5);

    double vel[3] = {0.0, 0.0, 0.0};
    double acc[3] = {0.0, 0.0, 0.0};
    double cur_base[3] = {mom_energy, rvol_norm, news_norm};
    if (m->has_prev) {
        vel[0] = cur_base[0] - m->prev_base[0];
        vel[1] = cur_base[1] - m->prev_base[1];
        vel[2] = cur_base[2] - m->prev_base[2];
        acc[0] = vel[0] - m->prev_vel[0];
        acc[1] = vel[1] - m->prev_vel[1];
        acc[2] = vel[2] - m->prev_vel[2];
    }
    if (update_kinematics) {
        m->has_prev = 1;
        memcpy(m->prev_base, cur_base, sizeof(cur_base));
        memcpy(m->prev_vel, vel, sizeof(vel));
    }

    double lead_vel = nm_clamp((vel[0] + vel[1] + vel[2] * 0.5) * 0.5, -1.0, 1.0);
    double lead_acc = nm_clamp((acc[0] + acc[1]) * 0.5, -1.0, 1.0);

    out_x[0] = rvol_norm;
    out_x[1] = nm_clamp01(rvol_raw / 3.0);
    out_x[2] = nm_clamp01(range_pct * 2.5);
    out_x[3] = solar_norm;
    out_x[4] = news_norm;
    out_x[5] = mom_energy;
    out_x[6] = nm_clamp01((lead_vel + 1.0) * 0.5);
    out_x[7] = nm_clamp01((lead_acc + 1.0) * 0.5);

    double z_raw = nm_clamp(cur_ret_pct * 5.0, -4.5, 4.5);
    double slope_raw = nm_clamp(cur_ret_pct * 2.5, -5.0, 5.0);

    out_r_in[0] = rvol_norm;
    out_r_in[1] = nm_clamp(z_raw / 4.0, -1.0, 1.0);
    out_r_in[2] = 1.0;

    out_c_in[0] = news_norm;
    out_c_in[1] = nm_clamp(slope_raw / 5.0, -1.0, 1.0);
    out_c_in[2] = 1.0;

    *out_rvol_raw = rvol_raw;
    *out_range_pct = range_pct;
    *out_cur_ret_pct = cur_ret_pct;
    *out_lead_vel = lead_vel;
}

/* Forward-predict ONLY (zero leakage of next bar!) and return pred01, logit, pre64, drag. */
static void nm_model_predict_step(
    NmCoreModel *m,
    const double x[NM_INPUT_DIM],
    const double r_in[3],
    const double c_in[3],
    double rvol_raw,
    double news_pressure,
    double lead_vel,
    double *out_pred01,
    double *out_logit,
    uint64_t *out_u64,
    double *out_hdrag,
    double *out_active_drag
) {
    const NmSwarmNode *leader = &m->swarm[0];
    for (int k = 1; k < NM_SWARM_NODES; ++k) {
        if (m->swarm[k].score >= leader->score) leader = &m->swarm[k];
    }
    uint64_t u64 = nm_encode_64bit_state(
        0,
        x[5],
        lead_vel,
        rvol_raw,
        news_pressure,
        m->version,
        m->reinforcement_score,
        (uint32_t)m->streak_errors,
        leader->fusion_layer,
        leader->neuron_gains
    );

    double h_drag = nm_hamming_drag64(m, u64);
    double bit_bias = nm_bit_net_bias64(m, u64);
    double active_drag = nm_clamp(h_drag - bit_bias, -0.8, 1.2);

    double hidden[NM_HIDDEN_DIM];
    double mlp_logit = 0.0, mlp_prob = 0.5;
    nm_mlp_forward(m, x, active_drag, hidden, &mlp_logit, &mlp_prob);

    double swarm_sum = 0.0;
    for (int k = 0; k < NM_SWARM_NODES; ++k) {
        double ra = 0.0, ca = 0.0, fi[4] = {0}, sl = 0.0;
        nm_swarm_forward(&m->swarm[k], r_in, c_in, h_drag * 0.5, m->temperature, &ra, &ca, fi, &sl);
        swarm_sum += nm_sigmoid(sl);
    }
    double swarm_avg = swarm_sum / (double)NM_SWARM_NODES;
    double blended = nm_clamp01(mlp_prob * 0.65 + swarm_avg * 0.35);

    *out_pred01 = blended;
    *out_logit = nm_safe_logit(blended);
    *out_u64 = u64;
    *out_hdrag = h_drag;
    *out_active_drag = active_drag;
}

/* Online update AFTER next bar target is revealed. */
static void nm_model_update_step(
    NmCoreModel *m,
    const double x[NM_INPUT_DIM],
    const double r_in[3],
    const double c_in[3],
    double pred01,
    double target01,
    double rvol_raw,
    double news_pressure,
    double lead_vel,
    uint64_t pre64,
    double h_drag,
    double active_drag
) {
    const double tiny_tol = 0.015;
    m->steps += 1u;
    m->version += 1u;
    m->last_predicted01 = pred01;

    double err = fabs(pred01 - target01);
    if (err > tiny_tol) {
        m->streak_errors += 1;
        int shock = (m->streak_errors >= 2 || err > 0.25);
        double excess = err - tiny_tol;
        double punish = nm_clamp(excess * 28.0 * (shock ? 2.0 : 1.0), 0.0, 18.0);
        m->reinforcement_score = nm_clamp(m->reinforcement_score - punish, 0.0, 100.0);
        m->punishment_total += punish;

        m->failed_patterns[m->failed_head].u64 = pre64;
        m->failed_patterns[m->failed_head].severity = nm_clamp(excess * 1.5, 0.0, 0.6);
        m->failed_head = (m->failed_head + 1) % 64;
        if (m->failed_count < 64) m->failed_count++;

        for (int b = 0; b < 64; ++b) {
            if ((pre64 >> b) & 1ULL) {
                m->bit_penalty64[b] = nm_clamp(m->bit_penalty64[b] + nm_clamp(excess * 0.4, 0.0, 0.18), 0.0, 4.0);
            }
        }
        m->lr = nm_clamp((m->base_lr + excess * 0.45) * (shock ? 1.25 : 1.0), m->base_lr, 0.55);
    } else {
        m->streak_errors = 0;
        m->reinforcement_score = nm_clamp(m->reinforcement_score + 0.45, 0.0, 100.0);
        for (int b = 0; b < 64; ++b) {
            if ((pre64 >> b) & 1ULL) {
                m->bit_reward64[b] = nm_clamp(m->bit_reward64[b] + 0.04, 0.0, 4.0);
            }
        }
        m->lr = nm_clamp(m->lr * 0.95, m->base_lr * 0.6, 0.55);
    }

    for (int k = 0; k < NM_SWARM_NODES; ++k) {
        int32_t rb = 0;
        nm_swarm_adapt(&m->swarm[k], r_in, c_in, target01, pre64, h_drag * 0.5, tiny_tol, m->momentum, m->l2_decay, m->temperature, &rb);
    }
    nm_sync_and_buff_swarm(m, 0.08);

    int max_inner = (m->streak_errors >= 2 || err > 0.25) ? 12 : 6;
    for (int it = 0; it < max_inner; ++it) {
        double p = nm_mlp_backprop_step(m, x, target01, active_drag);
        if (fabs(p - target01) <= tiny_tol * 0.7) break;
    }

    const NmSwarmNode *leader = &m->swarm[0];
    for (int k = 1; k < NM_SWARM_NODES; ++k) {
        if (m->swarm[k].score >= leader->score) leader = &m->swarm[k];
    }
    m->last_u64 = nm_encode_64bit_state(
        0,
        x[5],
        lead_vel,
        rvol_raw,
        news_pressure,
        m->version,
        m->reinforcement_score,
        (uint32_t)m->streak_errors,
        leader->fusion_layer,
        leader->neuron_gains
    );
}

static int nm_cmp_double(const void *a, const void *b) {
    double da = *(const double *)a;
    double db = *(const double *)b;
    return (da > db) - (da < db);
}

static double nm_compute_recent_vol_mean(const NmBar *bars, size_t n_bars) {
    double *vols = (double *)malloc(n_bars * sizeof(double));
    if (!vols) return 1.0;
    size_t pos_cnt = 0u;
    double sum_vol = 0.0;
    for (size_t i = 0; i < n_bars; ++i) {
        double v = isfinite(bars[i].volume) && bars[i].volume >= 0.0 ? bars[i].volume : 0.0;
        sum_vol += v;
        if (v > 0.0) vols[pos_cnt++] = v;
    }
    double median_vol = 1.0;
    if (pos_cnt > 0u) {
        qsort(vols, pos_cnt, sizeof(double), nm_cmp_double);
        median_vol = vols[pos_cnt / 2u];
    }
    free(vols);
    double mean_vol = n_bars > 0u ? (sum_vol / (double)n_bars) : 1.0;
    double res = median_vol * 0.75 + mean_vol * 0.25;
    return res > 1e-9 ? res : 1e-9;
}

static int32_t nm_classify_dir(double val_delta, double thresh) {
    if (val_delta > thresh) return 1;
    if (val_delta < -thresh) return -1;
    return 0;
}

static int32_t nm_is_honest_correct(int32_t pred_dir, int32_t realized_dir, double next_ret_pct, double residual) {
    if ((pred_dir == 1 && realized_dir == -1) || (pred_dir == -1 && realized_dir == 1)) {
        return 0;
    }
    if (pred_dir == realized_dir) return 1;
    if (pred_dir == 0 && fabs(next_ret_pct) <= 0.035) return 1;
    if (realized_dir == 0 && residual <= 0.03) return 1;
    return 0;
}

static void nm_compute_brier_and_ece(
    const double *probs,
    const double *targets_bin,
    size_t count,
    double *out_brier,
    double *out_ece
) {
    if (count == 0u) {
        *out_brier = 0.0;
        *out_ece = 0.0;
        return;
    }
    double brier_sum = 0.0;
    double bin_prob_sum[NM_ECE_BINS] = {0};
    double bin_true_sum[NM_ECE_BINS] = {0};
    size_t bin_counts[NM_ECE_BINS] = {0};

    for (size_t i = 0; i < count; ++i) {
        double p = nm_clamp01(probs[i]);
        double y = targets_bin[i];
        double diff = p - y;
        brier_sum += diff * diff;

        int b = (int)(p * (double)NM_ECE_BINS);
        if (b >= NM_ECE_BINS) b = NM_ECE_BINS - 1;
        if (b < 0) b = 0;
        bin_prob_sum[b] += p;
        bin_true_sum[b] += y;
        bin_counts[b] += 1u;
    }

    double ece = 0.0;
    for (int b = 0; b < NM_ECE_BINS; ++b) {
        if (bin_counts[b] == 0u) continue;
        double acc = bin_true_sum[b] / (double)bin_counts[b];
        double conf = bin_prob_sum[b] / (double)bin_counts[b];
        ece += ((double)bin_counts[b] / (double)count) * fabs(acc - conf);
    }
    *out_brier = brier_sum / (double)count;
    *out_ece = ece;
}

int32_t nm_run_pretrain(
    const NmBar *bars,
    size_t n_bars,
    const NmSolarPoint *solar,
    size_t n_solar,
    double news_pressure,
    int32_t min_guesses,
    int32_t epochs,
    double temperature,
    double l2_decay,
    NmPretrainSummary *out_summary,
    NmAuditItem *out_audits,
    size_t audits_cap
) {
    if (!bars || !out_summary || n_bars < 12u) return -1;
    if (TRADE_EXECUTION_ENABLED != 0) return -1;

    static const int32_t HORIZON_CYCLE[6] = {25, 30, 35, 45, 55, 60};
    size_t target_guesses = (size_t)(min_guesses < 50 ? 50 : min_guesses);
    int32_t epochs_clamped = epochs < 1 ? 1 : (epochs > 10 ? 10 : epochs);

    /* Never fabricate bars: evaluate on real bars only. */
    size_t max_eval_possible = n_bars - 2u;
    size_t eval_count = target_guesses <= max_eval_possible ? target_guesses : max_eval_possible;
    if (eval_count == 0u) return -1;
    size_t eval_start = n_bars - 1u - eval_count;

    double solar_avg = 0.0;
    double solar_anom = 0.0;
    if (solar && n_solar > 0u) {
        double s_sum = 0.0;
        for (size_t i = 0; i < n_solar; ++i) {
            s_sum += isfinite(solar[i].radiation_mj_m2) ? solar[i].radiation_mj_m2 : 0.0;
        }
        solar_avg = s_sum / (double)n_solar;
        solar_anom = isfinite(solar[n_solar - 1u].anomaly_pct) ? solar[n_solar - 1u].anomaly_pct : 0.0;
    }
    double solar_norm = nm_clamp01(solar_avg / 28.0);
    double recent_vol_mean = nm_compute_recent_vol_mean(bars, n_bars);

    /* 1. Cold-Start Honest Baseline (fresh untrained model, 0 updates) */
    NmCoreModel *cold_model = (NmCoreModel *)malloc(sizeof(NmCoreModel));
    NmCoreModel *model = (NmCoreModel *)malloc(sizeof(NmCoreModel));
    double *eval_probs = (double *)malloc(eval_count * sizeof(double));
    double *eval_targets_bin = (double *)malloc(eval_count * sizeof(double));
    if (!cold_model || !model || !eval_probs || !eval_targets_bin) {
        free(cold_model);
        free(model);
        free(eval_probs);
        free(eval_targets_bin);
        return -2;
    }

    nm_model_init(cold_model, 0.14, 0.85, l2_decay, temperature);
    int32_t cold_hits = 0;
    for (size_t i = 0; i < eval_count; ++i) {
        size_t idx = eval_start + i;
        double x[NM_INPUT_DIM], r_in[3], c_in[3];
        double rvol_raw = 1.0, range_pct = 0.0, cur_ret_pct = 0.0, lead_vel = 0.0;
        nm_build_bar_features(bars, idx, recent_vol_mean, solar_norm, news_pressure, cold_model, 1, x, r_in, c_in, &rvol_raw, &range_pct, &cur_ret_pct, &lead_vel);

        double pred01 = 0.5, logit = 0.0, h_drag = 0.0, active_drag = 0.0;
        uint64_t u64 = 0ULL;
        nm_model_predict_step(cold_model, x, r_in, c_in, rvol_raw, news_pressure, lead_vel, &pred01, &logit, &u64, &h_drag, &active_drag);

        double next_ret_pct = bars[idx].close > 0.0 ? ((bars[idx + 1u].close - bars[idx].close) / bars[idx].close) * 100.0 : 0.0;
        double realized01 = nm_clamp01(0.5 + nm_clamp(next_ret_pct * 1.65, -0.35, 0.35));
        int32_t pred_dir = nm_classify_dir(pred01 - 0.5, 0.025);
        int32_t real_dir = nm_classify_dir(next_ret_pct, 0.025);
        if (nm_is_honest_correct(pred_dir, real_dir, next_ret_pct, fabs(pred01 - realized01))) {
            cold_hits++;
        }
    }
    double cold_acc_pct = ((double)cold_hits / (double)eval_count) * 100.0;

    /* 2. Multi-Epoch Pre-training on leading context prefix bars[1 .. eval_start) */
    nm_model_init(model, 0.14, 0.85, l2_decay, temperature);
    for (int32_t ep = 0; ep < epochs_clamped; ++ep) {
        model->has_prev = 0;
        for (size_t idx = 1u; idx < eval_start; ++idx) {
            double x[NM_INPUT_DIM], r_in[3], c_in[3];
            double rvol_raw = 1.0, range_pct = 0.0, cur_ret_pct = 0.0, lead_vel = 0.0;
            nm_build_bar_features(bars, idx, recent_vol_mean, solar_norm, news_pressure, model, 1, x, r_in, c_in, &rvol_raw, &range_pct, &cur_ret_pct, &lead_vel);

            double pred01 = 0.5, logit = 0.0, h_drag = 0.0, active_drag = 0.0;
            uint64_t u64 = 0ULL;
            nm_model_predict_step(model, x, r_in, c_in, rvol_raw, news_pressure, lead_vel, &pred01, &logit, &u64, &h_drag, &active_drag);

            double next_ret_pct = bars[idx].close > 0.0 ? ((bars[idx + 1u].close - bars[idx].close) / bars[idx].close) * 100.0 : 0.0;
            double realized01 = nm_clamp01(0.5 + nm_clamp(next_ret_pct * 1.65, -0.35, 0.35));
            nm_model_update_step(model, x, r_in, c_in, pred01, realized01, rvol_raw, news_pressure, lead_vel, u64, h_drag, active_drag);
        }
    }

    /* 3. Strict Walk-Forward Evaluation on held-out tail bars[eval_start .. n_bars - 1) */
    int32_t correct_count = 0;
    int32_t rvol_spike_count = 0;
    int32_t slight_inc_count = 0;
    double first_noise_sum = 0.0;
    double second_noise_sum = 0.0;
    size_t mid = eval_count / 2u;
    double last5_rvol[5] = {1.0, 1.0, 1.0, 1.0, 1.0};
    double last_rvol = 1.0;

    for (size_t i = 0; i < eval_count; ++i) {
        size_t idx = eval_start + i;
        double x[NM_INPUT_DIM], r_in[3], c_in[3];
        double rvol_raw = 1.0, range_pct = 0.0, cur_ret_pct = 0.0, lead_vel = 0.0;
        nm_build_bar_features(bars, idx, recent_vol_mean, solar_norm, news_pressure, model, 1, x, r_in, c_in, &rvol_raw, &range_pct, &cur_ret_pct, &lead_vel);

        double pred01 = 0.5, logit = 0.0, h_drag = 0.0, active_drag = 0.0;
        uint64_t u64 = 0ULL;
        nm_model_predict_step(model, x, r_in, c_in, rvol_raw, news_pressure, lead_vel, &pred01, &logit, &u64, &h_drag, &active_drag);

        double next_ret_pct = bars[idx].close > 0.0 ? ((bars[idx + 1u].close - bars[idx].close) / bars[idx].close) * 100.0 : 0.0;
        double realized01 = nm_clamp01(0.5 + nm_clamp(next_ret_pct * 1.65, -0.35, 0.35));
        double residual = fabs(pred01 - realized01);

        int32_t pred_dir = nm_classify_dir(pred01 - 0.5, 0.025);
        int32_t real_dir = nm_classify_dir(next_ret_pct, 0.025);
        int32_t correct = nm_is_honest_correct(pred_dir, real_dir, next_ret_pct, residual);
        if (correct) correct_count++;

        if (rvol_raw >= 1.35) rvol_spike_count++;
        int32_t slight_inc = (next_ret_pct > 0.005 && next_ret_pct <= 0.28) ? 1 : 0;
        if (slight_inc) slight_inc_count++;

        if (i < mid) first_noise_sum += range_pct;
        else second_noise_sum += range_pct;

        last_rvol = rvol_raw;
        last5_rvol[i % 5u] = rvol_raw;

        eval_probs[i] = pred01;
        eval_targets_bin[i] = (next_ret_pct > 0.0) ? 1.0 : 0.0;

        if (out_audits && i < audits_cap) {
            out_audits[i].guess_index = (int32_t)(i + 1u);
            out_audits[i].horizon_sec = HORIZON_CYCLE[i % 6u];
            out_audits[i].predicted_dir = pred_dir;
            out_audits[i].realized_dir = real_dir;
            out_audits[i].correct = correct;
            out_audits[i].slight_increase = slight_inc;
            out_audits[i].predicted01 = pred01;
            out_audits[i].realized01 = realized01;
            out_audits[i].logit = logit;
            out_audits[i].residual_error = residual;
            out_audits[i].rvol = rvol_raw;
            out_audits[i].noise_ratio = range_pct;
        }

        /* Online update only AFTER evaluation step is scored */
        nm_model_update_step(model, x, r_in, c_in, pred01, realized01, rvol_raw, news_pressure, lead_vel, u64, h_drag, active_drag);
    }

    double brier = 0.0, ece = 0.0;
    nm_compute_brier_and_ece(eval_probs, eval_targets_bin, eval_count, &brier, &ece);

    double first_noise = mid > 0u ? (first_noise_sum / (double)mid) : 0.05;
    double second_noise = (eval_count - mid) > 0u ? (second_noise_sum / (double)(eval_count - mid)) : first_noise;
    double noise_change_pct = first_noise > 1e-6 ? ((second_noise - first_noise) / first_noise) * 100.0 : 0.0;

    size_t l5_n = eval_count < 5u ? eval_count : 5u;
    double l5_sum = 0.0;
    for (size_t j = 0; j < l5_n; ++j) l5_sum += last5_rvol[j];
    double rvol_latest = 0.45 * last_rvol + 0.55 * (l5_n > 0u ? l5_sum / (double)l5_n : 1.0);

    double acc_pct = ((double)correct_count / (double)eval_count) * 100.0;
    double w_sum = 0.0;
    for (int i = 0; i < NM_INPUT_DIM; ++i) {
        double mag = 0.0;
        for (int h = 0; h < NM_HIDDEN_DIM; ++h) {
            mag += fabs(model->w1[h][i] * model->w2[h]);
        }
        out_summary->calibrated_weights[i] = mag;
        w_sum += mag;
    }
    if (w_sum > 1e-12) {
        for (int i = 0; i < NM_INPUT_DIM; ++i) {
            out_summary->calibrated_weights[i] /= w_sum;
        }
    } else {
        for (int i = 0; i < NM_INPUT_DIM; ++i) {
            out_summary->calibrated_weights[i] = 1.0 / (double)NM_INPUT_DIM;
        }
    }

    int32_t rollbacks = 0;
    for (int k = 0; k < NM_SWARM_NODES; ++k) rollbacks += model->swarm[k].rollbacks;

    out_summary->total_guesses = (int32_t)eval_count;
    out_summary->correct_count = correct_count;
    out_summary->accuracy_pct = acc_pct;
    out_summary->cold_start_accuracy_pct = cold_acc_pct;
    out_summary->improvement_pct = acc_pct - cold_acc_pct;
    out_summary->brier_score = brier;
    out_summary->ece = ece;
    out_summary->rvol_latest = rvol_latest;
    out_summary->rvol_spike_count = rvol_spike_count;
    out_summary->noise_change_pct = noise_change_pct;
    out_summary->slight_increase_count = slight_inc_count;
    out_summary->slight_increase_rate_pct = ((double)slight_inc_count / (double)eval_count) * 100.0;
    out_summary->solar_avg_mj_m2 = solar_avg;
    out_summary->solar_anomaly_pct = solar_anom;
    out_summary->final_word64 = model->last_u64;
    out_summary->final_score = model->reinforcement_score;
    out_summary->final_punishment = model->punishment_total;
    out_summary->total_rollbacks = rollbacks;

    free(cold_model);
    free(model);
    free(eval_probs);
    free(eval_targets_bin);
    return 0;
}

/* ============================================================================
 * Sweet-Spot Grid + Coordinate Search over Walk-Forward Folds
 * Minimizes: BrierScore + 0.5 * ECE + 0.15 * flipFlopRate
 * ============================================================================ */

static void nm_eval_logits_with_cal_and_deadband(
    const double *raw_logits,
    const double *targets_bin,
    const double *next_rets_pct,
    size_t count,
    double temperature,
    double enter_deadband,
    double exit_deadband,
    double *out_brier,
    double *out_ece,
    double *out_flip_rate,
    double *out_acc_pct,
    double *out_loss
) {
    if (count == 0u) {
        *out_brier = 1.0;
        *out_ece = 1.0;
        *out_flip_rate = 1.0;
        *out_acc_pct = 0.0;
        *out_loss = 10.0;
        return;
    }

    double *probs = (double *)malloc(count * sizeof(double));
    if (!probs) {
        *out_loss = 10.0;
        return;
    }

    double inv_t = 1.0 / (temperature > 0.25 ? temperature : 1.0);
    int32_t stance = 0;
    int32_t flips = 0;
    int32_t hits = 0;

    for (size_t i = 0; i < count; ++i) {
        double p = nm_sigmoid(raw_logits[i] * inv_t);
        probs[i] = p;
        double delta = p - 0.5;

        int32_t prev_stance = stance;
        if (stance == 0) {
            if (delta >= enter_deadband) stance = 1;
            else if (delta <= -enter_deadband) stance = -1;
        } else if (stance == 1) {
            if (delta <= -enter_deadband) stance = -1;
            else if (delta < exit_deadband) stance = 0;
        } else {
            if (delta >= enter_deadband) stance = 1;
            else if (delta > -exit_deadband) stance = 0;
        }
        if (i > 0u && stance != prev_stance) flips++;

        int32_t real_dir = nm_classify_dir(next_rets_pct[i], 0.025);
        double real01 = nm_clamp01(0.5 + nm_clamp(next_rets_pct[i] * 1.65, -0.35, 0.35));
        if (nm_is_honest_correct(stance, real_dir, next_rets_pct[i], fabs(p - real01))) {
            hits++;
        }
    }

    double brier = 0.0, ece = 0.0;
    nm_compute_brier_and_ece(probs, targets_bin, count, &brier, &ece);
    free(probs);

    double flip_rate = count > 1u ? (double)flips / (double)(count - 1u) : 0.0;
    double acc_pct = ((double)hits / (double)count) * 100.0;
    double loss = brier + 0.5 * ece + 0.15 * flip_rate;

    *out_brier = brier;
    *out_ece = ece;
    *out_flip_rate = flip_rate;
    *out_acc_pct = acc_pct;
    *out_loss = loss;
}

static int32_t nm_collect_walkforward_fold_logits(
    const NmBar *bars,
    size_t n_bars,
    double recent_vol_mean,
    double solar_norm,
    double news_pressure,
    double lr,
    double momentum,
    double l2_decay,
    int32_t epochs,
    double *out_logits,
    double *out_targets_bin,
    double *out_next_rets,
    size_t cap,
    size_t *out_count
) {
    NmCoreModel *model = (NmCoreModel *)malloc(sizeof(NmCoreModel));
    if (!model) return -1;

    /* 3 expanding walk-forward folds covering the latter 65% of bars */
    size_t base_train_end = (n_bars * 35u) / 100u;
    if (base_train_end < 4u) base_train_end = 4u;
    if (base_train_end >= n_bars - 3u) base_train_end = n_bars / 2u;

    size_t remaining = (n_bars - 1u) - base_train_end;
    size_t num_folds = remaining >= 18u ? 3u : 1u;
    size_t fold_len = remaining / num_folds;
    if (fold_len == 0u) fold_len = 1u;

    size_t total = 0u;
    for (size_t f = 0; f < num_folds; ++f) {
        size_t f_val_start = base_train_end + f * fold_len;
        size_t f_val_end = (f == num_folds - 1u) ? (n_bars - 1u) : (f_val_start + fold_len);
        if (f_val_start >= f_val_end) continue;

        nm_model_init(model, lr, momentum, l2_decay, 1.0);
        for (int32_t ep = 0; ep < epochs; ++ep) {
            model->has_prev = 0;
            for (size_t idx = 1u; idx < f_val_start; ++idx) {
                double x[NM_INPUT_DIM], r_in[3], c_in[3];
                double rvol_raw = 1.0, range_pct = 0.0, cur_ret_pct = 0.0, lead_vel = 0.0;
                nm_build_bar_features(bars, idx, recent_vol_mean, solar_norm, news_pressure, model, 1, x, r_in, c_in, &rvol_raw, &range_pct, &cur_ret_pct, &lead_vel);

                double pred01 = 0.5, logit = 0.0, h_drag = 0.0, active_drag = 0.0;
                uint64_t u64 = 0ULL;
                nm_model_predict_step(model, x, r_in, c_in, rvol_raw, news_pressure, lead_vel, &pred01, &logit, &u64, &h_drag, &active_drag);

                double next_ret = bars[idx].close > 0.0 ? ((bars[idx + 1u].close - bars[idx].close) / bars[idx].close) * 100.0 : 0.0;
                double real01 = nm_clamp01(0.5 + nm_clamp(next_ret * 1.65, -0.35, 0.35));
                nm_model_update_step(model, x, r_in, c_in, pred01, real01, rvol_raw, news_pressure, lead_vel, u64, h_drag, active_drag);
            }
        }

        for (size_t idx = f_val_start; idx < f_val_end && total < cap; ++idx) {
            double x[NM_INPUT_DIM], r_in[3], c_in[3];
            double rvol_raw = 1.0, range_pct = 0.0, cur_ret_pct = 0.0, lead_vel = 0.0;
            nm_build_bar_features(bars, idx, recent_vol_mean, solar_norm, news_pressure, model, 1, x, r_in, c_in, &rvol_raw, &range_pct, &cur_ret_pct, &lead_vel);

            double pred01 = 0.5, logit = 0.0, h_drag = 0.0, active_drag = 0.0;
            uint64_t u64 = 0ULL;
            nm_model_predict_step(model, x, r_in, c_in, rvol_raw, news_pressure, lead_vel, &pred01, &logit, &u64, &h_drag, &active_drag);

            double next_ret = bars[idx].close > 0.0 ? ((bars[idx + 1u].close - bars[idx].close) / bars[idx].close) * 100.0 : 0.0;
            double real01 = nm_clamp01(0.5 + nm_clamp(next_ret * 1.65, -0.35, 0.35));

            out_logits[total] = logit;
            out_targets_bin[total] = (next_ret > 0.0) ? 1.0 : 0.0;
            out_next_rets[total] = next_ret;
            total++;

            nm_model_update_step(model, x, r_in, c_in, pred01, real01, rvol_raw, news_pressure, lead_vel, u64, h_drag, active_drag);
        }
    }

    free(model);
    *out_count = total;
    return 0;
}

int32_t nm_run_sweetspot(
    const NmBar *bars,
    size_t n_bars,
    const NmSolarPoint *solar,
    size_t n_solar,
    double news_pressure,
    int32_t epochs,
    NmSweetSpotResult *out_res
) {
    if (!bars || !out_res || n_bars < 12u) return -1;
    if (TRADE_EXECUTION_ENABLED != 0) return -1;

    int32_t epochs_clamped = epochs < 1 ? 1 : (epochs > 5 ? 5 : epochs);
    double solar_avg = 0.0;
    if (solar && n_solar > 0u) {
        double s_sum = 0.0;
        for (size_t i = 0; i < n_solar; ++i) {
            s_sum += isfinite(solar[i].radiation_mj_m2) ? solar[i].radiation_mj_m2 : 0.0;
        }
        solar_avg = s_sum / (double)n_solar;
    }
    double solar_norm = nm_clamp01(solar_avg / 28.0);
    double recent_vol_mean = nm_compute_recent_vol_mean(bars, n_bars);

    size_t cap = n_bars;
    double *logits = (double *)malloc(cap * sizeof(double));
    double *targets_bin = (double *)malloc(cap * sizeof(double));
    double *next_rets = (double *)malloc(cap * sizeof(double));
    if (!logits || !targets_bin || !next_rets) {
        free(logits);
        free(targets_bin);
        free(next_rets);
        return -2;
    }

    static const double LR_GRID[4] = {0.04, 0.08, 0.14, 0.22};
    static const double MOM_GRID[3] = {0.65, 0.80, 0.90};
    static const double L2_GRID[4] = {0.0002, 0.001, 0.005, 0.015};
    static const double TEMP_GRID[5] = {1.05, 1.30, 1.65, 2.05, 2.50};
    static const double ENTER_GRID[4] = {0.035, 0.055, 0.080, 0.110};
    static const double EXIT_GRID[4] = {0.010, 0.020, 0.030, 0.045};

    NmSweetSpotResult best;
    best.best_lr = 0.14;
    best.best_momentum = 0.80;
    best.best_l2 = 0.001;
    best.best_temperature = 1.30;
    best.best_enter_deadband = 0.055;
    best.best_exit_deadband = 0.020;
    best.objective_loss = 1e9;
    best.brier_score = 0.25;
    best.ece = 0.1;
    best.flip_flop_rate = 0.1;
    best.accuracy_pct = 50.0;

    /* Phase 1: Coarse Grid Search over walk-forward folds */
    for (int il = 0; il < 4; ++il) {
        for (int im = 0; im < 3; ++im) {
            for (int id = 0; id < 4; ++id) {
                size_t cnt = 0u;
                if (nm_collect_walkforward_fold_logits(
                        bars, n_bars, recent_vol_mean, solar_norm, news_pressure,
                        LR_GRID[il], MOM_GRID[im], L2_GRID[id], epochs_clamped,
                        logits, targets_bin, next_rets, cap, &cnt) != 0 || cnt == 0u) {
                    continue;
                }

                for (int it = 0; it < 5; ++it) {
                    for (int ie = 0; ie < 4; ++ie) {
                        for (int ix = 0; ix < 4; ++ix) {
                            if (EXIT_GRID[ix] >= ENTER_GRID[ie]) continue;
                            double brier = 0.0, ece = 0.0, flip = 0.0, acc = 0.0, loss = 0.0;
                            nm_eval_logits_with_cal_and_deadband(
                                logits, targets_bin, next_rets, cnt,
                                TEMP_GRID[it], ENTER_GRID[ie], EXIT_GRID[ix],
                                &brier, &ece, &flip, &acc, &loss);
                            if (loss < best.objective_loss) {
                                best.best_lr = LR_GRID[il];
                                best.best_momentum = MOM_GRID[im];
                                best.best_l2 = L2_GRID[id];
                                best.best_temperature = TEMP_GRID[it];
                                best.best_enter_deadband = ENTER_GRID[ie];
                                best.best_exit_deadband = EXIT_GRID[ix];
                                best.brier_score = brier;
                                best.ece = ece;
                                best.flip_flop_rate = flip;
                                best.accuracy_pct = acc;
                                best.objective_loss = loss;
                            }
                        }
                    }
                }
            }
        }
    }

    /* Phase 2: Coordinate Refinement around best hyperparameters */
    for (int pass = 0; pass < 2; ++pass) {
        double scale = (pass == 0) ? 0.25 : 0.12;
        double lr_cands[3] = {
            nm_clamp(best.best_lr * (1.0 - scale), 0.01, 0.45),
            best.best_lr,
            nm_clamp(best.best_lr * (1.0 + scale), 0.01, 0.45)
        };
        double mom_cands[3] = {
            nm_clamp(best.best_momentum - 0.05 * (1.0 - 0.4 * pass), 0.40, 0.95),
            best.best_momentum,
            nm_clamp(best.best_momentum + 0.05 * (1.0 - 0.4 * pass), 0.40, 0.95)
        };
        double l2_cands[3] = {
            nm_clamp(best.best_l2 * (1.0 - scale), 1e-5, 0.05),
            best.best_l2,
            nm_clamp(best.best_l2 * (1.0 + scale), 1e-5, 0.05)
        };

        for (int il = 0; il < 3; ++il) {
            for (int im = 0; im < 3; ++im) {
                for (int id = 0; id < 3; ++id) {
                    size_t cnt = 0u;
                    if (nm_collect_walkforward_fold_logits(
                            bars, n_bars, recent_vol_mean, solar_norm, news_pressure,
                            lr_cands[il], mom_cands[im], l2_cands[id], epochs_clamped,
                            logits, targets_bin, next_rets, cap, &cnt) != 0 || cnt == 0u) {
                        continue;
                    }
                    for (int dt = -2; dt <= 2; ++dt) {
                        double t_cand = nm_clamp(best.best_temperature * (1.0 + 0.08 * (double)dt), 1.0, 4.0);
                        for (int de = -1; de <= 1; ++de) {
                            double e_cand = nm_clamp(best.best_enter_deadband + 0.008 * (double)de, 0.02, 0.18);
                            for (int dx = -1; dx <= 1; ++dx) {
                                double x_cand = nm_clamp(best.best_exit_deadband + 0.004 * (double)dx, 0.005, e_cand - 0.005);
                                double brier = 0.0, ece = 0.0, flip = 0.0, acc = 0.0, loss = 0.0;
                                nm_eval_logits_with_cal_and_deadband(
                                    logits, targets_bin, next_rets, cnt,
                                    t_cand, e_cand, x_cand,
                                    &brier, &ece, &flip, &acc, &loss);
                                if (loss < best.objective_loss) {
                                    best.best_lr = lr_cands[il];
                                    best.best_momentum = mom_cands[im];
                                    best.best_l2 = l2_cands[id];
                                    best.best_temperature = t_cand;
                                    best.best_enter_deadband = e_cand;
                                    best.best_exit_deadband = x_cand;
                                    best.brier_score = brier;
                                    best.ece = ece;
                                    best.flip_flop_rate = flip;
                                    best.accuracy_pct = acc;
                                    best.objective_loss = loss;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    free(logits);
    free(targets_bin);
    free(next_rets);
    *out_res = best;
    return 0;
}

/* ============================================================================
 * Multi-Asset RVOL Surge, Z-Score & 65%/35% Microstructure+News Score
 * ============================================================================ */

int32_t nm_compute_asset_rvol(
    const NmBar *bars,
    size_t n_bars,
    double news_pressure,
    NmRvolMetrics *out_metrics
) {
    if (!bars || !out_metrics || n_bars < 2u) return -1;
    if (TRADE_EXECUTION_ENABLED != 0) return -1;

    double baseline_vol = nm_compute_recent_vol_mean(bars, n_bars);
    double rvol_max = 0.0;
    int32_t spike_count = 0;
    double last5[5] = {1.0, 1.0, 1.0, 1.0, 1.0};

    double vol_sum = 0.0, vol_sq_sum = 0.0;
    double ret_sum = 0.0, ret_sq_sum = 0.0;
    size_t ret_cnt = n_bars - 1u;
    double last_ret = 0.0;

    for (size_t i = 0; i < n_bars; ++i) {
        double v = isfinite(bars[i].volume) && bars[i].volume >= 0.0 ? bars[i].volume : 0.0;
        vol_sum += v;
        vol_sq_sum += v * v;
        double rv = baseline_vol > 0.0 ? v / baseline_vol : 1.0;
        if (rv > rvol_max) rvol_max = rv;
        if (rv >= 1.35) spike_count++;
        last5[i % 5u] = rv;

        if (i > 0u) {
            double r = bars[i - 1u].close > 0.0
                ? ((bars[i].close - bars[i - 1u].close) / bars[i - 1u].close) * 100.0
                : 0.0;
            ret_sum += r;
            ret_sq_sum += r * r;
            last_ret = r;
        }
    }

    size_t l5_n = n_bars < 5u ? n_bars : 5u;
    double l5_sum = 0.0;
    for (size_t j = 0; j < l5_n; ++j) l5_sum += last5[j];
    double last_rv = baseline_vol > 0.0 ? bars[n_bars - 1u].volume / baseline_vol : 1.0;
    double rvol_latest = 0.45 * last_rv + 0.55 * (l5_sum / (double)l5_n);

    double vol_mean = vol_sum / (double)n_bars;
    double vol_var = (vol_sq_sum / (double)n_bars) - (vol_mean * vol_mean);
    double vol_std = vol_var > 1e-12 ? sqrt(vol_var) : 1e-6;
    double vol_z = nm_clamp((bars[n_bars - 1u].volume - vol_mean) / vol_std, -6.0, 6.0);

    double ret_mean = ret_cnt > 0u ? ret_sum / (double)ret_cnt : 0.0;
    double ret_var = ret_cnt > 0u ? (ret_sq_sum / (double)ret_cnt) - (ret_mean * ret_mean) : 0.0;
    double ret_std = ret_var > 1e-12 ? sqrt(ret_var) : 1e-6;
    double z_score = nm_clamp((last_ret - ret_mean) / ret_std, -6.0, 6.0);

    double first_close = bars[0].close;
    double last_close = bars[n_bars - 1u].close;
    double price_chg_pct = first_close > 0.0 ? ((last_close - first_close) / first_close) * 100.0 : 0.0;

    double spike_ratio = (double)spike_count / (double)(n_bars < 20u ? n_bars : 20u);
    double micro_score = nm_clamp01(
        0.45 * nm_clamp01(rvol_latest / 3.0) +
        0.30 * nm_clamp01(fabs(z_score) / 3.5) +
        0.25 * nm_clamp01(spike_ratio)
    ) * 100.0;
    double news_score = nm_clamp01(news_pressure) * 100.0;
    double composite = 0.65 * micro_score + 0.35 * news_score;

    out_metrics->rvol_latest = rvol_latest;
    out_metrics->rvol_max = rvol_max;
    out_metrics->rvol_spike_count = spike_count;
    out_metrics->z_score = z_score;
    out_metrics->volume_z_score = vol_z;
    out_metrics->price_change_pct = price_chg_pct;
    out_metrics->last_price = last_close;
    out_metrics->microstructure_score = micro_score;
    out_metrics->news_score = news_score;
    out_metrics->composite_score = composite;
    out_metrics->surge_detected = (rvol_latest >= 1.35 || vol_z >= 1.75) ? 1 : 0;
    return 0;
}
