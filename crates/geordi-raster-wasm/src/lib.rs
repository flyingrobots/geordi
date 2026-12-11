//! A bounded, single-instance interface to the shared native Geordi IR renderer.
//! See the crate README for the linear-memory ownership contract and status table.
// SAFETY: Every published symbol has a unique name in this standalone module.
// No Rust code dereferences a host-supplied pointer.
#![cfg_attr(
    target_arch = "wasm32",
    expect(unsafe_code, reason = "publish unique WebAssembly ABI symbols")
)]
use geordi_ir::{
    GeordiIrValidationError, parse_geordi_ir, parse_geordi_strict_text_fixture_manifest,
    parse_geordi_strict_text_outline_evidence_pack,
};
use geordi_renderer::{
    GeordiRuntimeUnsupportedProfileError, RenderedImage, render_geordi_to_image,
    render_strict_text_outline_glyphs_to_image, strict_text_canvas_dimensions,
};
use std::{cell::RefCell, error::Error};

const INPUT_LIMIT: usize = 4 * 1024 * 1024;
const PIXEL_LIMIT: u32 = 4_194_304;

/// Stable ABI result codes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    /// The operation completed.
    Ok = 0,
    /// The requested input allocation exceeds the supported limit.
    InputLimit = 1,
    /// The requested input range is outside the current allocation.
    InputBounds = 2,
    /// The input is not a UTF-8 Geordi IR JSON document.
    InvalidInput = 3,
    /// The parsed IR fails domain validation.
    InvalidIr = 4,
    /// The requested runtime profile is unsupported.
    UnsupportedProfile = 5,
    /// The scene exceeds the frame capacity of this ABI.
    FrameLimit = 6,
    /// The renderer refuses a scene node.
    UnsupportedNode = 7,
    /// The renderer could not complete canonical output.
    RenderError = 8,
}

struct Frame {
    image: RenderedImage,
    hash: String,
}

struct State {
    input: Vec<u8>,
    frame: Option<Frame>,
}

thread_local! {
    static STATE: RefCell<State> = const { RefCell::new(State {input: Vec::new(), frame: None}) };
}

fn render(bytes: &[u8]) -> Result<Frame, Status> {
    let json = str::from_utf8(bytes).map_err(|_| Status::InvalidInput)?;
    let ir = parse_geordi_ir(json).map_err(|_| Status::InvalidInput)?;
    if ir.scene.width.is_sign_positive()
        && ir.scene.height.is_sign_positive()
        && ir.scene.width * ir.scene.height > f64::from(PIXEL_LIMIT)
    {
        return Err(Status::FrameLimit);
    }
    let image = render_geordi_to_image(&ir).map_err(|error| {
        let source = error.source();
        if source.is_some_and(<dyn Error>::is::<GeordiIrValidationError>) {
            Status::InvalidIr
        } else if source.is_some_and(<dyn Error>::is::<GeordiRuntimeUnsupportedProfileError>) {
            Status::UnsupportedProfile
        } else if error.unsupported_node().is_some() {
            Status::UnsupportedNode
        } else {
            Status::RenderError
        }
    })?;
    finish(image)
}

fn finish(image: RenderedImage) -> Result<Frame, Status> {
    let hash = image.frame_hash().map_err(|_| Status::RenderError)?;
    Ok(Frame { image, hash })
}

/// Replace the writable input buffer with `len` zero bytes and invalidate the prior frame.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn alloc_input(len: usize) -> Status {
    STATE.with_borrow_mut(|state| {
        state.frame = None;
        state.input.clear();
        if len > INPUT_LIMIT || state.input.try_reserve_exact(len).is_err() {
            return Status::InputLimit;
        }
        state.input.resize(len, 0);
        Status::Ok
    })
}

/// Writable linear-memory address for the allocated input, or null for an empty buffer.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn input_ptr() -> *mut u8 {
    STATE.with_borrow_mut(|state| {
        if state.input.is_empty() {
            std::ptr::null_mut()
        } else {
            state.input.as_mut_ptr()
        }
    })
}

/// Render the initialized prefix of the current input and replace the prior result.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn render_ir(len: usize) -> Status {
    replace_frame(|buffer| render(buffer.get(..len).ok_or(Status::InputBounds)?))
}

/// Renders consecutive fixture and outline-evidence JSON byte slices from the input buffer.
/// Invalidates any previous frame on refusal.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn render_strict_text(fixture_len: usize, evidence_len: usize) -> Status {
    replace_frame(|buffer| {
        let (fixture, rest) = buffer
            .split_at_checked(fixture_len)
            .ok_or(Status::InputBounds)?;
        let evidence = rest.get(..evidence_len).ok_or(Status::InputBounds)?;
        let fixture = parse_geordi_strict_text_fixture_manifest(
            str::from_utf8(fixture).map_err(|_| Status::InvalidInput)?,
        )
        .map_err(|_| Status::InvalidInput)?;
        let evidence = parse_geordi_strict_text_outline_evidence_pack(
            str::from_utf8(evidence).map_err(|_| Status::InvalidInput)?,
        )
        .map_err(|_| Status::InvalidInput)?;
        let (width, height) =
            strict_text_canvas_dimensions(&fixture).map_err(|_| Status::FrameLimit)?;
        if width
            .checked_mul(height)
            .is_none_or(|n| n > PIXEL_LIMIT as usize)
        {
            return Err(Status::FrameLimit);
        }
        let result = render_strict_text_outline_glyphs_to_image(&fixture, &evidence)
            .map_err(|_| Status::RenderError)?;
        finish(result.image)
    })
}

fn replace_frame(run: impl FnOnce(&[u8]) -> Result<Frame, Status>) -> Status {
    STATE.with_borrow_mut(|state| {
        state.frame = None;
        match run(&state.input) {
            Ok(frame) => {
                state.frame = Some(frame);
                Status::Ok
            }
            Err(status) => status,
        }
    })
}

/// Width of the last successful frame, or zero.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn frame_width() -> usize {
    STATE.with_borrow(|state| state.frame.as_ref().map_or(0, |f| f.image.width()))
}

/// Height of the last successful frame, or zero.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn frame_height() -> usize {
    STATE.with_borrow(|state| state.frame.as_ref().map_or(0, |f| f.image.height()))
}

/// Read-only straight RGBA8 address, or null.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn frame_bytes() -> *const u8 {
    STATE.with_borrow(|state| {
        state
            .frame
            .as_ref()
            .map_or(std::ptr::null(), |f| f.image.rgba().as_ptr())
    })
}

/// Byte size of the last successful frame, or zero.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn frame_bytes_len() -> usize {
    STATE.with_borrow(|state| state.frame.as_ref().map_or(0, |f| f.image.rgba().len()))
}

/// Read-only ASCII frame hash address, or null.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn frame_hash() -> *const u8 {
    STATE.with_borrow(|state| {
        state
            .frame
            .as_ref()
            .map_or(std::ptr::null(), |f| f.hash.as_ptr())
    })
}

/// Byte size of the frame hash, or zero.
#[must_use]
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn frame_hash_len() -> usize {
    STATE.with_borrow(|state| state.frame.as_ref().map_or(0, |f| f.hash.len()))
}

#[cfg(test)]
mod tests;
