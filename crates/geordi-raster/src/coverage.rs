//! Exact signed-area scan conversion of closed line contours.
use crate::{FillRule, Frame, FrameError, Path, RasterCoord};
use alloc::{vec, vec::Vec};
use core::cmp::{max, min};
use num_rational::BigRational as Fraction;
use num_traits::{ToPrimitive, Zero};

type Point = (RasterCoord, RasterCoord);

fn integer(n: i64) -> Fraction {
    Fraction::from_integer(n.into())
}

struct Edge {
    bottom: i64,
    top: i64,
    slope: Fraction,
    intercept: Fraction,
    winding: i32,
}

impl Edge {
    fn new((x0, y0): Point, (x1, y1): Point) -> Option<Self> {
        let (y0, y1) = (i64::from(y0.raw()), i64::from(y1.raw()));
        let dy = y1 - y0;
        if dy == 0 {
            return None;
        }
        let dx = i64::from(x1.raw()) - i64::from(x0.raw());
        let slope = Fraction::new(dx.into(), dy.into());
        let intercept = integer(i64::from(x0.raw())) - &slope * integer(y0);
        Some(Self {
            top: y0.min(y1),
            bottom: y0.max(y1),
            slope,
            intercept,
            winding: if dy > 0 { 1 } else { -1 },
        })
    }

    fn x(&self, y: &Fraction) -> Fraction {
        &self.slope * y + &self.intercept
    }
}

// Integral of max(x(y) - side, 0) divided by the band's height.
// When the edge crosses the side, its positive portion forms a triangle.
fn mean_positive(lo: &Fraction, hi: &Fraction, side: &Fraction) -> Fraction {
    if lo >= side {
        (lo + hi) / integer(2) - side
    } else if hi <= side {
        Fraction::zero()
    } else {
        let positive = hi - side;
        &positive * &positive / ((hi - lo) * integer(2))
    }
}

#[derive(Clone, Default)]
struct Cell {
    // Difference of full-column signed heights, summed in the row sweep.
    cover: Fraction,
    // Integrated area of boundaries that actually cross this pixel.
    area: Fraction,
}

fn column_offset(index: &Fraction, first: i64, length: usize) -> usize {
    (index.to_integer() - first)
        .to_usize()
        .unwrap_or(0)
        .min(length)
}

fn add_boundary(cells: &mut [Cell], first: i64, x0: &Fraction, x1: &Fraction, dy: &Fraction) {
    let (lo, hi) = (min(x0, x1), max(x0, x1));
    let start = column_offset(&(lo / integer(256)).floor(), first, cells.len());
    let end = column_offset(&(hi / integer(256)).ceil(), first, cells.len());
    // Every column wholly left of this boundary receives the full band's
    // height. Two difference updates cover that run, even for off-frame edges.
    if start > 0 {
        cells[0].cover += dy;
        if let Some(after) = cells.get_mut(start) {
            after.cover -= dy;
        }
    }
    if start == end {
        return;
    }
    let first_cell = first + i64::try_from(start).unwrap_or_default();
    let mut left = mean_positive(lo, hi, &integer(first_cell * 256));
    for (column, cell) in (first_cell + 1..).zip(&mut cells[start..end]) {
        let right = mean_positive(lo, hi, &integer(column * 256));
        cell.area += (&left - &right) * dy;
        left = right;
    }
}

fn band_cuts(active: &[&Edge], top: i64, first: i64, end: i64) -> Vec<Fraction> {
    let bottom = top + 256;
    let left = integer(first * 256);
    let right = integer(end * 256);
    let mut cuts = vec![integer(top), integer(bottom)];
    let mut visible = Vec::<&Edge>::new();
    for &edge in active {
        for y in [edge.top, edge.bottom] {
            if top < y && y < bottom {
                cuts.push(integer(y));
            }
        }
        let start = integer(top.max(edge.top));
        let stop = integer(bottom.min(edge.bottom));
        let a = edge.x(&start);
        let b = edge.x(&stop);
        if max(&a, &b) <= &left || min(&a, &b) >= &right {
            continue;
        }
        // An off-frame boundary has constant clamped x. Cut where it enters
        // or leaves the frame so off-frame edge order cannot select a wrong
        // boundary for an in-frame portion of the same band.
        if !edge.slope.is_zero() {
            for side in [&left, &right] {
                let y = (side - &edge.intercept) / &edge.slope;
                if start < y && y < stop {
                    cuts.push(y);
                }
            }
        }
        for other in &visible {
            if edge.slope == other.slope {
                continue;
            }
            let y = (&other.intercept - &edge.intercept) / (&edge.slope - &other.slope);
            if start < y && y < stop && integer(other.top) < y && y < integer(other.bottom) {
                let x = edge.x(&y);
                if left < x && x < right {
                    cuts.push(y);
                }
            }
        }
        visible.push(edge);
    }
    cuts.sort_unstable();
    cuts.dedup();
    cuts
}

fn accumulate_band(
    active: &[&Edge],
    top: &Fraction,
    bottom: &Fraction,
    first: i64,
    cells: &mut [Cell],
    rule: FillRule,
) {
    let middle = (top + bottom) / integer(2);
    let mut crossings: Vec<_> = active
        .iter()
        .filter(|edge| integer(edge.top) < middle && middle < integer(edge.bottom))
        .map(|edge| (edge.x(&middle), *edge))
        .collect();
    crossings.sort_unstable_by(|(a, _), (b, _)| a.cmp(b));
    let height = bottom - top;
    let mut winding = 0_i64;
    for (_, edge) in crossings {
        let was_inside = rule.contains(winding);
        winding += i64::from(edge.winding);
        if was_inside != rule.contains(winding) {
            let dy = if was_inside { height.clone() } else { -&height };
            add_boundary(cells, first, &edge.x(top), &edge.x(bottom), &dy);
        }
    }
}

