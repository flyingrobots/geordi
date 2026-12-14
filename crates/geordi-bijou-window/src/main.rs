//! Native window for a validated packed Bijou grid.

mod display;
mod host;
#[cfg(test)]
mod transfer_tests;

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use geordi_bijou_wgpu_proof::{
    DEFAULT_BG, DEFAULT_FG, ErrorCode, FrameSpec, GlyphPack, PreparedCells, ProofError,
    ShaderBundle, load_packed_scene, prepare_cells,
};

struct Scene {
    prepared: PreparedCells,
    pack: GlyphPack,
    frame: FrameSpec,
    shader: ShaderBundle,
}

impl Scene {
    fn load(root: &Path, input: &Path, canvas: Option<(u32, u32)>) -> Result<Self, ProofError> {
        let (cells, pack, _) = load_packed_scene(root, input)?;
        let prepared = prepare_cells(&cells, &pack)?;
        let grid = FrameSpec::new(&prepared, &pack, None, DEFAULT_FG, DEFAULT_BG)?;
        let canvas =
            canvas.unwrap_or_else(|| (640.max(grid.canvas_px_w), 384.max(grid.canvas_px_h)));
        let frame = FrameSpec::new(&prepared, &pack, Some(canvas), DEFAULT_FG, DEFAULT_BG)?;
        let shader = ShaderBundle::load(root)?;
        Ok(Self {
            prepared,
            pack,
            frame,
            shader,
        })
    }
}

struct Options {
    input: PathBuf,
    root: PathBuf,
    canvas: Option<(u32, u32)>,
}

fn options(mut args: impl Iterator<Item = String>) -> Result<Options, ProofError> {
    let usage = || {
        ProofError::new(
            ErrorCode::Usage,
            "",
            "usage: geordi-bijou-window <packed-file> [--repo-root <dir>] [--canvas <W>x<H>]",
        )
    };
    let input = args
        .next()
        .filter(|file| !file.starts_with('-'))
        .ok_or_else(usage)?;
    let mut root = PathBuf::from(".");
    let mut canvas = None;
    while let Some(flag) = args.next() {
        let value = args.next().ok_or_else(usage)?;
        match flag.as_str() {
            "--repo-root" => root = PathBuf::from(value),
            "--canvas" => {
                let (w, h) = value.split_once('x').ok_or_else(usage)?;
                let edge = |s: &str| {
                    s.bytes()
                        .all(|b| b.is_ascii_digit())
                        .then(|| s.parse::<u32>().ok())
                        .flatten()
                        .filter(|n| *n > 0)
                };
                canvas = Some((edge(w).ok_or_else(usage)?, edge(h).ok_or_else(usage)?));
            }
            _ => return Err(usage()),
        }
    }
    Ok(Options {
        input: input.into(),
        root,
        canvas,
    })
}

fn run() -> Result<(), host::Failure> {
    let options = options(std::env::args().skip(1))?;
    let scene = Scene::load(&options.root, &options.input, options.canvas)?;
    host::open(&scene)
}

fn main() -> ExitCode {
    exit_status(run(), |diagnostic| eprintln!("{diagnostic}"))
}

fn exit_status(
    result: Result<(), host::Failure>,
    emit: impl FnOnce(serde_json::Value),
) -> ExitCode {
    if let Err(error) = result {
        emit(serde_json::json!({"code":error.code,"message":error.detail}));
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    type TestResult = Result<(), Box<dyn std::error::Error>>;

    fn paint() -> Result<Scene, ProofError> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        Scene::load(
            &root,
            &root.join("fixtures/bijou-gpu/width1-paint.packed-bijou-cells.json"),
            Some((67, 117)),
        )
    }

    #[test]
    fn prepared_bytes_match_the_offscreen_proof() -> TestResult {
        assert_eq!(
            paint()?.prepared.sha256(),
            "277e96bb097114358e1bda28f2a7db483032be5e35a600ef9667951c72cd38e1"
        );
        Ok(())
    }

    #[test]
    fn wide_cells_are_refused_before_opening_the_display() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let result = Scene::load(
            &root,
            &root.join("fixtures/bijou-gpu/negative-width2.packed-bijou-cells.json"),
            None,
        );
        assert_eq!(
            result.err().map(|error| error.code),
            Some(ErrorCode::UnsupportedWideGlyph)
        );
    }
}
