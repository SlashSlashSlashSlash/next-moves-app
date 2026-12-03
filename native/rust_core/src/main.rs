use std::cmp::Ordering;
use std::fs;
use std::io::{self, Read};
use std::path::Path;

pub const TRADE_EXECUTION_ENABLED: bool = false;

const NM_INPUT_DIM: usize = 8;

#[repr(C)]
#[derive(Clone, Copy, Debug)]
struct NmBar {
    open_time_ms: f64,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
    volume: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug)]
struct NmSolarPoint {
    open_time_ms: f64,
    radiation_mj_m2: f64,
    anomaly_pct: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct NmAuditItem {
    guess_index: i32,
    horizon_sec: i32,
    predicted_dir: i32,
    realized_dir: i32,
    correct: i32,
    slight_increase: i32,
    predicted01: f64,
    realized01: f64,
    logit: f64,
    residual_error: f64,
    rvol: f64,
    noise_ratio: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct NmPretrainSummary {
    total_guesses: i32,
    correct_count: i32,
    accuracy_pct: f64,
    cold_start_accuracy_pct: f64,
    improvement_pct: f64,
    brier_score: f64,
    ece: f64,
    rvol_latest: f64,
    rvol_spike_count: i32,
    noise_change_pct: f64,
    slight_increase_count: i32,
    slight_increase_rate_pct: f64,
    solar_avg_mj_m2: f64,
    solar_anomaly_pct: f64,
    calibrated_weights: [f64; NM_INPUT_DIM],
    final_word64: u64,
    final_score: f64,
    final_punishment: f64,
    total_rollbacks: i32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct NmSweetSpotResult {
    best_lr: f64,
    best_momentum: f64,
    best_l2: f64,
    best_temperature: f64,
    best_enter_deadband: f64,
    best_exit_deadband: f64,
    brier_score: f64,
    ece: f64,
    flip_flop_rate: f64,
    accuracy_pct: f64,
    objective_loss: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct NmVaultRecord {
    step: u32,
    version: u32,
    word64: u64,
    score: f64,
    residual_error: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct NmRvolMetrics {
    rvol_latest: f64,
    rvol_max: f64,
    rvol_spike_count: i32,
    z_score: f64,
    volume_z_score: f64,
    price_change_pct: f64,
    last_price: f64,
    microstructure_score: f64,
    news_score: f64,
    composite_score: f64,
    surge_detected: i32,
}

extern "C" {
    fn nm_crc32_ieee(data: *const u8, len: usize) -> u32;
    fn nm_pack_binsnap2(
        version: u32,
        word64: u64,
        score: f64,
        punishment_total: f64,
        rollbacks: u32,
        weights: *const f64,
        weight_count: u32,
        custom_root_key: *const u32,
        out_buf: *mut u8,
        out_cap: usize,
        out_crc32: *mut u32,
    ) -> i32;
    fn nm_unpack_binsnap(
        raw: *const u8,
        raw_len: usize,
        custom_root_key: *const u32,
        out_version: *mut u32,
        out_word64: *mut u64,
        out_score: *mut f64,
        out_punishment: *mut f64,
        out_rollbacks: *mut u32,
        out_weights: *mut f64,
        weights_cap: u32,
        out_weight_count: *mut u32,
        out_crc32: *mut u32,
    ) -> i32;
    fn nm_prune_vault_records(
        records: *mut NmVaultRecord,
        count: usize,
        max_records: usize,
        out_retained: *mut usize,
        out_best_kept: *mut usize,
        out_worst_kept: *mut usize,
    ) -> i32;
    fn nm_run_pretrain(
        bars: *const NmBar,
        n_bars: usize,
        solar: *const NmSolarPoint,
        n_solar: usize,
        news_pressure: f64,
        min_guesses: i32,
        epochs: i32,
        temperature: f64,
        l2_decay: f64,
        out_summary: *mut NmPretrainSummary,
        out_audits: *mut NmAuditItem,
        audits_cap: usize,
    ) -> i32;
    fn nm_run_sweetspot(
        bars: *const NmBar,
        n_bars: usize,
        solar: *const NmSolarPoint,
        n_solar: usize,
        news_pressure: f64,
        epochs: i32,
        out_res: *mut NmSweetSpotResult,
    ) -> i32;
    fn nm_compute_asset_rvol(
        bars: *const NmBar,
        n_bars: usize,
        news_pressure: f64,
        out_metrics: *mut NmRvolMetrics,
    ) -> i32;
}

/* ============================================================================
 * Pure-std RFC-8259 JSON Parser & Serializer (Zero External Crates)
 * ============================================================================ */

#[derive(Clone, Debug, PartialEq)]
enum JsonVal {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<JsonVal>),
    Obj(Vec<(String, JsonVal)>),
}

impl JsonVal {
    fn as_obj(&self) -> Option<&[(String, JsonVal)]> {
        match self {
            JsonVal::Obj(entries) => Some(entries),
            _ => None,
        }
    }

    fn get(&self, key: &str) -> Option<&JsonVal> {
        self.as_obj()?
            .iter()
            .rev()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v)
    }

    fn as_f64(&self) -> Option<f64> {
        match self {
            JsonVal::Num(n) if n.is_finite() => Some(*n),
            _ => None,
        }
    }

    fn as_str(&self) -> Option<&str> {
        match self {
            JsonVal::Str(s) => Some(s.as_str()),
            _ => None,
        }
    }

    fn as_arr(&self) -> Option<&[JsonVal]> {
        match self {
            JsonVal::Arr(a) => Some(a.as_slice()),
            _ => None,
        }
    }
}

struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    fn new(input: &'a str) -> Self {
        Self {
            bytes: input.as_bytes(),
            pos: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b' ' | b'\t' | b'\r' | b'\n' => self.pos += 1,
                _ => break,
            }
        }
    }

    fn peek(&mut self) -> Option<u8> {
        self.skip_ws();
        self.bytes.get(self.pos).copied()
    }

    fn parse(&mut self) -> Result<JsonVal, String> {
        let val = self.parse_value()?;
        self.skip_ws();
        if self.pos != self.bytes.len() {
            return Err(format!("Trailing characters at byte {}", self.pos));
        }
        Ok(val)
    }

    fn parse_value(&mut self) -> Result<JsonVal, String> {
        match self.peek() {
            Some(b'n') => self.parse_literal(b"null", JsonVal::Null),
            Some(b't') => self.parse_literal(b"true", JsonVal::Bool(true)),
            Some(b'f') => self.parse_literal(b"false", JsonVal::Bool(false)),
            Some(b'"') => self.parse_string().map(JsonVal::Str),
            Some(b'[') => self.parse_array(),
            Some(b'{') => self.parse_object(),
            Some(b'-') | Some(b'0'..=b'9') => self.parse_number(),
            Some(c) => Err(format!(
                "Unexpected byte '{}' at offset {}",
                c as char, self.pos
            )),
            None => Err("Unexpected end of JSON input".to_string()),
        }
    }

    fn parse_literal(&mut self, lit: &[u8], val: JsonVal) -> Result<JsonVal, String> {
        if self.bytes[self.pos..].starts_with(lit) {
            self.pos += lit.len();
            Ok(val)
        } else {
            Err(format!("Invalid literal at offset {}", self.pos))
        }
    }

    fn parse_hex4(&mut self) -> Result<u16, String> {
        if self.pos + 4 > self.bytes.len() {
            return Err("Truncated \\uXXXX escape".to_string());
        }
        let s = std::str::from_utf8(&self.bytes[self.pos..self.pos + 4])
            .map_err(|_| "Invalid UTF-8 in \\uXXXX".to_string())?;
        let code = u16::from_str_radix(s, 16)
            .map_err(|_| format!("Invalid hex in \\u{s}"))?;
        self.pos += 4;
        Ok(code)
    }

    fn parse_string(&mut self) -> Result<String, String> {
        if self.bytes.get(self.pos) != Some(&b'"') {
            return Err(format!("Expected '\"' at offset {}", self.pos));
        }
        self.pos += 1;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'"' {
                self.pos += 1;
                return Ok(out);
            }
            if b == b'\\' {
                self.pos += 1;
                if self.pos >= self.bytes.len() {
                    return Err("Unterminated escape in string".to_string());
                }
                let esc = self.bytes[self.pos];
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{0008}'),
                    b'f' => out.push('\u{000C}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let code = self.parse_hex4()?;
                        if (0xD800..=0xDBFF).contains(&code)
                            && self.pos + 2 <= self.bytes.len()
                            && self.bytes[self.pos] == b'\\'
                            && self.bytes[self.pos + 1] == b'u'
                        {
                            self.pos += 2;
                            let low = self.parse_hex4()?;
                            let cp = 0x10000
                                + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                            let ch = char::from_u32(cp)
                                .ok_or_else(|| "Invalid surrogate pair".to_string())?;
                            out.push(ch);
                        } else {
                            let ch = char::from_u32(code as u32)
                                .ok_or_else(|| "Invalid unicode scalar".to_string())?;
                            out.push(ch);
                        }
                    }
                    _ => return Err(format!("Invalid escape '\\{}'", esc as char)),
                }
            } else if b < 0x20 {
                return Err("Unescaped control character in string".to_string());
            } else {
                let start = self.pos;
                while self.pos < self.bytes.len() {
                    let c = self.bytes[self.pos];
                    if c == b'"' || c == b'\\' || c < 0x20 {
                        break;
                    }
                    self.pos += 1;
                }
                let slice = std::str::from_utf8(&self.bytes[start..self.pos])
                    .map_err(|_| "Invalid UTF-8 in string".to_string())?;
                out.push_str(slice);
            }
        }
        Err("Unterminated JSON string".to_string())
    }

    fn parse_number(&mut self) -> Result<JsonVal, String> {
        let start = self.pos;
        if self.bytes.get(self.pos) == Some(&b'-') {
            self.pos += 1;
        }
        if self.pos >= self.bytes.len() {
            return Err("Invalid number".to_string());
        }
        if self.bytes[self.pos] == b'0' {
            self.pos += 1;
        } else if self.bytes[self.pos].is_ascii_digit() {
            while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
                self.pos += 1;
            }
        } else {
            return Err(format!("Invalid number at offset {}", start));
        }

        if self.bytes.get(self.pos) == Some(&b'.') {
            self.pos += 1;
            if self.pos >= self.bytes.len() || !self.bytes[self.pos].is_ascii_digit() {
                return Err("Expected digit after decimal point".to_string());
            }
            while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
                self.pos += 1;
            }
        }

        if matches!(self.bytes.get(self.pos), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.bytes.get(self.pos), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if self.pos >= self.bytes.len() || !self.bytes[self.pos].is_ascii_digit() {
                return Err("Expected exponent digit".to_string());
            }
            while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
                self.pos += 1;
            }
        }

        let s = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| "Invalid UTF-8 in number".to_string())?;
        let n: f64 = s.parse().map_err(|_| format!("Invalid float '{s}'"))?;
        Ok(JsonVal::Num(n))
    }

    fn parse_array(&mut self) -> Result<JsonVal, String> {
        self.pos += 1;
        let mut items = Vec::new();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(JsonVal::Arr(items));
        }
        loop {
            let val = self.parse_value()?;
            items.push(val);
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(JsonVal::Arr(items));
                }
                _ => return Err(format!("Expected ',' or ']' at offset {}", self.pos)),
            }
        }
    }

    fn parse_object(&mut self) -> Result<JsonVal, String> {
        self.pos += 1;
        let mut entries = Vec::new();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(JsonVal::Obj(entries));
        }
        loop {
            if self.peek() != Some(b'"') {
                return Err(format!("Expected object key string at offset {}", self.pos));
            }
            let key = self.parse_string()?;
            if self.peek() != Some(b':') {
                return Err(format!("Expected ':' after key at offset {}", self.pos));
            }
            self.pos += 1;
            let val = self.parse_value()?;
            entries.push((key, val));
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(JsonVal::Obj(entries));
                }
                _ => return Err(format!("Expected ',' or '}}' at offset {}", self.pos)),
            }
        }
    }
}