fn bounds(coords: impl Iterator<Item = i32>, limit: usize) -> (i64, i64) {
    let (lo, hi) = coords.fold((i32::MAX, i32::MIN), |(lo, hi), c| (lo.min(c), hi.max(c)));
    let limit = i64::try_from(limit).unwrap_or(i64::MAX);
    (
        (i64::from(lo) / 256).clamp(0, limit),
        ((i64::from(hi) + 255) / 256).clamp(0, limit),
    )
}

impl Frame {
    /// Fills a closed contour of line segments with exact nonzero-winding coverage.
    ///
    /// The final vertex connects to the first. Coordinates outside the frame are clipped.
    ///
    /// # Errors
    /// Returns an error if the clipped span cannot be addressed.
    pub fn fill_polygon(&mut self, vertices: &[Point], paint: [u8; 4]) -> Result<(), FrameError> {
        coverage_spans(
            core::iter::once(vertices),
            self.width(),
            self.height(),
            FillRule::NonZero,
            |row, x, span| self.blend_span(row, x, span, paint),
        )
    }

    /// Fills the combined interior of all path contours using the selected rule.
    ///
    /// # Errors
    /// Returns an error if the clipped span cannot be addressed.
    pub fn fill_path(
        &mut self,
        path: &Path,
        rule: FillRule,
        paint: [u8; 4],
    ) -> Result<(), FrameError> {
        // A single full-frame rectangular contour has full coverage under either rule.
        if paint[3] == 255 && self.is_full_frame_rectangle(path) {
            self.fill_opaque([paint[0], paint[1], paint[2]]);
            return Ok(());
        }
        path.coverage_spans(self.width(), self.height(), rule, |row, x, span| {
            self.blend_span(row, x, span, paint)
        })
    }

    fn is_full_frame_rectangle(&self, path: &Path) -> bool {
        let mut contours = path.contours();
        let Some([a, b, c, d]) = contours.next() else {
            return false;
        };
        let pixel_edge = |coord: i32, extent: usize| {
            coord % 256 == 0 && usize::try_from(coord / 256) == Ok(extent)
        };
        contours.next().is_none()
            && a.0.raw() == 0
            && a.1.raw() == 0
            && pixel_edge(b.0.raw(), self.width())
            && b.1 == a.1
            && c.0 == b.0
            && pixel_edge(c.1.raw(), self.height())
            && d.0 == a.0
            && d.1 == c.1
    }
}

impl Path {
    /// Visits each clipped coverage span, in row order.
    ///
    /// # Errors
    /// Returns a raster error or the first error reported by the span consumer.
    pub fn coverage_spans(
        &self,
        width: usize,
        height: usize,
        rule: FillRule,
        visit: impl FnMut(usize, usize, &[u8]) -> Result<(), FrameError>,
    ) -> Result<(), FrameError> {
        coverage_spans(self.contours(), width, height, rule, visit)
    }
}

fn coverage_spans<'a>(
    contours: impl Iterator<Item = &'a [Point]> + Clone,
    width: usize,
    height: usize,
    rule: FillRule,
    mut visit: impl FnMut(usize, usize, &[u8]) -> Result<(), FrameError>,
) -> Result<(), FrameError> {
    let contours = contours.filter(|vertices| vertices.len() >= 3);
    let points = contours.clone().flatten();
    let (first, end) = bounds(points.clone().map(|p| p.0.raw()), width);
    let (top, bottom) = bounds(points.map(|p| p.1.raw()), height);
    if first >= end || top >= bottom {
        return Ok(());
    }
    let edges: Vec<_> = contours
        .flat_map(|vertices| {
            vertices
                .iter()
                .copied()
                .zip(vertices.iter().copied().cycle().skip(1))
                .filter_map(|(a, b)| Edge::new(a, b))
        })
        .collect();
    let width = usize::try_from(end - first).map_err(|_| FrameError::BufferTooLarge)?;
    let mut cells = vec![Cell::default(); width];
    let mut bytes = vec![0; width];
    for row in top..bottom {
        cells.fill(Cell::default());
        let y = row * 256;
        let active: Vec<_> = edges
            .iter()
            .filter(|edge| edge.top < y + 256 && y < edge.bottom)
            .collect();
        let cuts = band_cuts(&active, y, first, end);
        for band in cuts.windows(2) {
            accumulate_band(&active, &band[0], &band[1], first, &mut cells, rule);
        }
        let mut cover = Fraction::zero();
        for (byte, cell) in bytes.iter_mut().zip(&cells) {
            cover += &cell.cover;
            let area = &cover * integer(256) + &cell.area;
            let value = (area * integer(255) + integer(32768)) / integer(65536);
            *byte = value
                .to_integer()
                .to_u8()
                .ok_or(FrameError::SpanOutOfBounds)?;
        }
        visit(
            usize::try_from(row).map_err(|_| FrameError::SpanOutOfBounds)?,
            usize::try_from(first).map_err(|_| FrameError::SpanOutOfBounds)?,
            &bytes,
        )?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "polygon_tests.rs"]
mod tests;
