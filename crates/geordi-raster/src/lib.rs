//! Integer coordinates for the Geordi raster profile.
#![no_std]
#![deny(
    clippy::float_arithmetic,
    clippy::float_cmp,
    clippy::cast_precision_loss
)]

extern crate alloc;

mod coverage;
mod frame;
mod frame_hash;
mod path;
mod shapes;
mod stroke;
pub use frame::{Frame, FrameError};
pub use frame_hash::frame_hash_rgba8;
pub use path::{FillRule, Path};
pub use shapes::ShapeError;
pub use stroke::{Cap, Join, StrokeError, stroke_dashed_polyline, stroke_polyline};

use bunny_num::FixedQ32_32;
use core::num::TryFromIntError;

/// Signed Q24.8 device coordinate. One raw unit is 1/256 of a device pixel.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct RasterCoord(i32);

impl RasterCoord {
    /// Creates a device coordinate from its exact Q24.8 representation.
    #[must_use]
    pub const fn from_raw(raw: i32) -> Self {
        Self(raw)
    }

    /// Returns the signed count of 1/256-pixel steps.
    #[must_use]
    pub const fn raw(self) -> i32 {
        self.0
    }

    /// Converts a signed Q32.32 raw integer to the nearest raster step, breaking ties toward positive infinity.
    ///
    /// # Errors
    ///
    /// Returns an error if the rounded coordinate is outside the signed Q24.8 range.
    pub fn from_q32_32_raw(raw: i64) -> Result<Self, TryFromIntError> {
        let rounded = (i128::from(raw) + (1 << 23)) >> 24;
        i32::try_from(rounded).map(Self)
    }
}

impl TryFrom<FixedQ32_32> for RasterCoord {
    type Error = TryFromIntError;

    fn try_from(value: FixedQ32_32) -> Result<Self, Self::Error> {
        Self::from_q32_32_raw(value.raw())
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
#[path = "shape_tests.rs"]
mod shape_tests;
