//! Golden coverage masks for compound paths.
use crate::{FillRule, Frame, FrameError, Path, RasterCoord};
use alloc::vec::Vec;

fn contour(path: &mut Path, points: &[(i32, i32)]) {
    if let Some((&(x, y), rest)) = points.split_first() {
        path.move_to(RasterCoord(x), RasterCoord(y));
        for &(x, y) in rest {
            path.line_to(RasterCoord(x), RasterCoord(y));
        }
    }
}

fn mask(path: &Path, rule: FillRule, width: usize, height: usize) -> Result<Vec<u8>, FrameError> {
    let mut frame = Frame::new(width, height, [0; 3])?;
    frame.fill_path(path, rule, [255; 4])?;
    Ok(frame
        .to_straight_rgba8()
        .chunks_exact(4)
        .map(|p| p[0])
        .collect())
}

#[test]
fn reversed_inner_square_is_a_hole_under_both_rules() -> Result<(), FrameError> {
    let mut path = Path::new();
    contour(&mut path, &[(0, 0), (768, 0), (768, 768), (0, 768)]);
    contour(&mut path, &[(256, 256), (256, 512), (512, 512), (512, 256)]);
    for rule in [FillRule::NonZero, FillRule::EvenOdd] {
        assert_eq!(
            mask(&path, rule, 3, 3)?,
            [255, 255, 255, 255, 0, 255, 255, 255, 255]
        );
    }
    Ok(())
}

#[test]
fn five_point_star_has_different_center_coverage() -> Result<(), FrameError> {
    let mut path = Path::new();
    contour(
        &mut path,
        &[(512, 0), (768, 1024), (0, 256), (1024, 256), (256, 1024)],
    );
    // Independent construction: clip the five triangular tips to each pixel,
    // then add the central pentagon only for nonzero winding.
    assert_eq!(
        mask(&path, FillRule::NonZero, 4, 4)?,
        [
            0, 32, 32, 0, 128, 255, 255, 128, 0, 185, 185, 0, 0, 96, 96, 0
        ]
    );
    assert_eq!(
        mask(&path, FillRule::EvenOdd, 4, 4)?,
        [0, 32, 32, 0, 128, 159, 159, 128, 0, 83, 83, 0, 0, 96, 96, 0]
    );
    Ok(())
}

#[test]
fn coincident_half_pixel_contours_count_area_once() -> Result<(), FrameError> {
    let mut path = Path::new();
    let half = [(0, 0), (128, 0), (128, 256), (0, 256)];
    contour(&mut path, &half);
    assert_eq!(mask(&path, FillRule::EvenOdd, 1, 1)?, [128]);
    contour(&mut path, &half);
    assert_eq!(mask(&path, FillRule::EvenOdd, 1, 1)?, [0]);
    assert_eq!(mask(&path, FillRule::NonZero, 1, 1)?, [128]);
    let mut frame = Frame::new(1, 1, [0; 3])?;
    frame.fill_path(&path, FillRule::NonZero, [255, 0, 0, 128])?;
    assert_eq!(frame.to_straight_rgba8(), [64, 0, 0, 255]);
    Ok(())
}

#[test]
fn disjoint_half_pixel_contours_round_only_after_union() -> Result<(), FrameError> {
    let mut path = Path::new();
    contour(&mut path, &[(0, 0), (128, 0), (128, 256), (0, 256)]);
    contour(&mut path, &[(128, 0), (256, 0), (256, 256), (128, 256)]);
    for rule in [FillRule::NonZero, FillRule::EvenOdd] {
        assert_eq!(mask(&path, rule, 1, 1)?, [255]);
    }
    Ok(())
}

#[test]
fn sub_byte_contours_cross_a_rounding_threshold_together() -> Result<(), FrameError> {
    let mut path = Path::new();
    for x in [0, 4] {
        contour(&mut path, &[(x, 0), (x + 1, 0), (x + 1, 128), (x, 128)]);
        // Each strip covers 1/512 pixel, below the half-byte threshold.
        // Together they cover 1/256 pixel and round to one coverage byte.
        let expected = u8::from(x != 0);
        for rule in [FillRule::NonZero, FillRule::EvenOdd] {
            assert_eq!(mask(&path, rule, 1, 1)?, [expected]);
        }
    }
    Ok(())
}

#[test]
fn explicit_close_resumes_at_origin_and_degenerate_contours_do_nothing() -> Result<(), FrameError> {
    let mut explicit = Path::new();
    explicit.close();
    assert_eq!(mask(&explicit, FillRule::EvenOdd, 2, 2)?, [0; 4]);
    explicit.line_to(RasterCoord(-256), RasterCoord(-256));
    assert_eq!(mask(&explicit, FillRule::NonZero, 2, 2)?, [0; 4]);
    let first = [(0, 0), (256, 0), (256, 256)];
    let second = [(0, 0), (256, 256), (0, 256)];
    contour(&mut explicit, &first);
    explicit.close();
    explicit.close();
    for &(x, y) in &second[1..] {
        explicit.line_to(RasterCoord(x), RasterCoord(y));
    }
    explicit.close();
    let mut implicit = Path::new();
    contour(&mut implicit, &first);
    contour(&mut implicit, &second);
    for rule in [FillRule::NonZero, FillRule::EvenOdd] {
        assert_eq!(mask(&explicit, rule, 2, 2)?, [255, 0, 0, 0]);
        assert_eq!(mask(&explicit, rule, 2, 2)?, mask(&implicit, rule, 2, 2)?);
    }
    Ok(())
}

#[test]
fn seeded_contour_pairs_have_even_odd_coverage_bounded_by_nonzero() -> Result<(), FrameError> {
    let mut state = 19937_u32;
    let mut coord = || {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        i32::from((state >> 16).to_le_bytes()[0]) * 3 - 128
    };
    for _ in 0..32 {
        let mut path = Path::new();
        for _ in 0..2 {
            contour(
                &mut path,
                &[(coord(), coord()), (coord(), coord()), (coord(), coord())],
            );
        }
        let nonzero = mask(&path, FillRule::NonZero, 2, 2)?;
        let even_odd = mask(&path, FillRule::EvenOdd, 2, 2)?;
        assert!(
            even_odd
                .iter()
                .zip(nonzero)
                .all(|(&odd, nonzero)| odd <= nonzero)
        );
    }
    Ok(())
}