fn json_escape_into(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn json_write(val: &JsonVal, out: &mut String) {
    match val {
        JsonVal::Null => out.push_str("null"),
        JsonVal::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        JsonVal::Num(n) => {
            if !n.is_finite() {
                out.push('0');
            } else if *n == 0.0 {
                out.push('0');
            } else if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 {
                out.push_str(&format!("{:.0}", n));
            } else {
                out.push_str(&format!("{n}"));
            }
        }
        JsonVal::Str(s) => json_escape_into(s, out),
        JsonVal::Arr(arr) => {
            out.push('[');
            for (i, item) in arr.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                json_write(item, out);
            }
            out.push(']');
        }
        JsonVal::Obj(entries) => {
            out.push('{');
            for (i, (k, v)) in entries.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                json_escape_into(k, out);
                out.push(':');
                json_write(v, out);
            }
            out.push('}');
        }
    }
}

fn json_stringify(val: &JsonVal) -> String {
    let mut out = String::new();
    json_write(val, &mut out);
    out
}

fn round_dp(val: f64, dp: i32) -> f64 {
    if !val.is_finite() {
        return 0.0;
    }
    let scale = 10f64.powi(dp);
    (val * scale).round() / scale
}

/* ============================================================================
 * Hex & Base64 Utilities (Pure std)
 * ============================================================================ */

#[cfg(test)]
fn encode_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 0xf) as usize] as char);
    }
    s
}

fn decode_hex(s: &str) -> Result<Vec<u8>, String> {
    let clean = s.trim();
    if clean.len() % 2 != 0 {
        return Err("Hex string must have even length".to_string());
    }
    let mut out = Vec::with_capacity(clean.len() / 2);
    let bytes = clean.as_bytes();
    for i in (0..bytes.len()).step_by(2) {
        let part = std::str::from_utf8(&bytes[i..i + 2])
            .map_err(|_| "Invalid UTF-8 in hex".to_string())?;
        let v = u8::from_str_radix(part, 16)
            .map_err(|_| format!("Invalid hex byte '{part}'"))?;
        out.push(v);
    }
    Ok(out)
}

