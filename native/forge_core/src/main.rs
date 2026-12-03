use std::env;
use std::fs;
use std::path::Path;

const TRADE_EXECUTION_ENABLED: bool = false;

#[derive(Debug, PartialEq)]
struct ForgeAnalysis {
    classification: &'static str,
    recommended_tier: &'static str,
    ts_files: usize,
    api_routes: usize,
    native_binaries: usize,
    network_endpoints: Vec<&'static str>,
}

fn count_files_with_ext(dir: &Path, exts: &[&str]) -> usize {
    let mut count = 0;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if name == "node_modules" || name == ".next" || name == "target" {
                    continue;
                }
                count += count_files_with_ext(&p, exts);
            } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                if exts.iter().any(|x| x.eq_ignore_ascii_case(ext)) {
                    count += 1;
                }
            }
        }
    }
    count
}

fn analyze_workspace(root: &Path) -> ForgeAnalysis {
    let ts_files = count_files_with_ext(root, &["ts", "tsx"]);
    let api_routes = count_files_with_ext(&root.join("app").join("api"), &["ts"]);
    let native_binaries = count_files_with_ext(&root.join("native").join("bin"), &["exe"]);
    ForgeAnalysis {
        classification: "AI-heavy + real-time telemetry",
        recommended_tier: "Tier 3 (Native C# WPF UI + Rust/C++/ASM/Python Core)",
        ts_files,
        api_routes,
        native_binaries,
        network_endpoints: vec![
            "data-api.binance.vision",
            "api.exchange.coinbase.com",
            "api.kraken.com",
            "api.open-meteo.com",
            "news.google.com",
            "api.gdeltproject.org",
            "api.reliefweb.int",
        ],
    }
}

fn write_permission_manifest(out_path: &Path) -> std::io::Result<()> {
    let manifest = r#"{
  "appId": "com.nextmoves.desktop",
  "portableZeroInstall": true,
  "tradeExecutionEnabled": false,
  "permissions": {
    "filesystem": ["agent_memory/", "local_offline_db"],
    "camera": false,
    "microphone": false,
    "systemRegistryWrite": false,
    "allowedHosts": [
      "127.0.0.1",
      "data-api.binance.vision",
      "api.exchange.coinbase.com",
      "api.kraken.com",
      "api.open-meteo.com",
      "news.google.com",
      "api.gdeltproject.org",
      "api.reliefweb.int"
    ]
  },
  "governor": {
    "maxResidentMemoryMb": 256,
    "allowOnlineLlms": false
  }
}
"#;
    fs::write(out_path, manifest)
}

fn main() {
    if TRADE_EXECUTION_ENABLED {
        panic!("Safety lock violated: trading must remain disabled.");
    }
    let args: Vec<String> = env::args().collect();
    let root = if args.len() > 2 && args[1] == "--root" {
        Path::new(&args[2]).to_path_buf()
    } else {
        env::current_dir().unwrap_or_else(|_| Path::new(".").to_path_buf())
    };

    let analysis = analyze_workspace(&root);
    let perm_path = root.join("native").join("bin").join("forge.permissions.json");
    let _ = write_permission_manifest(&perm_path);

    println!(
        "{{\"forgeVersion\":\"1.0\",\"tradeExecutionEnabled\":false,\"classification\":\"{}\",\"recommendedTier\":\"{}\",\"tsFiles\":{},\"apiRoutes\":{},\"nativeBinaries\":{},\"permissionsFile\":\"{}\"}}",
        analysis.classification,
        analysis.recommended_tier,
        analysis.ts_files,
        analysis.api_routes,
        analysis.native_binaries,
        perm_path.display().to_string().replace('\\', "\\\\")
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_no_trade_and_writes_permissions() {
        assert!(!TRADE_EXECUTION_ENABLED);
        let tmp = env::temp_dir().join("forge_perm_test.json");
        write_permission_manifest(&tmp).expect("write manifest");
        let content = fs::read_to_string(&tmp).expect("read manifest");
        assert!(content.contains("\"tradeExecutionEnabled\": false"));
        assert!(content.contains("\"allowOnlineLlms\": false"));
        let _ = fs::remove_file(&tmp);
    }
}
