//! Stroke goldens exercise the public outline and rasterization entry points.
use crate::{Cap, FillRule, Frame, Join, RasterCoord, stroke_polyline};
use alloc::vec::Vec;

fn coord(raw: i32) -> RasterCoord {
    RasterCoord(raw)
}

fn coverage(points: &[(i32, i32)], width: i32, cap: Cap) -> Result<Vec<u8>, &'static str> {
    mask(points, width, cap, 3)
}

fn mask(points: &[(i32, i32)], width: i32, cap: Cap, size: usize) -> Result<Vec<u8>, &'static str> {
    let points: Vec<_> = points.iter().map(|&(x, y)| (coord(x), coord(y))).collect();
    let path = stroke_polyline(&points, coord(width), cap, Join::Bevel).map_err(|_| "outline")?;
    let mut frame = Frame::new(size, size, [0; 3]).map_err(|_| "frame")?;
    frame
        .fill_path(&path, FillRule::NonZero, [255; 4])
        .map_err(|_| "fill")?;
    Ok(frame
        .to_straight_rgba8()
        .chunks_exact(4)
        .map(|p| p[0])
        .collect())
}

#[test]
fn horizontal_pixel_center_fills_one_exact_row() {
    assert_eq!(
        coverage(&[(0, 384), (768, 384)], 256, Cap::Butt),
        Ok([0, 0, 0, 255, 255, 255, 0, 0, 0].to_vec())
    );
}

#[test]
fn square_cap_extends_both_ends_by_half_the_width() {
    assert_eq!(
        coverage(&[(128, 384), (640, 384)], 256, Cap::Square),
        Ok([0, 0, 0, 255, 255, 255, 0, 0, 0].to_vec())
    );
}

#[test]
fn coincident_points_emit_no_coverage() {
    assert_eq!(
        coverage(&[(384, 384); 3], 256, Cap::Square),
        Ok([0; 9].to_vec())
    );
}

#[test]
fn retracing_an_edge_preserves_its_coverage() {
    let a = (128, 256);
    let b = (640, 512);
    assert_eq!(
        coverage(&[a, b, a], 384, Cap::Butt),
        coverage(&[a, b], 384, Cap::Butt)
    );
}

#[test]
fn butt_stroke_golden_masks_at_three_widths_and_angles() -> Result<(), &'static str> {
    // Independent rectangle/cell polygon clipping with rational area. The
    // nearest grid endpoint to a 30-degree slope over 512 raw units is (512, 296).
    let cases = [
        (
            [(128, 384), (640, 384)],
            [
                [0, 0, 0, 128, 255, 128, 0, 0, 0],
                [32, 64, 32, 128, 255, 128, 32, 64, 32],
                [128, 255, 128, 128, 255, 128, 128, 255, 128],
            ],
        ),
        (
            [(384, 128), (384, 640)],
            [
                [0, 128, 0, 0, 255, 0, 0, 128, 0],
                [32, 128, 32, 64, 255, 64, 32, 128, 32],
                [128, 128, 128, 255, 255, 255, 128, 128, 128],
            ],
        ),
        (
            [(128, 128), (640, 424)],
            [
                [118, 128, 10, 30, 167, 135, 0, 0, 2],
                [128, 199, 55, 88, 229, 151, 0, 12, 15],
                [128, 255, 242, 244, 255, 151, 60, 188, 20],
            ],
        ),
    ];
    for (points, masks) in cases {
        for (width, expected) in [256, 384, 768].into_iter().zip(masks) {
            assert_eq!(coverage(&points, width, Cap::Butt)?, expected);
            assert_eq!(
                coverage(&[points[1], points[0]], width, Cap::Butt)?,
                expected
            );
        }
    }
    Ok(())
}

#[test]
fn bevel_covers_the_outer_half_cell_without_overpainting() -> Result<(), &'static str> {
    let a = (0, 256);
    let b = (256, 256);
    let c = (256, 768);
    let expected = [255, 128, 0, 255, 255, 0, 255, 255, 0];
    assert_eq!(coverage(&[a, b, c], 512, Cap::Butt)?, expected);
    assert_eq!(coverage(&[c, b, b, a], 512, Cap::Butt)?, expected);
    Ok(())
}

