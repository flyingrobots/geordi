//! Convert a device-space polyline into consistently wound fill contours.
use crate::{Path, RasterCoord};

type Point = (RasterCoord, RasterCoord);

/// Shape of the two ends of an open stroke.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Cap {
    /// Stop at each endpoint.
    Butt,
    /// Extend half a stroke width past each endpoint.
    Square,
}

/// Shape of the outside corner between consecutive segments.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Join {
    /// Connect the two outside offset endpoints with a straight edge.
    Bevel,
}

/// Reasons the stroke cannot be represented on the raster grid.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum StrokeError {
    /// A stroke width must be nonnegative.
    NegativeWidth,
    /// A dash list is empty, has a negative length, or has zero period.
    InvalidDashPattern,
    /// An offset point is outside the signed Q24.8 coordinate range.
    CoordinateOverflow,
}

#[derive(Clone, Copy)]
struct Segment {
    start: Point,
    end: Point,
    dx: i64,
    dy: i64,
    squared_length: u128,
}

impl Segment {
    fn new(start: Point, end: Point) -> Self {
        let dx = i64::from(end.0.raw()) - i64::from(start.0.raw());
        let dy = i64::from(end.1.raw()) - i64::from(start.1.raw());
        let squared_length =
            u128::from(dx.unsigned_abs()).pow(2) + u128::from(dy.unsigned_abs()).pow(2);
        Self {
            start,
            end,
            dx,
            dy,
            squared_length,
        }
    }

    const fn cross(self, next: Self) -> i128 {
        (self.dx as i128) * (next.dy as i128) - (self.dy as i128) * (next.dx as i128)
    }

    fn corner(self, p: Point, width: i32, tangent: i64, normal: i64) -> Result<Point, StrokeError> {
        let component = |origin: RasterCoord, direction: i64| {
            let numerator = i128::from(width) * i128::from(direction);
            let delta = round_offset(numerator, self.squared_length)?;
            i32::try_from(i128::from(origin.raw()) + delta)
                .map(RasterCoord)
                .map_err(|_| StrokeError::CoordinateOverflow)
        };
        Ok((
            component(p.0, tangent * self.dx - normal * self.dy)?,
            component(p.1, tangent * self.dy + normal * self.dx)?,
        ))
    }
}

// Round n / (2 * sqrt(s)) to nearest, ties toward positive infinity.
// |n| < 2^64, even for a square cap spanning the entire coordinate range.
fn round_offset(n: i128, s: u128) -> Result<i128, StrokeError> {
    let squared = n.unsigned_abs().pow(2);
    let doubled = (squared / s).isqrt();
    // doubled <= width * sqrt(2), so conversion and the signed result fit in i64.
    let magnitude = i128::try_from(doubled / 2).map_err(|_| StrokeError::CoordinateOverflow)?;
    let odd = !doubled.is_multiple_of(2);
    if n < 0 {
        Ok(-(magnitude + i128::from(odd && doubled.pow(2) * s != squared)))
    } else {
        Ok(magnitude + i128::from(odd))
    }
}

/// Constructs the stroke outline. Fill it once with [`crate::FillRule::NonZero`].
/// Repeated points have no effect. A zero width or fewer than two distinct points
/// produces an empty path.
///
/// # Errors
/// Returns [`StrokeError::NegativeWidth`] for a negative width, or
/// [`StrokeError::CoordinateOverflow`] if a rounded corner exceeds Q24.8.
pub fn stroke_polyline(
    points: &[Point],
    width: RasterCoord,
    cap: Cap,
    join: Join,
) -> Result<Path, StrokeError> {
    let mut path = Path::new();
    stroke_into(&mut path, points, width.raw(), cap, join)?;
    Ok(path)
}

fn segments(points: &[Point]) -> impl Iterator<Item = Segment> + '_ {
    let mut edges = points
        .windows(2)
        .filter(|p| p[0] != p[1])
        .map(|p| Segment::new(p[0], p[1]))
        .peekable();
    core::iter::from_fn(move || {
        let mut segment = edges.next()?;
        while let Some(next) = edges.next_if(|next| {
            segment.cross(*next) == 0
                && segment.dx.signum() == next.dx.signum()
                && segment.dy.signum() == next.dy.signum()
        }) {
            segment = Segment::new(segment.start, next.end);
        }
        Some(segment)
    })
}

fn stroke_into(
    path: &mut Path,
    points: &[Point],
    width: i32,
    cap: Cap,
    join: Join,
) -> Result<(), StrokeError> {
    if width < 0 {
        return Err(StrokeError::NegativeWidth);
    }
    if width == 0 {
        return Ok(());
    }
    let mut segments = segments(points).peekable();
    let mut previous: Option<Segment> = None;
    while let Some(segment) = segments.next() {
        let start_extension = -i64::from(cap == Cap::Square && previous.is_none());
        let end_extension = i64::from(cap == Cap::Square && segments.peek().is_none());
        let a = segment.corner(segment.start, width, start_extension, 1)?;
        let b = segment.corner(segment.start, width, start_extension, -1)?;
        let c = segment.corner(segment.end, width, end_extension, -1)?;
        let d = segment.corner(segment.end, width, end_extension, 1)?;
        path.move_to(a.0, a.1);
        for (x, y) in [b, c, d] {
            path.line_to(x, y);
        }
        path.close();
        if let Some(prev) = previous {
            match join {
                Join::Bevel => add_bevel(path, prev, segment, width)?,
            }
        }
        previous = Some(segment);
    }
    Ok(())
}

fn add_bevel(
    path: &mut Path,
    previous: Segment,
    next: Segment,
    width: i32,
) -> Result<(), StrokeError> {
    let cross = previous.cross(next);
    if cross == 0 {
        return Ok(());
    }
    let side = if cross > 0 { -1 } else { 1 };
    let joint = next.start;
    let a = previous.corner(joint, width, 0, side)?;
    let b = next.corner(joint, width, 0, side)?;
    // Use the rounded orientation: two nearly coincident offsets can swap order on the grid.
    let ax = i128::from(a.0.raw()) - i128::from(joint.0.raw());
    let ay = i128::from(a.1.raw()) - i128::from(joint.1.raw());
    let bx = i128::from(b.0.raw()) - i128::from(joint.0.raw());
    let by = i128::from(b.1.raw()) - i128::from(joint.1.raw());
    let (first, second) = if ax * by >= ay * bx { (a, b) } else { (b, a) };
    path.move_to(joint.0, joint.1);
    path.line_to(first.0, first.1);
    path.line_to(second.0, second.1);
    path.close();
    Ok(())
}

#[cfg(test)]
#[path = "stroke_tests.rs"]
mod tests;

#[path = "dash.rs"]
mod dash;
pub use dash::stroke_dashed_polyline;
