//! Line paths and their winding rules.
use crate::RasterCoord;
use alloc::{vec, vec::Vec};
use core::num::NonZeroU32;

#[path = "curves.rs"]
mod curves;

type Point = (RasterCoord, RasterCoord);

/// Selects the region whose exact area contributes to pixel coverage.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FillRule {
    /// Include a region when its signed winding number is nonzero.
    NonZero,
    /// Include a region when its signed winding number is odd.
    EvenOdd,
}

impl FillRule {
    pub(crate) const fn contains(self, winding: i64) -> bool {
        match self {
            Self::NonZero => winding != 0,
            Self::EvenOdd => winding % 2 != 0,
        }
    }
}

/// A sequence of device-space line contours. Filling implicitly closes open contours.
#[derive(Clone, Debug)]
pub struct Path {
    contours: Vec<Vec<Point>>,
    closed: bool,
    curve_tolerance: u32,
}

impl Default for Path {
    fn default() -> Self {
        Self::new()
    }
}

impl Path {
    /// Creates an empty path.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            contours: Vec::new(),
            closed: false,
            curve_tolerance: 64,
        }
    }

    /// Creates an empty path with a curve tolerance in 1/256-pixel units.
    #[must_use]
    pub const fn with_curve_tolerance(tolerance: NonZeroU32) -> Self {
        let mut path = Self::new();
        path.curve_tolerance = tolerance.get();
        path
    }

    /// Starts a new contour at the given point.
    pub fn move_to(&mut self, x: RasterCoord, y: RasterCoord) {
        self.contours.push(vec![(x, y)]);
        self.closed = false;
    }

    /// Adds a straight segment. With no current point, this starts a contour.
    /// After close, the next segment starts at the previous contour's origin.
    pub fn line_to(&mut self, x: RasterCoord, y: RasterCoord) {
        let Some(contour) = self.contours.last_mut() else {
            self.move_to(x, y);
            return;
        };
        if self.closed {
            let origin = contour[0];
            self.contours.push(vec![origin, (x, y)]);
            self.closed = false;
        } else {
            contour.push((x, y));
        }
    }

    /// Closes the current contour. Repeated closes have the same effect as one.
    pub const fn close(&mut self) {
        self.closed = true;
    }

    pub(crate) fn contours(&self) -> impl Clone + Iterator<Item = &[Point]> {
        self.contours.iter().map(Vec::as_slice)
    }
}

#[cfg(test)]
#[path = "path_tests.rs"]
mod tests;
