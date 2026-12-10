//! Consumer contract for bytes retained by the native proof.

use geordi_bijou_shadergen::sha256_hex;
use geordi_bijou_wgpu_proof::{GlyphPack, parse_packed_cells};

// These GPU dependencies belong to the proof crate; intake runs on the CPU.
use pollster as _;
use wgpu as _;

#[test]
fn reads_bytes_covered_by_the_validated_inputs() -> Result<(), Box<dyn std::error::Error>> {
    let pack = GlyphPack::parse(include_bytes!(
        "../../../fixtures/bijou-gpu/test-glyph-pack.json"
    ))?;
    assert_eq!(sha256_hex(pack.rgba()), pack.atlas_rgba_sha256());

    let receipt =
        include_bytes!("../../../fixtures/bijou-gpu/width1-paint.packed-bijou-cells.json");
    let frame = parse_packed_cells(receipt, &pack)?;
    let document: serde_json::Value = serde_json::from_slice(receipt)?;
    let expected: Vec<u8> = serde_json::from_value(document["bytes"].clone())?;
    assert_eq!(frame.bytes(), expected.as_slice());
    assert_eq!(frame.input_receipt_sha256(), sha256_hex(receipt));
    Ok(())
}
