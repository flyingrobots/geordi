//! A bounded, single-instance interface to the shared native Geordi IR renderer.
//! See the crate README for the linear-memory ownership contract and status table.
use geordi_ir::{parse_geordi_ir, validate_geordi_ir};
use geordi_renderer::{RenderedImage, assert_native_runtime_profile, render_geordi_to_image};
use std::cell::RefCell;

const INPUT_LIMIT: usize = 4 * 1024 * 1024;
const PIXEL_LIMIT: f64 = 4_194_304.0;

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
    validate_geordi_ir(&ir).map_err(|_| Status::InvalidIr)?;
    assert_native_runtime_profile(&ir).map_err(|_| Status::UnsupportedProfile)?;
    if ir.scene.width * ir.scene.height > PIXEL_LIMIT {
        return Err(Status::FrameLimit);
    }
    let image = render_geordi_to_image(&ir).map_err(|error| {
        if error.unsupported_node().is_some() {
            Status::UnsupportedNode
        } else {
            Status::RenderError
        }
    })?;
    let hash = image.frame_hash().map_err(|_| Status::RenderError)?;
    Ok(Frame { image, hash })
}

// SAFETY: Every symbol emitted below has a unique name in the final standalone
// module. Only the symbol publication attribute is unsafe; no Rust pointer is dereferenced.
macro_rules! export {
    ($(#[$attr:meta])* fn $name:ident($($arg:ident : $ty:ty),*) -> $ret:ty $body:block) => {
        $(#[$attr])*
        #[cfg_attr(target_arch = "wasm32", expect(unsafe_code, reason = "publish a unique standalone WebAssembly ABI symbol"))]
        #[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
        pub extern "C" fn $name($($arg: $ty),*) -> $ret $body
    };
}

export! {
    /// Replace the writable input buffer with `len` zero bytes and invalidate the prior frame.
    fn alloc_input(len: usize) -> Status {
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
}

export! {
    /// Writable linear-memory address for the allocated input, or null for an empty buffer.
    fn input_ptr() -> *mut u8 {
        STATE.with_borrow_mut(|state| if state.input.is_empty() {std::ptr::null_mut()} else {state.input.as_mut_ptr()})
    }
}

export! {
    /// Render the initialized prefix of the current input and replace the prior result.
    fn render_ir(len: usize) -> Status {
        STATE.with_borrow_mut(|state| {
            state.frame = None;
            let Some(bytes) = state.input.get(..len) else {return Status::InputBounds;};
            match render(bytes) {
                Ok(frame) => {state.frame = Some(frame); Status::Ok}
                Err(status) => status,
            }
        })
    }
}

export! {
    /// Width of the last successful frame, or zero.
    fn frame_width() -> usize {
        STATE.with_borrow(|state| state.frame.as_ref().map_or(0, |f| f.image.width()))
    }
}
export! {
    /// Height of the last successful frame, or zero.
    fn frame_height() -> usize {
        STATE.with_borrow(|state| state.frame.as_ref().map_or(0, |f| f.image.height()))
    }
}
export! {
    /// Read-only straight RGBA8 address, or null.
    fn frame_bytes() -> *const u8 {
        STATE.with_borrow(|state| state.frame.as_ref().map_or(std::ptr::null(), |f| f.image.rgba().as_ptr()))
    }
}
export! {
    /// Byte size of the last successful frame, or zero.
    fn frame_bytes_len() -> usize {
        STATE.with_borrow(|state| state.frame.as_ref().map_or(0, |f| f.image.rgba().len()))
    }
}
export! {
    /// Read-only ASCII frame hash address, or null.
    fn frame_hash() -> *const u8 {
        STATE.with_borrow(|state| state.frame.as_ref().map_or(std::ptr::null(), |f| f.hash.as_ptr()))
    }
}
export! {
    /// Byte size of the frame hash, or zero.
    fn frame_hash_len() -> usize {
        STATE.with_borrow(|state| state.frame.as_ref().map_or(0, |f| f.hash.len()))
    }
}
