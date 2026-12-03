use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

fn find_tool(env_key: &str, preferred: &str, fallback: &str) -> String {
    if let Ok(val) = env::var(env_key) {
        if !val.trim().is_empty() {
            return val;
        }
    }
    if Path::new(preferred).exists() {
        return preferred.to_string();
    }
    fallback.to_string()
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));

    let c_src = manifest_dir.join("..").join("c_core").join("c_kernel.c");
    let c_src_canon = c_src.canonicalize().unwrap_or(c_src);
    let c_src_str = c_src_canon.to_string_lossy();
    let c_src_clean = c_src_str.strip_prefix(r"\\?\").unwrap_or(&c_src_str);
    println!("cargo:rerun-if-changed={c_src_clean}");

    let gcc = find_tool("CC", r"C:\msys64\mingw64\bin\gcc.exe", "gcc");
    let ar = find_tool("AR", r"C:\msys64\mingw64\bin\ar.exe", "ar");

    let obj_path = out_dir.join("c_kernel.o");
    let lib_path = out_dir.join("libc_kernel.a");

    let status_cc = Command::new(&gcc)
        .args([
            "-O3",
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-c",
        ])
        .arg(c_src_clean)
        .arg("-o")
        .arg(&obj_path)
        .status()
        .unwrap_or_else(|e| panic!("Failed to launch C compiler `{gcc}`: {e}"));

    if !status_cc.success() {
        panic!("C compilation failed for {c_src_clean}");
    }

    if lib_path.exists() {
        let _ = std::fs::remove_file(&lib_path);
    }

    let status_ar = Command::new(&ar)
        .arg("rcs")
        .arg(&lib_path)
        .arg(&obj_path)
        .status()
        .unwrap_or_else(|e| panic!("Failed to launch archiver `{ar}`: {e}"));

    if !status_ar.success() {
        panic!("Archiving libc_kernel.a failed");
    }

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=c_kernel");
}