#[test]
fn one_raw_unit_and_zero_width() -> Result<(), &'static str> {
    let points = [(0, 384), (768, 384)];
    assert_eq!(
        coverage(&points, 1, Cap::Butt)?,
        [0, 0, 0, 1, 1, 1, 0, 0, 0]
    );
    assert_eq!(coverage(&points, 0, Cap::Square)?, [0; 9]);
    assert_eq!(coverage(&[], 256, Cap::Square)?, [0; 9]);
    Ok(())
}

#[test]
fn full_range_segment_and_unrepresentable_corners() {
    use crate::StrokeError;
    let p = |n| (coord(n), coord(n));
    let points = [p(i32::MIN + 1), p(i32::MAX - 1)];
    assert!(stroke_polyline(&points, coord(2), Cap::Butt, Join::Bevel).is_ok());
    assert_eq!(
        stroke_polyline(&points, coord(-1), Cap::Butt, Join::Bevel).err(),
        Some(StrokeError::NegativeWidth)
    );
    assert_eq!(
        stroke_polyline(
            &[p(i32::MIN), p(i32::MAX)],
            coord(i32::MAX),
            Cap::Square,
            Join::Bevel
        )
        .err(),
        Some(StrokeError::CoordinateOverflow)
    );
}

#[test]
fn seeded_staircase_areas_match_length_times_width_with_bevel_cuts() -> Result<(), &'static str> {
    let mut state = 83_u32;
    for trial in 0..32 {
        let width = [64, 128, 256][trial % 3];
        let (mut x, mut y) = (384, 384);
        let mut points = alloc::vec![(x, y)];
        let mut length = 0;
        for leg in 0..5 {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let run = 256 + i32::from(state.to_le_bytes()[3]);
            if leg % 2 == 0 {
                x += run;
            } else {
                y += run;
            }
            length += run;
            points.push((x, y));
        }
        let pixels = mask(&points, width, Cap::Butt, 9)?;
        let reported: i64 = pixels.iter().copied().map(i64::from).sum();
        // Each 90-degree bevel removes width^2/8 from the rectangular-area sum.
        let area = i64::from(width * length - 4 * width * width / 8);
        // Each nonempty pixel rounds at most half a coverage byte.
        let tolerance = 81 * 65_536 / 2;
        assert!((reported * 65_536 - 255 * area).abs() <= tolerance);
    }
    Ok(())
}

#[test]
fn same_direction_subdivisions_emit_one_rectangle_but_reversals_remain()
-> Result<(), crate::StrokeError> {
    let mut points: Vec<_> = (0..=1000).map(|n| (coord(3 * n), coord(4 * n))).collect();
    let path = stroke_polyline(&points, coord(256), Cap::Square, Join::Bevel)?;
    assert_eq!(path.contours().count(), 1);
    points.push((coord(0), coord(0)));
    let folded = stroke_polyline(&points, coord(256), Cap::Square, Join::Bevel)?;
    assert_eq!(folded.contours().count(), 2);
    Ok(())
}

#[test]
fn diagonal_square_cap_rounds_the_combined_offset_once() -> Result<(), crate::StrokeError> {
    let points = [(coord(0), coord(0)), (coord(3), coord(4))];
    let path = stroke_polyline(&points, coord(2), Cap::Square, Join::Bevel)?;
    let corners: Vec<_> = path
        .contours()
        .flatten()
        .map(|(x, y)| (x.raw(), y.raw()))
        .collect();
    assert_eq!(corners, [(-1, 0), (0, -1), (4, 4), (3, 5)]);
    Ok(())
}

#[test]
fn near_foldbacks_fill_the_union_in_either_traversal_order() -> Result<(), &'static str> {
    // Rational polygon clipping and inclusion-exclusion of the two rectangles and bevel.
    let a = (128, 256);
    let b = (640, 256);
    for (c, expected) in [
        ((128, 257), [96, 191, 96, 96, 192, 96, 0, 0, 0]),
        ((128, 259), [96, 191, 96, 97, 193, 96, 0, 0, 0]),
    ] {
        assert_eq!(coverage(&[a, b, c], 384, Cap::Butt)?, expected);
        assert_eq!(coverage(&[c, b, a], 384, Cap::Butt)?, expected);
    }
    Ok(())
}
