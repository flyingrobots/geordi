//! Independent de Casteljau witnesses and exact whole-segment bounds.
use super::{Curve, Path, Point};
use crate::RasterCoord;
use alloc::vec::Vec;
use core::num::{NonZeroU32, TryFromIntError};

type Raw = (i32, i32);

const fn point((x, y): Raw) -> Point {
    (RasterCoord(x), RasterCoord(y))
}

fn flatten(points: &[Raw], tolerance: NonZeroU32) -> Vec<Raw> {
    let mut path = Path::with_curve_tolerance(tolerance);
    path.move_to(RasterCoord(points[0].0), RasterCoord(points[0].1));
    match points {
        [_, control, end] => path.quad_to(point(*control), point(*end)),
        [_, first, second, end] => path.cubic_to(point(*first), point(*second), point(*end)),
        _ => unreachable!("test control lists have degree 2 or 3"),
    }
    path.contours()
        .flatten()
        .map(|&(x, y)| (x.raw(), y.raw()))
        .collect()
}

#[test]
fn six_golden_segment_lists() -> Result<(), &'static str> {
    let cases: &[(&[Raw], &[Raw])] = &[
        (&[(0, 0), (128, 128), (256, 256)], &[(0, 0), (256, 256)]),
        (
            &[(0, 0), (256, 512), (512, 0)],
            &[(0, 0), (171, 228), (341, 228), (512, 0)],
        ),
        (
            &[(-3, -1), (-257, 513), (257, -2)],
            &[(-3, -1), (-87, 227), (0, 227), (257, -2)],
        ),
        (&[(0, 0), (128, 0), (256, 0), (384, 0)], &[(0, 0), (384, 0)]),
        (
            &[(0, 0), (0, 512), (512, 512), (512, 0)],
            &[(0, 0), (80, 288), (256, 384), (432, 288), (512, 0)],
        ),
        (
            &[(0, 0), (512, 256), (-512, -256), (0, 0)],
            &[
                (0, 0),
                (142, 71),
                (114, 57),
                (0, 0),
                (-114, -57),
                (-142, -71),
                (0, 0),
            ],
        ),
    ];
    for &(controls, expected) in cases {
        assert_eq!(
            flatten(
                controls,
                NonZeroU32::new(64).ok_or("golden tolerance is zero")?
            ),
            expected
        );
    }
    Ok(())
}

#[test]
fn default_tolerance_changes_count_at_the_quarter_pixel_boundary() {
    // For a quadratic at T = 64, one segment suffices exactly when M <= 253.
    // These adjacent deviations distinguish the default from both 63 and 65.
    for (endpoint_y, expected) in [(253, 2), (254, 3)] {
        let mut path = Path::default();
        let start = point((0, 0));
        path.move_to(start.0, start.1);
        path.quad_to(point((128, 0)), point((256, endpoint_y)));
        assert_eq!(path.contours().flatten().count(), expected);
    }
}

#[test]
fn exact_cap_and_extreme_coordinates() {
    let low = point((i32::MIN, i32::MIN));
    let high = point((i32::MAX, i32::MAX));
    let curve = Curve::Cubic([low, high, low, high]);
    assert_eq!(curve.segments(64), 14_273);
    assert_eq!(curve.segments(1), 227_024);
    let n = curve.segments(1);
    assert_eq!(curve.point(0, n), low);
    assert_eq!(curve.point(n / 2, n), point((0, 0))); // minus one half rounds up
    assert_eq!(curve.point(n, n), high);
    assert_eq!(curve.segments(u32::MAX), 2);
}

#[test]
fn degenerate_curves_and_current_point() {
    let mut path = Path::default();
    let a = point((12, 23));
    path.quad_to(a, a);
    path.cubic_to(a, a, a);
    assert_eq!(path.contours().flatten().copied().collect::<Vec<_>>(), [a]);
    let b = point((20, 32));
    path.line_to(b.0, b.1);
    path.close();
    path.cubic_to(a, a, a);
    assert_eq!(path.contours().count(), 1);
    let c = point((28, 41));
    path.quad_to(b, c);
    let contours: Vec<_> = path.contours().collect();
    assert_eq!(contours, [&[a, b][..], &[a, c][..]]);
}

// The blossom at the left endpoint repeated d-k times and the right endpoint
// k times gives control k of a restricted Bézier. Retain the common denominator
// power across each de Casteljau level so all coordinates are exact integers.
fn blossom(axis: &[i32], lo: i128, hi: i128, k: usize, denom: i128) -> i128 {
    let degree = axis.len() - 1;
    let mut values: Vec<_> = axis.iter().copied().map(i128::from).collect();
    for level in 0..degree {
        let t = if level < degree - k { lo } else { hi };
        for i in 0..degree - level {
            values[i] = (denom - t) * values[i] + t * values[i + 1];
        }
    }
    values[0]
}

fn certify(controls: &[Raw], tolerance: NonZeroU32) -> Result<(), TryFromIntError> {
    let lines = flatten(controls, tolerance);
    let degree = controls.len() - 1;
    let denom = 4 * i128::try_from(lines.len() - 1)?;
    let scale = denom.pow(u32::try_from(degree)?);
    let degree_i = i128::try_from(degree)?;
    let common = 4 * degree_i * scale;
    let axes = [
        controls.iter().map(|p| p.0).collect::<Vec<_>>(),
        controls.iter().map(|p| p.1).collect(),
    ];
    for (segment, endpoints) in lines.windows(2).enumerate() {
        for quarter in 0..4 {
            let lo = 4 * i128::try_from(segment)? + quarter;
            for k in 0..=degree {
                let line_weight = quarter * degree_i + i128::try_from(k)?;
                let residual = |axis: &[i32], a: i32, b: i32| {
                    let curve = blossom(axis, lo, lo + 1, k, denom);
                    let chord =
                        (4 * degree_i - line_weight) * i128::from(a) + line_weight * i128::from(b);
                    4 * degree_i * curve - scale * chord
                };
                let dx = residual(&axes[0], endpoints[0].0, endpoints[1].0);
                let dy = residual(&axes[1], endpoints[0].1, endpoints[1].1);
                // Every residual control lies in the tolerance disk. Convexity
                // therefore certifies every parameter in this quarter interval.
                assert!(dx * dx + dy * dy <= (i128::from(tolerance.get()) * common).pow(2));
            }
        }
    }
    Ok(())
}

#[test]
fn seeded_curves_stay_within_tolerance_over_complete_intervals()
-> Result<(), alloc::boxed::Box<dyn core::error::Error>> {
    let mut seed = 9127_u32;
    let mut coord = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        i32::from((seed >> 16).to_le_bytes()[0]) * 8 - 1024
    };
    for t in [1, 8, 64, 128] {
        for _ in 0..12 {
            let points = [
                (coord(), coord()),
                (coord(), coord()),
                (coord(), coord()),
                (coord(), coord()),
            ];
            let tolerance = NonZeroU32::new(t).ok_or("seeded tolerance is zero")?;
            certify(&points[..3], tolerance)?;
            certify(&points, tolerance)?;
        }
    }
    Ok(())
}
