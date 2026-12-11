//! Native window for a validated packed Bijou grid.

fn main() {}

#[cfg(test)]
mod tests {
    use std::path::Path;

    #[test]
    fn prepared_bytes_match_the_offscreen_proof() -> Result<(), Box<dyn std::error::Error>> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let input = root.join("fixtures/bijou-gpu/width1-paint.packed-bijou-cells.json");
        let scene = super::Scene::load(&root, &input, Some((67, 117)))?;
        assert_eq!(scene.prepared.sha256(), "277e96bb097114358e1bda28f2a7db483032be5e35a600ef9667951c72cd38e1");
        Ok(())
    }
}