fn encode_base64(input: &[u8]) -> String {
    const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64[((triple >> 18) & 0x3f) as usize] as char);
        out.push(B64[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            B64[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            B64[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.len() % 4 != 0 {
        return Err("Base64 length must be multiple of 4".to_string());
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    let val = |b: u8| -> Result<u32, String> {
        match b {
            b'A'..=b'Z' => Ok((b - b'A') as u32),
            b'a'..=b'z' => Ok((b - b'a' + 26) as u32),
            b'0'..=b'9' => Ok((b - b'0' + 52) as u32),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err(format!("Invalid base64 character '{}'", b as char)),
        }
    };
    for chunk in clean.chunks(4) {
        let pad = chunk.iter().rev().take_while(|&&c| c == b'=').count();
        if pad > 2 {
            return Err("Invalid base64 padding".to_string());
        }
        let c0 = val(chunk[0])?;
        let c1 = val(chunk[1])?;
        let c2 = if chunk[2] == b'=' { 0 } else { val(chunk[2])? };
        let c3 = if chunk[3] == b'=' { 0 } else { val(chunk[3])? };
        let triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
        out.push(((triple >> 16) & 0xff) as u8);
        if chunk[2] != b'=' {
            out.push(((triple >> 8) & 0xff) as u8);
        }
        if chunk[3] != b'=' {
            out.push((triple & 0xff) as u8);
        }
    }
    Ok(out)
}

fn parse_custom_key(val: Option<&JsonVal>) -> Result<Option<[u32; 4]>, String> {
    let Some(v) = val else { return Ok(None) };
    let Some(s) = v.as_str() else {
        return Err("keyHex must be a 32-character hex string".to_string());
    };
    let bytes = decode_hex(s)?;
    if bytes.len() != 16 {
        return Err("keyHex must decode to exactly 16 bytes (32 hex chars)".to_string());
    }
    Ok(Some([
        u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
        u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]),
        u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]),
        u32::from_le_bytes([bytes[12], bytes[13], bytes[14], bytes[15]]),
    ]))
}

fn parse_u64_field(obj: &JsonVal, hex_key: &str, num_key: &str) -> u64 {
    if let Some(s) = obj.get(hex_key).and_then(|v| v.as_str()) {
        let trimmed = s.trim().trim_start_matches("0x").trim_start_matches("0X");
        if let Ok(parsed) = u64::from_str_radix(trimmed, 16) {
            return parsed;
        }
    }
    if let Some(n) = obj.get(num_key).and_then(|v| v.as_f64()) {
        if n >= 0.0 {
            return n as u64;
        }
    }
    0
}

/* ============================================================================
 * Input Extraction Helpers
 * ============================================================================ */

fn parse_bars_array(arr: &[JsonVal]) -> Vec<NmBar> {
    let mut bars = Vec::with_capacity(arr.len());
    for item in arr {
        let open_time_ms = item.get("openTimeMs").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let open = item.get("open").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let high = item.get("high").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let low = item.get("low").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let close = item.get("close").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let volume = item.get("volume").and_then(|v| v.as_f64()).unwrap_or(0.0);
        if close.is_finite() && close > 0.0 && open.is_finite() && high.is_finite() && low.is_finite() && volume.is_finite() {
            bars.push(NmBar {
                open_time_ms,
                open,
                high,
                low,
                close,
                volume: volume.max(0.0),
            });
        }
    }
    bars
}

fn parse_solar_array(val: Option<&JsonVal>) -> Vec<NmSolarPoint> {
    let Some(arr) = val.and_then(|v| v.as_arr()) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let open_time_ms = item.get("openTimeMs").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let radiation_mj_m2 = item
            .get("radiationMjM2")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let anomaly_pct = item.get("anomalyPct").and_then(|v| v.as_f64()).unwrap_or(0.0);
        out.push(NmSolarPoint {
            open_time_ms,
            radiation_mj_m2,
            anomaly_pct,
        });
    }
    out
}

fn dir_label(dir: i32) -> &'static str {
    if dir > 0 {
        "UP"
    } else if dir < 0 {
        "DOWN"
    } else {
        "FLAT"
    }
}

/* ============================================================================
 * Subcommand Handlers
 * ============================================================================ */

