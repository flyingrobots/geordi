//! Diagnostics from the user-facing native command.
#![allow(
    unused_crate_dependencies,
    reason = "This integration test invokes the binary as a child process."
)]

use std::process::Command;

#[test]
fn a_missing_composite_path_prints_usage() -> std::io::Result<()> {
    let output = Command::new(env!("CARGO_BIN_EXE_native-render-everywhere"))
        .arg("--composite")
        .output()?;
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    let diagnostic = String::from_utf8_lossy(&output.stderr);
    assert!(diagnostic.contains("Usage: native-render-everywhere"));
    assert!(diagnostic.contains("--composite"));
    Ok(())
}
