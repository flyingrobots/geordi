//! Process-level tests for startup ordering and headless Linux refusal.

use geordi_bijou_shadergen as _;
use geordi_bijou_wgpu_proof as _;
use pollster as _;
use std::path::Path;
use std::process::Command;
use wgpu as _;
use winit as _;

fn refused(file: &str, code: &str) -> Result<(), Box<dyn std::error::Error>> {
    let output = Command::new(env!("CARGO_BIN_EXE_geordi-bijou-window"))
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env_remove("DISPLAY")
        .env_remove("WAYLAND_DISPLAY")
        .env_remove("WAYLAND_SOCKET")
        .env_remove("XDG_RUNTIME_DIR")
        .arg(file)
        .output()?;
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
    let error: serde_json::Value = serde_json::from_slice(&output.stderr)?;
    assert_eq!(error["code"], code);
    Ok(())
}

#[test]
fn bad_input_precedes_display_access() -> Result<(), Box<dyn std::error::Error>> {
    refused(
        "fixtures/bijou-gpu/negative-width2.packed-bijou-cells.json",
        "GEORDI_E_BIJOU_UNSUPPORTED_WIDE_GLYPH",
    )
}

#[cfg(target_os = "linux")]
#[test]
fn no_display_is_a_typed_refusal() -> Result<(), Box<dyn std::error::Error>> {
    refused(
        "fixtures/bijou-gpu/width1-paint.packed-bijou-cells.json",
        "GEORDI_E_BIJOU_DISPLAY_UNAVAILABLE",
    )
}