fn handle_pretrain(root: &JsonVal) -> Result<JsonVal, String> {
    if TRADE_EXECUTION_ENABLED {
        return Err("Trading is permanently disabled".to_string());
    }
    let bars_arr = root
        .get("intradayBars")
        .and_then(|v| v.as_arr())
        .ok_or_else(|| "Missing `intradayBars` array".to_string())?;
    let bars = parse_bars_array(bars_arr);
    if bars.len() < 12 {
        return Err(format!(
            "Insufficient real intradayBars ({}): need at least 12 bars; synthetic bars are never fabricated",
            bars.len()
        ));
    }

    let solar = parse_solar_array(root.get("solarDaily"));
    let news_pressure = root
        .get("newsPressure")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.35)
        .clamp(0.0, 1.0);
    let min_guesses = root
        .get("minGuesses")
        .and_then(|v| v.as_f64())
        .unwrap_or(60.0)
        .round() as i32;
    let epochs = root
        .get("epochs")
        .and_then(|v| v.as_f64())
        .unwrap_or(3.0)
        .round() as i32;
    let temperature = root
        .get("temperature")
        .and_then(|v| v.as_f64())
        .unwrap_or(1.25);
    let l2_decay = root
        .get("l2Decay")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.001);

    let audits_cap = bars.len().max(64);
    let mut audits = vec![NmAuditItem::default(); audits_cap];
    let mut summary = NmPretrainSummary::default();

    let solar_ptr = if solar.is_empty() {
        std::ptr::null()
    } else {
        solar.as_ptr()
    };

    let rc = unsafe {
        nm_run_pretrain(
            bars.as_ptr(),
            bars.len(),
            solar_ptr,
            solar.len(),
            news_pressure,
            min_guesses,
            epochs,
            temperature,
            l2_decay,
            &mut summary,
            audits.as_mut_ptr(),
            audits_cap,
        )
    };
    if rc != 0 {
        return Err(format!("nm_run_pretrain failed with code {rc}"));
    }

    let used_audits = (summary.total_guesses.max(0) as usize).min(audits.len());
    let audits_json: Vec<JsonVal> = audits[..used_audits]
        .iter()
        .map(|a| {
            JsonVal::Obj(vec![
                ("guessIndex".into(), JsonVal::Num(a.guess_index as f64)),
                ("horizonSec".into(), JsonVal::Num(a.horizon_sec as f64)),
                (
                    "predictedDirection".into(),
                    JsonVal::Str(dir_label(a.predicted_dir).to_string()),
                ),
                (
                    "realizedDirection".into(),
                    JsonVal::Str(dir_label(a.realized_dir).to_string()),
                ),
                ("correct".into(), JsonVal::Bool(a.correct != 0)),
                ("predicted01".into(), JsonVal::Num(round_dp(a.predicted01, 4))),
                ("realized01".into(), JsonVal::Num(round_dp(a.realized01, 4))),
                ("logit".into(), JsonVal::Num(round_dp(a.logit, 5))),
                (
                    "residualError".into(),
                    JsonVal::Num(round_dp(a.residual_error, 4)),
                ),
                ("rvol".into(), JsonVal::Num(round_dp(a.rvol, 2))),
                ("noiseRatio".into(), JsonVal::Num(round_dp(a.noise_ratio, 4))),
                (
                    "slightIncrease".into(),
                    JsonVal::Bool(a.slight_increase != 0),
                ),
            ])
        })
        .collect();

    let weights_json: Vec<JsonVal> = summary
        .calibrated_weights
        .iter()
        .map(|&w| JsonVal::Num(round_dp(w, 6)))
        .collect();

    Ok(JsonVal::Obj(vec![
        (
            "totalGuesses".into(),
            JsonVal::Num(summary.total_guesses as f64),
        ),
        (
            "correctCount".into(),
            JsonVal::Num(summary.correct_count as f64),
        ),
        (
            "accuracyPct".into(),
            JsonVal::Num(round_dp(summary.accuracy_pct, 2)),
        ),
        (
            "coldStartAccuracyPct".into(),
            JsonVal::Num(round_dp(summary.cold_start_accuracy_pct, 2)),
        ),
        (
            "improvementPct".into(),
            JsonVal::Num(round_dp(summary.improvement_pct, 2)),
        ),
        (
            "brierScore".into(),
            JsonVal::Num(round_dp(summary.brier_score, 6)),
        ),
        ("ece".into(), JsonVal::Num(round_dp(summary.ece, 6))),
        (
            "rvolLatest".into(),
            JsonVal::Num(round_dp(summary.rvol_latest, 3)),
        ),
        (
            "rvolSpikeCount".into(),
            JsonVal::Num(summary.rvol_spike_count as f64),
        ),
        (
            "noiseChangePct".into(),
            JsonVal::Num(round_dp(summary.noise_change_pct, 2)),
        ),
        (
            "slightIncreaseCount".into(),
            JsonVal::Num(summary.slight_increase_count as f64),
        ),
        (
            "slightIncreaseRatePct".into(),
            JsonVal::Num(round_dp(summary.slight_increase_rate_pct, 2)),
        ),
        (
            "solarAvgMjM2".into(),
            JsonVal::Num(round_dp(summary.solar_avg_mj_m2, 2)),
        ),
        (
            "solarAnomalyPct".into(),
            JsonVal::Num(round_dp(summary.solar_anomaly_pct, 2)),
        ),
        ("calibratedWeights".into(), JsonVal::Arr(weights_json)),
        (
            "finalWord64Hex".into(),
            JsonVal::Str(format!("{:016x}", summary.final_word64)),
        ),
        (
            "reinforcementScore".into(),
            JsonVal::Num(round_dp(summary.final_score, 3)),
        ),
        (
            "rollbacks".into(),
            JsonVal::Num(summary.total_rollbacks as f64),
        ),
        (
            "tradeExecutionEnabled".into(),
            JsonVal::Bool(TRADE_EXECUTION_ENABLED),
        ),
        ("audits".into(), JsonVal::Arr(audits_json)),
    ]))
}

fn handle_sweetspot(root: &JsonVal) -> Result<JsonVal, String> {
    if TRADE_EXECUTION_ENABLED {
        return Err("Trading is permanently disabled".to_string());
    }
    let bars_arr = root
        .get("intradayBars")
        .and_then(|v| v.as_arr())
        .ok_or_else(|| "Missing `intradayBars` array".to_string())?;
    let bars = parse_bars_array(bars_arr);
    if bars.len() < 12 {
        return Err(format!(
            "Insufficient real intradayBars ({}): need at least 12 bars for walk-forward folds",
            bars.len()
        ));
    }

    let solar = parse_solar_array(root.get("solarDaily"));
    let news_pressure = root
        .get("newsPressure")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.35)
        .clamp(0.0, 1.0);
    let epochs = root
        .get("epochs")
        .and_then(|v| v.as_f64())
        .unwrap_or(2.0)
        .round() as i32;

    let solar_ptr = if solar.is_empty() {
        std::ptr::null()
    } else {
        solar.as_ptr()
    };

    let mut res = NmSweetSpotResult::default();
    let rc = unsafe {
        nm_run_sweetspot(
            bars.as_ptr(),
            bars.len(),
            solar_ptr,
            solar.len(),
            news_pressure,
            epochs,
            &mut res,
        )
    };
    if rc != 0 {
        return Err(format!("nm_run_sweetspot failed with code {rc}"));
    }

    Ok(JsonVal::Obj(vec![
        ("bestLr".into(), JsonVal::Num(round_dp(res.best_lr, 6))),
        (
            "bestMomentum".into(),
            JsonVal::Num(round_dp(res.best_momentum, 6)),
        ),
        ("bestL2".into(), JsonVal::Num(round_dp(res.best_l2, 6))),
        (
            "bestTemperature".into(),
            JsonVal::Num(round_dp(res.best_temperature, 4)),
        ),
        (
            "bestEnterDeadband".into(),
            JsonVal::Num(round_dp(res.best_enter_deadband, 5)),
        ),
        (
            "bestExitDeadband".into(),
            JsonVal::Num(round_dp(res.best_exit_deadband, 5)),
        ),
        (
            "brierScore".into(),
            JsonVal::Num(round_dp(res.brier_score, 6)),
        ),
        ("ece".into(), JsonVal::Num(round_dp(res.ece, 6))),
        (
            "flipFlopRate".into(),
            JsonVal::Num(round_dp(res.flip_flop_rate, 6)),
        ),
        (
            "accuracyPct".into(),
            JsonVal::Num(round_dp(res.accuracy_pct, 2)),
        ),
        (
            "objectiveLoss".into(),
            JsonVal::Num(round_dp(res.objective_loss, 6)),
        ),
        (
            "tradeExecutionEnabled".into(),
            JsonVal::Bool(TRADE_EXECUTION_ENABLED),
        ),
    ]))
}

