//! Deterministic Bernstein evaluation at uniformly spaced rational parameters.
use super::{Path, Point};
use crate::RasterCoord;

#[derive(Clone, Copy)]
enum Curve {
    Quadratic([Point; 3]),
    Cubic([Point; 4]),
}

impl Curve {
    const fn points(&self) -> &[Point] {
        match self {
            Self::Quadratic(points) => points,
            Self::Cubic(points) => points,
        }
    }

    fn segments(&self, tolerance: u32) -> u64 {
        let points = self.points();
        if points.iter().all(|point| point == &points[0]) {
            return 0;
        }
        let deviation = points
            .windows(3)
            .map(|triple| {
                let second = |a: RasterCoord, b: RasterCoord, c: RasterCoord| {
                    (i64::from(a.raw()) - 2 * i64::from(b.raw()) + i64::from(c.raw()))
                        .unsigned_abs()
                };
                second(triple[0].0, triple[1].0, triple[2].0)
                    + second(triple[0].1, triple[1].1, triple[2].1)
            })
            .max()
            .unwrap_or(0);
        let factor = match self {
            Self::Quadratic(_) => 2,
            Self::Cubic(_) => 6,
        };
        let numerator = factor * deviation;
        let denominator = 2 * (4 * u64::from(tolerance) - 3);
        // For a positive integer ratio, ceil(sqrt(A/B)) = 1 + floor(sqrt((A-1)/B)).
        1 + (numerator.saturating_sub(1) / denominator).isqrt()
    }

    fn point(self, index: u64, count: u64) -> Point {
        let i = i128::from(index);
        let r = i128::from(count - index);
        let (weights, denom) = match self {
            Self::Quadratic(_) => ([r * r, 2 * r * i, i * i, 0], i128::from(count).pow(2)),
            Self::Cubic(_) => (
                [r * r * r, 3 * r * r * i, 3 * r * i * i, i * i * i],
                i128::from(count).pow(3),
            ),
        };
        let mut x = 0;
        let mut y = 0;
        for (&(px, py), weight) in self.points().iter().zip(weights) {
            x += i128::from(px.raw()) * weight;
            y += i128::from(py.raw()) * weight;
        }
        (rounded(x, denom), rounded(y, denom))
    }
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "Bernstein weights are nonnegative and sum to denominator, so the rounded coordinate lies between the i32 input bounds"
)]
const fn rounded(numerator: i128, denominator: i128) -> RasterCoord {
    RasterCoord((numerator + denominator / 2).div_euclid(denominator) as i32)
}

impl Path {
    fn curve_start(&mut self, control: Point) -> Point {
        if let Some(contour) = self.contours.last() {
            if self.closed {
                return contour[0];
            }
            if let Some(&last) = contour.last() {
                return last;
            }
        }
        self.move_to(control.0, control.1);
        control
    }

    fn flatten(&mut self, curve: Curve) {
        let count = curve.segments(self.curve_tolerance);
        for i in 1..=count {
            let (x, y) = curve.point(i, count);
            self.line_to(x, y);
        }
    }

    /// Appends a quadratic Bézier from the current point to the endpoint using the supplied control.
    /// With no current point, the curve starts at its control.
    pub fn quad_to(&mut self, control: Point, end: Point) {
        let start = self.curve_start(control);
        self.flatten(Curve::Quadratic([start, control, end]));
    }

    /// Appends a cubic Bézier from the current point using the two controls and endpoint.
    /// With no current point, the curve starts at its first control.
    pub fn cubic_to(&mut self, first: Point, second: Point, end: Point) {
        let start = self.curve_start(first);
        self.flatten(Curve::Cubic([start, first, second, end]));
    }
}

#[cfg(test)]
#[path = "curve_tests.rs"]
mod tests;
