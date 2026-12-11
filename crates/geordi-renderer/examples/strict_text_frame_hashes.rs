//! Emits canonical observations for the native strict-text fixtures.
use geordi_ir::{
    load_geordi_strict_text_fixture_manifest, load_geordi_strict_text_outline_evidence_pack,
};
use geordi_renderer::render_strict_text_outline_glyphs_to_image;
use std::{error::Error, path::Path};

fn main() -> Result<(), Box<dyn Error>> {
    let directory =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/render-everywhere/strict-text");
    for name in ["geordi", "text-0123"] {
        let fixture = load_geordi_strict_text_fixture_manifest(
            directory.join(format!("{name}.strict-text.geordi.json")),
        )?;
        let evidence = load_geordi_strict_text_outline_evidence_pack(
            directory.join(format!("{name}.outline-evidence.geordi.json")),
        )?;
        let image = render_strict_text_outline_glyphs_to_image(&fixture, &evidence)?.image;
        let hash = geordi_raster::frame_hash_rgba8(
            image.width().try_into()?,
            image.height().try_into()?,
            image.rgba(),
        )
        .ok_or("invalid frame dimensions")?;
        println!("{} {hash}", fixture.id);
    }
    Ok(())
}