fn handle_vault_save(root: &JsonVal) -> Result<JsonVal, String> {
    if TRADE_EXECUTION_ENABLED {
        return Err("Trading is permanently disabled".to_string());
    }
    let version = root
        .get("version")
        .and_then(|v| v.as_f64())
        .unwrap_or(1.0)
        .max(0.0) as u32;
    let word64 = parse_u64_field(root, "word64Hex", "word64");
    let score = root.get("score").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let punishment_total = root
        .get("punishmentTotal")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let rollbacks = root
        .get("rollbacks")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
        .max(0.0) as u32;
    let weights: Vec<f64> = root
        .get("weights")
        .and_then(|v| v.as_arr())
        .map(|arr| {
            arr.iter()
                .map(|item| item.as_f64().unwrap_or(0.0))
                .collect()
        })
        .unwrap_or_default();

    let custom_key = parse_custom_key(root.get("keyHex"))?;
    let key_ptr = custom_key
        .as_ref()
        .map(|k| k.as_ptr())
        .unwrap_or(std::ptr::null());

    // Bounded pruning of redundant median records while preserving best checkpoints
    // and top worst instructive failures.
    let mut records: Vec<NmVaultRecord> = root
        .get("records")
        .and_then(|v| v.as_arr())
        .map(|arr| {
            arr.iter()
                .map(|r| NmVaultRecord {
                    step: r
                        .get("step")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0)
                        .max(0.0) as u32,
                    version: r
                        .get("version")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0)
                        .max(0.0) as u32,
                    word64: parse_u64_field(r, "word64Hex", "word64"),
                    score: r.get("score").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    residual_error: r
                        .get("residualError")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0),
                })
                .collect()
        })
        .unwrap_or_default();

    let orig_records_len = records.len();
    let max_records = root
        .get("maxRecords")
        .and_then(|v| v.as_f64())
        .unwrap_or(32.0)
        .max(2.0) as usize;
    let mut retained = orig_records_len;
    let mut best_kept = 0usize;
    let mut worst_kept = 0usize;
    if !records.is_empty() {
        let rc_prune = unsafe {
            nm_prune_vault_records(
                records.as_mut_ptr(),
                records.len(),
                max_records,
                &mut retained,
                &mut best_kept,
                &mut worst_kept,
            )
        };
        if rc_prune != 0 {
            return Err("Failed to prune vault records".to_string());
        }
        records.truncate(retained);
    }

    let expected_len = 24usize + 32usize + weights.len() * 8usize;
    let mut out_buf = vec![0u8; expected_len];
    let mut out_crc = 0u32;
    let weights_ptr = if weights.is_empty() {
        std::ptr::null()
    } else {
        weights.as_ptr()
    };

    let packed_len = unsafe {
        nm_pack_binsnap2(
            version,
            word64,
            score,
            punishment_total,
            rollbacks,
            weights_ptr,
            weights.len() as u32,
            key_ptr,
            out_buf.as_mut_ptr(),
            out_buf.len(),
            &mut out_crc,
        )
    };
    if packed_len <= 0 {
        return Err("Failed to pack BINSNAP2 binary vault".to_string());
    }
    out_buf.truncate(packed_len as usize);

    let out_path = root.get("path").and_then(|v| v.as_str());
    if let Some(p) = out_path {
        if let Some(parent) = Path::new(p).parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating directory `{}`: {e}", parent.display()))?;
            }
        }
        fs::write(p, &out_buf).map_err(|e| format!("Failed writing `{p}`: {e}"))?;
    }

    let pruned_json: Vec<JsonVal> = records
        .iter()
        .map(|r| {
            JsonVal::Obj(vec![
                ("step".into(), JsonVal::Num(r.step as f64)),
                ("version".into(), JsonVal::Num(r.version as f64)),
                ("word64Hex".into(), JsonVal::Str(format!("{:016x}", r.word64))),
                ("score".into(), JsonVal::Num(round_dp(r.score, 4))),
                (
                    "residualError".into(),
                    JsonVal::Num(round_dp(r.residual_error, 6)),
                ),
            ])
        })
        .collect();

    let mut fields = vec![
        ("format".into(), JsonVal::Str("BINSNAP2".to_string())),
        ("byteLength".into(), JsonVal::Num(out_buf.len() as f64)),
        ("crc32".into(), JsonVal::Str(format!("{out_crc:08x}"))),
        (
            "prunedCount".into(),
            JsonVal::Num((orig_records_len.saturating_sub(retained)) as f64),
        ),
        ("retainedRecords".into(), JsonVal::Num(retained as f64)),
        ("bestCheckpointCount".into(), JsonVal::Num(best_kept as f64)),
        ("worstFailureCount".into(), JsonVal::Num(worst_kept as f64)),
        ("prunedRecords".into(), JsonVal::Arr(pruned_json)),
        ("blobBase64".into(), JsonVal::Str(encode_base64(&out_buf))),
        (
            "tradeExecutionEnabled".into(),
            JsonVal::Bool(TRADE_EXECUTION_ENABLED),
        ),
    ];
    if let Some(p) = out_path {
        fields.push(("path".into(), JsonVal::Str(p.to_string())));
    }
    Ok(JsonVal::Obj(fields))
}

fn handle_vault_load(root: &JsonVal) -> Result<JsonVal, String> {
    if TRADE_EXECUTION_ENABLED {
        return Err("Trading is permanently disabled".to_string());
    }
    let raw: Vec<u8> = if let Some(p) = root.get("path").and_then(|v| v.as_str()) {
        fs::read(p).map_err(|e| format!("Failed reading vault file `{p}`: {e}"))?
    } else if let Some(b64) = root.get("blobBase64").and_then(|v| v.as_str()) {
        decode_base64(b64)?
    } else if let Some(hx) = root.get("blobHex").and_then(|v| v.as_str()) {
        decode_hex(hx)?
    } else {
        return Err("Provide `path`, `blobBase64`, or `blobHex`".to_string());
    };

    let custom_key = parse_custom_key(root.get("keyHex"))?;
    let key_ptr = custom_key
        .as_ref()
        .map(|k| k.as_ptr())
        .unwrap_or(std::ptr::null());

    // First probe weight count safely with zero weights buffer, or allocate upper bound.
    let max_weights = (raw.len() / 8).max(1);
    let mut weights = vec![0.0f64; max_weights];
    let mut version = 0u32;
    let mut word64 = 0u64;
    let mut score = 0.0f64;
    let mut punishment = 0.0f64;
    let mut rollbacks = 0u32;
    let mut weight_count = 0u32;
    let mut crc32 = 0u32;

    let fmt = unsafe {
        nm_unpack_binsnap(
            raw.as_ptr(),
            raw.len(),
            key_ptr,
            &mut version,
            &mut word64,
            &mut score,
            &mut punishment,
            &mut rollbacks,
            weights.as_mut_ptr(),
            weights.len() as u32,
            &mut weight_count,
            &mut crc32,
        )
    };
    if fmt < 0 {
        let reason = match fmt {
            -6 => "BINSNAP2 CRC32 integrity check failed (corrupted or wrong key)",
            -2 | -4 => "Truncated or length-mismatched BINSNAP frame",
            _ => "Unrecognized binary vault magic (expected BINSNAP2 or BINSNAP1)",
        };
        return Err(reason.to_string());
    }

    let used_w = (weight_count as usize).min(weights.len());
    let weights_json: Vec<JsonVal> = weights[..used_w]
        .iter()
        .map(|&w| JsonVal::Num(w))
        .collect();
    let fmt_str = if fmt == 2 { "BINSNAP2" } else { "BINSNAP1" };
    let crc_hex = if fmt == 2 {
        format!("{crc32:08x}")
    } else {
        let legacy_crc = unsafe { nm_crc32_ieee(raw.as_ptr(), raw.len()) };
        format!("{legacy_crc:08x}")
    };

    Ok(JsonVal::Obj(vec![
        ("format".into(), JsonVal::Str(fmt_str.to_string())),
        ("version".into(), JsonVal::Num(version as f64)),
        ("word64Hex".into(), JsonVal::Str(format!("{word64:016x}"))),
        ("score".into(), JsonVal::Num(score)),
        ("punishmentTotal".into(), JsonVal::Num(punishment)),
        ("rollbacks".into(), JsonVal::Num(rollbacks as f64)),
        ("weights".into(), JsonVal::Arr(weights_json)),
        ("byteLength".into(), JsonVal::Num(raw.len() as f64)),
        ("crc32".into(), JsonVal::Str(crc_hex)),
        ("crcValid".into(), JsonVal::Bool(true)),
        (
            "tradeExecutionEnabled".into(),
            JsonVal::Bool(TRADE_EXECUTION_ENABLED),
        ),
    ]))
}

