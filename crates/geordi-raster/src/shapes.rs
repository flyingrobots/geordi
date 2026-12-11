//! Rectangle and four-cubic circle builders on the Q24.8 grid.
use crate::{Path, RasterCoord};

/// Reasons a shape cannot be constructed on the device-coordinate grid.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ShapeError {
    /// A width, height, or radius is below zero.
    NegativeSize,
    /// An extremum lies outside the signed Q24.8 domain.
    CoordinateOverflow,
}

impl Path {
    /// Builds a closed, axis-aligned rectangle. A zero width or height yields an empty path.
    ///
    /// # Errors
    /// Returns [`ShapeError::NegativeSize`] for a negative dimension or
    /// [`ShapeError::CoordinateOverflow`] for an unrepresentable nonempty rectangle.
    pub fn rect(
        x: RasterCoord,
        y: RasterCoord,
        width: RasterCoord,
        height: RasterCoord,
    ) -> Result<Self, ShapeError> {
        if width.raw() < 0 || height.raw() < 0 {
            return Err(ShapeError::NegativeSize);
        }
        let mut path = Self::new();
        if width.raw() == 0 || height.raw() == 0 {
            return Ok(path);
        }
        let right = offset(x, width.raw())?;
        let bottom = offset(y, height.raw())?;
        path.move_to(x, y);
        path.line_to(right, y);
        path.line_to(right, bottom);
        path.line_to(x, bottom);
        path.close();
        Ok(path)
    }

    /// Builds a circle from four cubic Bézier quarters at the default curve tolerance.
    /// A zero radius yields an empty path.
    ///
    /// # Errors
    /// Returns [`ShapeError::NegativeSize`] for a negative radius or
    /// [`ShapeError::CoordinateOverflow`] if a cardinal point is unrepresentable.
    pub fn circle(
        cx: RasterCoord,
        cy: RasterCoord,
        radius: RasterCoord,
    ) -> Result<Self, ShapeError> {
        let r = radius.raw();
        if r < 0 {
            return Err(ShapeError::NegativeSize);
        }
        let mut path = Self::new();
        if r == 0 {
            return Ok(path);
        }
        let k = i32::try_from((i64::from(r) * 36_195 + 32_768) / 65_536)
            .map_err(|_| ShapeError::CoordinateOverflow)?;
        let (left, right) = (offset(cx, -r)?, offset(cx, r)?);
        let (top, bottom) = (offset(cy, -r)?, offset(cy, r)?);
        let (kx0, kx1) = (offset(cx, -k)?, offset(cx, k)?);
        let (ky0, ky1) = (offset(cy, -k)?, offset(cy, k)?);
        path.move_to(right, cy);
        path.cubic_to((right, ky1), (kx1, bottom), (cx, bottom));
        path.cubic_to((kx0, bottom), (left, ky1), (left, cy));
        path.cubic_to((left, ky0), (kx0, top), (cx, top));
        path.cubic_to((kx1, top), (right, ky0), (right, cy));
        path.close();
        Ok(path)
    }
}

fn offset(origin: RasterCoord, delta: i32) -> Result<RasterCoord, ShapeError> {
    origin
        .raw()
        .checked_add(delta)
        .map(RasterCoord)
        .ok_or(ShapeError::CoordinateOverflow)
}
