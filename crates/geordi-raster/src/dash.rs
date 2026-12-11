//! Split an open polyline into connected dash runs before offsetting it.
use super::{Cap, Join, Point, Segment, StrokeError, segments, stroke_into};
use crate::{Path, RasterCoord};
use alloc::vec::Vec;

const FRACTION_BITS: u32 = 30;

struct Pattern<'a> {
    entries: &'a [RasterCoord],
    index: usize,
    on: bool,
    remaining: u128,
    has_dash: bool,
    has_gap: bool,
}

impl<'a> Pattern<'a> {
    fn new(entries: &'a [RasterCoord], phase: RasterCoord) -> Result<Self, StrokeError> {
        let mut sum = 0_i128;
        let mut has_dash = false;
        let mut has_gap = false;
        for (i, entry) in entries.iter().enumerate() {
            let raw = entry.raw();
            if raw < 0 {
                return Err(StrokeError::InvalidDashPattern);
            }
            sum += i128::from(raw);
            if raw > 0 {
                has_dash |= i.is_multiple_of(2);
                has_gap |= !i.is_multiple_of(2);
            }
        }
        if sum == 0 {
            return Err(StrokeError::InvalidDashPattern);
        }
        if !entries.len().is_multiple_of(2) {
            sum *= 2;
            has_dash = true;
            has_gap = true;
        }
        let mut offset = i128::from(phase.raw()).rem_euclid(sum).unsigned_abs() << FRACTION_BITS;
        let mut cursor = Self {
            entries,
            index: 0,
            on: true,
            remaining: u128::from(entries[0].raw().unsigned_abs()) << FRACTION_BITS,
            has_dash,
            has_gap,
        };
        while offset >= cursor.remaining {
            offset -= cursor.remaining;
            cursor.advance();
        }
        cursor.remaining -= offset;
        Ok(cursor)
    }

    fn advance(&mut self) {
        loop {
            self.index = (self.index + 1) % self.entries.len();
            self.on = !self.on;
            self.remaining =
                u128::from(self.entries[self.index].raw().unsigned_abs()) << FRACTION_BITS;
            if self.remaining > 0 {
                return;
            }
        }
    }
}

impl Segment {
    const fn dash_length(self) -> u128 {
        // squared_length < 2^65; 60 extra bits still fit u128.
        let squared = self.squared_length << (2 * FRACTION_BITS);
        let floor = squared.isqrt();
        if squared - floor * floor > floor {
            floor + 1
        } else {
            floor
        }
    }

    fn at_distance(self, distance: u128, length: u128) -> Result<Point, StrokeError> {
        let length = i128::try_from(length).map_err(|_| StrokeError::CoordinateOverflow)?;
        let distance = i128::try_from(distance).map_err(|_| StrokeError::CoordinateOverflow)?;
        let component = |origin: RasterCoord, delta: i64| {
            let numerator = i128::from(origin.raw()) * length + i128::from(delta) * distance;
            i32::try_from((numerator + length / 2).div_euclid(length))
                .map(RasterCoord)
                .map_err(|_| StrokeError::CoordinateOverflow)
        };
        Ok((
            component(self.start.0, self.dx)?,
            component(self.start.1, self.dy)?,
        ))
    }
}

fn dash_runs(
    points: &[Point],
    mut pattern: Pattern<'_>,
    mut emit: impl FnMut(&[Point]) -> Result<(), StrokeError>,
) -> Result<(), StrokeError> {
    if !pattern.has_dash {
        return Ok(());
    }
    if !pattern.has_gap {
        return emit(points);
    }
    let mut piece = Vec::new();
    for segment in segments(points) {
        let length = segment.dash_length();
        let mut offset = 0;
        while offset < length {
            let step = pattern.remaining.min(length - offset);
            let was_on = pattern.on;
            if was_on && piece.is_empty() {
                piece.push(segment.at_distance(offset, length)?);
            }
            offset += step;
            pattern.remaining -= step;
            if pattern.remaining == 0 {
                pattern.advance();
            }
            // Skip purely administrative boundaries between two painted entries:
            // quantizing there would introduce a kink inside a continuous dash.
            if was_on && (offset == length || !pattern.on) {
                piece.push(segment.at_distance(offset, length)?);
                if !pattern.on {
                    emit(&piece)?;
                    piece.clear();
                }
            }
        }
    }
    if !piece.is_empty() {
        emit(&piece)?;
    }
    Ok(())
}

/// Outlines the positive runs of a repeating dash and gap list, preserving phase across corners.
///
/// Fill the combined outline once using [`crate::FillRule::NonZero`].
/// A positive phase skips that much of the pattern at the first point.
///
/// # Errors
/// Returns [`StrokeError::InvalidDashPattern`] for an empty list, negative lengths or a zero period.
/// Width and corner errors are the same as for [`super::stroke_polyline`].
pub fn stroke_dashed_polyline(
    points: &[Point],
    width: RasterCoord,
    cap: Cap,
    join: Join,
    pattern: &[RasterCoord],
    phase: RasterCoord,
) -> Result<Path, StrokeError> {
    let cursor = Pattern::new(pattern, phase)?;
    if width.raw() < 0 {
        return Err(StrokeError::NegativeWidth);
    }
    let mut path = Path::new();
    if width.raw() > 0 {
        dash_runs(points, cursor, |piece| {
            stroke_into(&mut path, piece, width.raw(), cap, join)
        })?;
    }
    Ok(path)
}

#[cfg(test)]
#[path = "dash_tests.rs"]
mod tests;