fn handle_rvol_rank(root: &JsonVal) -> Result<JsonVal, String> {
    if TRADE_EXECUTION_ENABLED {
        return Err("Trading is permanently disabled".to_string());
    }
    let assets_arr = root
        .get("assets")
        .and_then(|v| v.as_arr())
        .ok_or_else(|| "Missing `assets` array".to_string())?;
    if assets_arr.is_empty() {
        return Err("`assets` array must not be empty".to_string());
    }
    let default_news = root
        .get("defaultNewsPressure")
        .or_else(|| root.get("newsPressure"))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.5)
        .clamp(0.0, 1.0);

    struct RankedRow {
        symbol: String,
        metrics: NmRvolMetrics,
    }

    let mut rows = Vec::with_capacity(assets_arr.len());
    for asset in assets_arr {
        let symbol = asset
            .get("symbol")
            .and_then(|v| v.as_str())
            .unwrap_or("UNKNOWN")
            .to_string();
        let news_p = asset
            .get("newsPressure")
            .and_then(|v| v.as_f64())
            .unwrap_or(default_news)
            .clamp(0.0, 1.0);
        let bars_arr = asset
            .get("bars")
            .and_then(|v| v.as_arr())
            .ok_or_else(|| format!("Asset `{symbol}` missing `bars` array"))?;
        let bars = parse_bars_array(bars_arr);
        if bars.len() < 2 {
            return Err(format!(
                "Asset `{symbol}` has insufficient real bars ({})",
                bars.len()
            ));
        }

        let mut metrics = NmRvolMetrics::default();
        let rc = unsafe {
            nm_compute_asset_rvol(bars.as_ptr(), bars.len(), news_p, &mut metrics)
        };
        if rc != 0 {
            return Err(format!("Failed computing RVOL metrics for `{symbol}`"));
        }
        rows.push(RankedRow { symbol, metrics });
    }

    rows.sort_by(|a, b| {
        b.metrics
            .composite_score
            .partial_cmp(&a.metrics.composite_score)
            .unwrap_or(Ordering::Equal)
            .then_with(|| {
                b.metrics
                    .rvol_latest
                    .partial_cmp(&a.metrics.rvol_latest)
                    .unwrap_or(Ordering::Equal)
            })
            .then_with(|| a.symbol.cmp(&b.symbol))
    });

    let ranked_json: Vec<JsonVal> = rows
        .iter()
        .enumerate()
        .map(|(idx, row)| {
            let m = &row.metrics;
            JsonVal::Obj(vec![
                ("rank".into(), JsonVal::Num((idx + 1) as f64)),
                ("symbol".into(), JsonVal::Str(row.symbol.clone())),
                ("rvolLatest".into(), JsonVal::Num(round_dp(m.rvol_latest, 3))),
                ("rvolMax".into(), JsonVal::Num(round_dp(m.rvol_max, 3))),
                (
                    "rvolSpikeCount".into(),
                    JsonVal::Num(m.rvol_spike_count as f64),
                ),
                ("zScore".into(), JsonVal::Num(round_dp(m.z_score, 3))),
                (
                    "volumeZScore".into(),
                    JsonVal::Num(round_dp(m.volume_z_score, 3)),
                ),
                (
                    "priceChangePct".into(),
                    JsonVal::Num(round_dp(m.price_change_pct, 3)),
                ),
                ("lastPrice".into(), JsonVal::Num(round_dp(m.last_price, 6))),
                (
                    "microstructureScore".into(),
                    JsonVal::Num(round_dp(m.microstructure_score, 2)),
                ),
                ("newsScore".into(), JsonVal::Num(round_dp(m.news_score, 2))),
                (
                    "compositeScore".into(),
                    JsonVal::Num(round_dp(m.composite_score, 2)),
                ),
                ("surgeDetected".into(), JsonVal::Bool(m.surge_detected != 0)),
            ])
        })
        .collect();

    Ok(JsonVal::Obj(vec![
        (
            "tradeExecutionEnabled".into(),
            JsonVal::Bool(TRADE_EXECUTION_ENABLED),
        ),
        ("assetCount".into(), JsonVal::Num(ranked_json.len() as f64)),
        ("rankedAssets".into(), JsonVal::Arr(ranked_json)),
    ]))
}

