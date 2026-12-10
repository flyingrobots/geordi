//! Machine-readable refusal at the CLI boundary.
#![allow(
    unused_crate_dependencies,
    reason = "This integration test invokes the binary as a child process."
)]

use std::{path::Path, process::Command};

#[test]
fn unsupported_profile_emits_json_before_fixture_output() -> Result<(), Box<dyn std::error::Error>>
{
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures/render-everywhere/unsupported-strict-text");
    let output = Command::new(env!("CARGO_BIN_EXE_native-render-everywhere"))
        .arg("--check")
        .arg(path)
        .output()?;
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    let refusal: serde_json::Value = serde_json::from_slice(&output.stderr)?;
    assert_eq!(refusal["code"], "GEORDI_RENDER_UNSUPPORTED_PROFILE");
    assert_eq!(refusal["requirement"], "requires=text.fontPack");
    Ok(())
}
