//! Split an open polyline into connected dash runs before offsetting it.
use super::{Cap, Join, Point, Segment, StrokeError, segments, stroke_into};
use crate::{Path, RasterCoord};
use alloc::vec::Vec;

const FRACTION_BITS: u32 = 30;

struct Entry {
    on: bool,
    length: u128,
}

struct Pattern {
    entries: Vec<Entry>,
    index: usize,
    remaining: u128,
}

impl Pattern {
    fn new(lengths: &[RasterCoord], phase: RasterCoord) -> Result<Self, StrokeError> {
        let mut entries: Vec<Entry> = Vec::new();
        let repeats = if lengths.len().is_multiple_of(2) {
            1
        } else {
            2
        };
        let mut on = true;
        let mut period = 0_i128;
        for _ in 0..repeats {
            for &length in lengths {
                let raw =
                    u32::try_from(length.raw()).map_err(|_| StrokeError::InvalidDashPattern)?;
                if raw > 0 {
                    period += i128::from(raw);
                    let distance = u128::from(raw) << FRACTION_BITS;
                    if let Some(last) = entries.last_mut().filter(|last| last.on == on) {
                        last.length += distance;
                    } else {
                        entries.push(Entry {
                            on,
                            length: distance,
                        });
                    }
                }
                on = !on;
            }
        }
        if period == 0 {
            return Err(StrokeError::InvalidDashPattern);
        }
        let mut offset = i128::from(phase.raw()).rem_euclid(period).unsigned_abs() << FRACTION_BITS;
        let mut index = 0;
        while offset >= entries[index].length {
            offset -= entries[index].length;
            index += 1;
        }
        let remaining = entries[index].length - offset;
        Ok(Self {
            entries,
            index,
            remaining,
        })
    }

    fn on(&self) -> bool {
        self.entries[self.index].on
    }

    fn consume(&mut self, available: u128) -> u128 {
        let step = self.remaining.min(available);
        self.remaining -= step;
        if self.remaining == 0 {
            self.index = (self.index + 1) % self.entries.len();
            self.remaining = self.entries[self.index].length;
        }
        step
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
    mut pattern: Pattern,
    mut emit: impl FnMut(&[Point]) -> Result<(), StrokeError>,
) -> Result<(), StrokeError> {
    if !pattern.entries.iter().any(|entry| entry.on) {
        return Ok(());
    }
    if pattern.entries.iter().all(|entry| entry.on) {
        return emit(points);
    }
    let mut piece = Vec::new();
    for segment in segments(points) {
        let length = segment.dash_length();
        let mut offset = 0;
        while offset < length {
            let was_on = pattern.on();
            let step = pattern.consume(length - offset);
            if was_on && piece.is_empty() {
                piece.push(segment.at_distance(offset, length)?);
            }
            offset += step;
            // Skip purely administrative boundaries between two painted entries:
            // quantizing there would introduce a kink inside a continuous dash.
            if was_on && (offset == length || !pattern.on()) {
                piece.push(segment.at_distance(offset, length)?);
                if !pattern.on() {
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