fn dispatch(cmd: &str, stdin_str: &str) -> Result<JsonVal, String> {
    let root = JsonParser::new(stdin_str).parse()?;
    match cmd {
        "pretrain" => handle_pretrain(&root),
        "sweetspot" => handle_sweetspot(&root),
        "vault-save" => handle_vault_save(&root),
        "vault-load" => handle_vault_load(&root),
        "rvol-rank" => handle_rvol_rank(&root),
        other => Err(format!(
            "Unknown subcommand `{other}`. Expected: pretrain | sweetspot | vault-save | vault-load | rvol-rank"
        )),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 || matches!(args[1].as_str(), "--help" | "-h" | "help") {
        let info = JsonVal::Obj(vec![
            ("binary".into(), JsonVal::Str("next_moves_core".into())),
            (
                "tradeExecutionEnabled".into(),
                JsonVal::Bool(TRADE_EXECUTION_ENABLED),
            ),
            (
                "subcommands".into(),
                JsonVal::Arr(vec![
                    JsonVal::Str("pretrain".into()),
                    JsonVal::Str("sweetspot".into()),
                    JsonVal::Str("vault-save".into()),
                    JsonVal::Str("vault-load".into()),
                    JsonVal::Str("rvol-rank".into()),
                ]),
            ),
        ]);
        println!("{}", json_stringify(&info));
        return;
    }

    let cmd = args[1].as_str();
    let mut stdin_buf = String::new();
    if let Err(e) = io::stdin().read_to_string(&mut stdin_buf) {
        let err_json = JsonVal::Obj(vec![
            ("error".into(), JsonVal::Str(format!("Failed reading stdin: {e}"))),
            (
                "tradeExecutionEnabled".into(),
                JsonVal::Bool(TRADE_EXECUTION_ENABLED),
            ),
        ]);
        eprintln!("{}", json_stringify(&err_json));
        std::process::exit(1);
    }

    match dispatch(cmd, &stdin_buf) {
        Ok(res) => println!("{}", json_stringify(&res)),
        Err(msg) => {
            let err_json = JsonVal::Obj(vec![
                ("error".into(), JsonVal::Str(msg)),
                ("crcValid".into(), JsonVal::Bool(false)),
                (
                    "tradeExecutionEnabled".into(),
                    JsonVal::Bool(TRADE_EXECUTION_ENABLED),
                ),
            ]);
            eprintln!("{}", json_stringify(&err_json));
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_real_like_bars(count: usize) -> Vec<JsonVal> {
        let mut bars = Vec::with_capacity(count);
        let mut price = 62000.0f64;
        for i in 0..count {
            let phase = (i as f64) * 0.37;
            let ret = 0.0011 * phase.sin() + if i % 11 == 0 { 0.0018 } else { -0.0002 };
            let open = price;
            let close = open * (1.0 + ret);
            let high = open.max(close) * 1.0009;
            let low = open.min(close) * 0.9991;
            let volume = 100.0 + ((i % 7) as f64) * 18.0 + if i % 11 == 0 { 160.0 } else { 0.0 };
            price = close;
            bars.push(JsonVal::Obj(vec![
                ("openTimeMs".into(), JsonVal::Num(1_700_000_000_000.0 + (i as f64) * 60_000.0)),
                ("open".into(), JsonVal::Num(open)),
                ("high".into(), JsonVal::Num(high)),
                ("low".into(), JsonVal::Num(low)),
                ("close".into(), JsonVal::Num(close)),
                ("volume".into(), JsonVal::Num(volume)),
            ]));
        }
        bars
    }

    #[test]
    fn safety_invariant_no_trade_execution() {
        assert!(!TRADE_EXECUTION_ENABLED);
    }

    #[test]
    fn json_roundtrip_and_escapes() {
        let input = r#"{"msg":"hello \"world\"\nline2","arr":[1,-2.5e2,true,null],"nested":{"ok":false}}"#;
        let parsed = JsonParser::new(input).parse().expect("valid json");
        assert_eq!(
            parsed.get("msg").and_then(|v| v.as_str()),
            Some("hello \"world\"\nline2")
        );
        let arr = parsed.get("arr").and_then(|v| v.as_arr()).unwrap();
        assert_eq!(arr[1].as_f64(), Some(-250.0));
        let serialized = json_stringify(&parsed);
        let reparsed = JsonParser::new(&serialized).parse().expect("reparse");
        assert_eq!(parsed, reparsed);
    }

    #[test]
    fn pretrain_honest_walk_forward_and_rejects_short_input() {
        let short_req = JsonVal::Obj(vec![("intradayBars".into(), JsonVal::Arr(make_real_like_bars(5)))]);
        assert!(dispatch("pretrain", &json_stringify(&short_req)).is_err());

        let req = JsonVal::Obj(vec![
            ("intradayBars".into(), JsonVal::Arr(make_real_like_bars(140))),
            (
                "solarDaily".into(),
                JsonVal::Arr(vec![
                    JsonVal::Obj(vec![
                        ("openTimeMs".into(), JsonVal::Num(1_700_000_000_000.0)),
                        ("radiationMjM2".into(), JsonVal::Num(16.2)),
                        ("anomalyPct".into(), JsonVal::Num(4.5)),
                    ]),
                    JsonVal::Obj(vec![
                        ("openTimeMs".into(), JsonVal::Num(1_700_086_400_000.0)),
                        ("radiationMjM2".into(), JsonVal::Num(18.6)),
                        ("anomalyPct".into(), JsonVal::Num(6.1)),
                    ]),
                ]),
            ),
            ("newsPressure".into(), JsonVal::Num(0.55)),
            ("minGuesses".into(), JsonVal::Num(60.0)),
            ("epochs".into(), JsonVal::Num(3.0)),
            ("temperature".into(), JsonVal::Num(1.25)),
            ("l2Decay".into(), JsonVal::Num(0.001)),
        ]);

        let out = dispatch("pretrain", &json_stringify(&req)).expect("pretrain succeeds");
        let total = out.get("totalGuesses").and_then(|v| v.as_f64()).unwrap();
        assert!(total >= 50.0, "expected >= 50 checks, got {total}");
        let acc = out.get("accuracyPct").and_then(|v| v.as_f64()).unwrap();
        let correct = out.get("correctCount").and_then(|v| v.as_f64()).unwrap();
        assert!((acc - (correct / total) * 100.0).abs() < 0.05);
        let brier = out.get("brierScore").and_then(|v| v.as_f64()).unwrap();
        let ece = out.get("ece").and_then(|v| v.as_f64()).unwrap();
        assert!((0.0..=1.0).contains(&brier));
        assert!((0.0..=1.0).contains(&ece));
        let weights = out.get("calibratedWeights").and_then(|v| v.as_arr()).unwrap();
        assert_eq!(weights.len(), 8);
        let w_sum: f64 = weights.iter().filter_map(|v| v.as_f64()).sum();
        assert!((w_sum - 1.0).abs() < 1e-3);
        let audits = out.get("audits").and_then(|v| v.as_arr()).unwrap();
        assert_eq!(audits.len(), total as usize);
    }

    #[test]
    fn sweetspot_grid_and_coordinate_search() {
        let req = JsonVal::Obj(vec![
            ("intradayBars".into(), JsonVal::Arr(make_real_like_bars(130))),
            ("newsPressure".into(), JsonVal::Num(0.45)),
            ("epochs".into(), JsonVal::Num(2.0)),
        ]);
        let out = dispatch("sweetspot", &json_stringify(&req)).expect("sweetspot succeeds");
        let t = out.get("bestTemperature").and_then(|v| v.as_f64()).unwrap();
        let enter = out.get("bestEnterDeadband").and_then(|v| v.as_f64()).unwrap();
        let exit = out.get("bestExitDeadband").and_then(|v| v.as_f64()).unwrap();
        assert!(t >= 1.0);
        assert!(enter > exit && exit >= 0.005);
        assert!(out.get("brierScore").and_then(|v| v.as_f64()).unwrap() <= 1.0);
        assert!(out.get("ece").and_then(|v| v.as_f64()).unwrap() <= 1.0);
        assert!(out.get("flipFlopRate").and_then(|v| v.as_f64()).unwrap() <= 1.0);
    }

    #[test]
    fn vault_binsnap2_xtea_crc32_pruning_and_legacy_binsnap1() {
        let mut records = Vec::new();
        for i in 0..20 {
            records.push(JsonVal::Obj(vec![
                ("step".into(), JsonVal::Num(i as f64)),
                ("version".into(), JsonVal::Num((i + 1) as f64)),
                ("word64Hex".into(), JsonVal::Str(format!("{:016x}", 0x1000u64 + i as u64))),
                ("score".into(), JsonVal::Num(50.0 + (i as f64) * 2.5)),
                ("residualError".into(), JsonVal::Num(if i < 5 { 0.4 - i as f64 * 0.02 } else { 0.05 })),
            ]));
        }

        let save_req = JsonVal::Obj(vec![
            ("version".into(), JsonVal::Num(14.0)),
            ("word64Hex".into(), JsonVal::Str("deadbeefcafebabe".into())),
            ("score".into(), JsonVal::Num(91.25)),
            ("punishmentTotal".into(), JsonVal::Num(3.75)),
            ("rollbacks".into(), JsonVal::Num(1.0)),
            (
                "weights".into(),
                JsonVal::Arr(vec![
                    JsonVal::Num(0.55),
                    JsonVal::Num(0.3),
                    JsonVal::Num(-0.12),
                    JsonVal::Num(1.05),
                ]),
            ),
            ("records".into(), JsonVal::Arr(records)),
            ("maxRecords".into(), JsonVal::Num(6.0)),
        ]);

        let saved = dispatch("vault-save", &json_stringify(&save_req)).expect("vault-save");
        assert_eq!(saved.get("format").and_then(|v| v.as_str()), Some("BINSNAP2"));
        assert_eq!(saved.get("retainedRecords").and_then(|v| v.as_f64()), Some(6.0));
        assert_eq!(saved.get("prunedCount").and_then(|v| v.as_f64()), Some(14.0));
        assert_eq!(saved.get("bestCheckpointCount").and_then(|v| v.as_f64()), Some(3.0));
        assert_eq!(saved.get("worstFailureCount").and_then(|v| v.as_f64()), Some(3.0));

        let b64 = saved.get("blobBase64").and_then(|v| v.as_str()).unwrap();
        let raw_bytes = decode_base64(b64).unwrap();
        let load_req = JsonVal::Obj(vec![("blobBase64".into(), JsonVal::Str(b64.to_string()))]);
        let loaded = dispatch("vault-load", &json_stringify(&load_req)).expect("vault-load");
        assert_eq!(loaded.get("format").and_then(|v| v.as_str()), Some("BINSNAP2"));
        assert_eq!(loaded.get("crcValid"), Some(&JsonVal::Bool(true)));
        assert_eq!(
            loaded.get("word64Hex").and_then(|v| v.as_str()),
            Some("deadbeefcafebabe")
        );
        assert_eq!(loaded.get("score").and_then(|v| v.as_f64()), Some(91.25));

        // Verify blobHex round-trip too
        let hex_req = JsonVal::Obj(vec![("blobHex".into(), JsonVal::Str(encode_hex(&raw_bytes)))]);
        let loaded_hex = dispatch("vault-load", &json_stringify(&hex_req)).expect("vault-load hex");
        assert_eq!(loaded_hex.get("crc32"), loaded.get("crc32"));

        // Verify file path save & load round-trip
        let tmp_path = std::env::temp_dir().join("next_moves_core_test_vault.bin");
        let tmp_str = tmp_path.to_string_lossy().to_string();
        let file_save_req = JsonVal::Obj(vec![
            ("path".into(), JsonVal::Str(tmp_str.clone())),
            ("version".into(), JsonVal::Num(15.0)),
            ("word64Hex".into(), JsonVal::Str("0123456789abcdef".into())),
            ("score".into(), JsonVal::Num(88.0)),
            ("punishmentTotal".into(), JsonVal::Num(1.5)),
            ("rollbacks".into(), JsonVal::Num(0.0)),
            ("weights".into(), JsonVal::Arr(vec![JsonVal::Num(0.25), JsonVal::Num(0.75)])),
        ]);
        let _ = dispatch("vault-save", &json_stringify(&file_save_req)).expect("file save");
        let file_load_req = JsonVal::Obj(vec![("path".into(), JsonVal::Str(tmp_str))]);
        let file_loaded = dispatch("vault-load", &json_stringify(&file_load_req)).expect("file load");
        assert_eq!(file_loaded.get("score").and_then(|v| v.as_f64()), Some(88.0));
        let _ = fs::remove_file(&tmp_path);

        // Tamper 1 byte in encrypted payload -> CRC32 must fail!
        let mut raw = decode_base64(b64).unwrap();
        raw[30] ^= 0x55;
        let bad_req = JsonVal::Obj(vec![("blobBase64".into(), JsonVal::Str(encode_base64(&raw)))]);
        assert!(dispatch("vault-load", &json_stringify(&bad_req)).is_err());

        // Legacy BINSNAP1 backward-compatible load
        let mut v1 = Vec::with_capacity(44 + 16);
        v1.extend_from_slice(b"BINSNAP1");
        v1.extend_from_slice(&7u32.to_le_bytes());
        v1.extend_from_slice(&0x0123_4567_89ab_cdefu64.to_le_bytes());
        v1.extend_from_slice(&85.5f64.to_le_bytes());
        v1.extend_from_slice(&2.25f64.to_le_bytes());
        v1.extend_from_slice(&0u32.to_le_bytes());
        v1.extend_from_slice(&2u32.to_le_bytes());
        v1.extend_from_slice(&0.42f64.to_le_bytes());
        v1.extend_from_slice(&(-0.18f64).to_le_bytes());

        let v1_req = JsonVal::Obj(vec![("blobBase64".into(), JsonVal::Str(encode_base64(&v1)))]);
        let v1_loaded = dispatch("vault-load", &json_stringify(&v1_req)).expect("BINSNAP1 load");
        assert_eq!(v1_loaded.get("format").and_then(|v| v.as_str()), Some("BINSNAP1"));
        assert_eq!(v1_loaded.get("version").and_then(|v| v.as_f64()), Some(7.0));
        assert_eq!(
            v1_loaded.get("word64Hex").and_then(|v| v.as_str()),
            Some("0123456789abcdef")
        );
    }

    #[test]
    fn rvol_rank_orders_by_65_35_composite_score() {
        let mut calm_bars = make_real_like_bars(30);
        // Make SOLUSDT surge dramatically on last bars
        let mut surge_bars = make_real_like_bars(29);
        surge_bars.push(JsonVal::Obj(vec![
            ("openTimeMs".into(), JsonVal::Num(1_700_002_000_000.0)),
            ("open".into(), JsonVal::Num(62500.0)),
            ("high".into(), JsonVal::Num(63900.0)),
            ("low".into(), JsonVal::Num(62450.0)),
            ("close".into(), JsonVal::Num(63800.0)),
            ("volume".into(), JsonVal::Num(950.0)),
        ]));
        if let Some(last) = calm_bars.last_mut() {
            let _ = last;
        }

        let req = JsonVal::Obj(vec![(
            "assets".into(),
            JsonVal::Arr(vec![
                JsonVal::Obj(vec![
                    ("symbol".into(), JsonVal::Str("CALMUSDT".into())),
                    ("newsPressure".into(), JsonVal::Num(0.2)),
                    ("bars".into(), JsonVal::Arr(calm_bars)),
                ]),
                JsonVal::Obj(vec![
                    ("symbol".into(), JsonVal::Str("SURGEUSDT".into())),
                    ("newsPressure".into(), JsonVal::Num(0.85)),
                    ("bars".into(), JsonVal::Arr(surge_bars)),
                ]),
            ]),
        )]);

        let out = dispatch("rvol-rank", &json_stringify(&req)).expect("rvol-rank");
        let ranked = out.get("rankedAssets").and_then(|v| v.as_arr()).unwrap();
        assert_eq!(ranked.len(), 2);
        assert_eq!(
            ranked[0].get("symbol").and_then(|v| v.as_str()),
            Some("SURGEUSDT")
        );
        assert_eq!(ranked[0].get("rank").and_then(|v| v.as_f64()), Some(1.0));
        assert_eq!(ranked[0].get("surgeDetected"), Some(&JsonVal::Bool(true)));
    }
}
