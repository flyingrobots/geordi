//! Public shape-builder conformance through the normal RGBA frame path.
use crate::{FillRule, Frame, FrameError, Path, RasterCoord};

fn rgba(path: &Path, size: usize) -> Result<alloc::vec::Vec<u8>, FrameError> {
    let mut frame = Frame::new(size, size, [0; 3])?;
    frame.fill_path(path, FillRule::NonZero, [255; 4])?;
    Ok(frame.to_straight_rgba8().to_vec())
}

#[test]
fn integer_rectangle_touches_exactly_two_cells() -> Result<(), &'static str> {
    let r = RasterCoord;
    let path = Path::rect(r(256), r(256), r(512), r(256)).map_err(|_| "rectangle")?;
    let actual = rgba(&path, 3).map_err(|_| "frame")?;
    let expected: alloc::vec::Vec<_> = [0, 0, 0, 0, 255, 255, 0, 0, 0]
        .into_iter()
        .flat_map(|c| [c, c, c, 255])
        .collect();
    assert_eq!(actual, expected);
    Ok(())
}

#[test]
fn fractional_circle_matches_exact_rgba_golden() -> Result<(), &'static str> {
    let r = RasterCoord;
    let path = Path::circle(r(384), r(384), r(256)).map_err(|_| "circle")?;
    let actual = rgba(&path, 3).map_err(|_| "frame")?;
    // At this radius the default profile emits an octagon with diagonal offsets of 181 raw units.
    // Its intersection with each pixel, scaled by 255 and rounded to nearest, gives these bytes.
    let expected: alloc::vec::Vec<_> = [15, 101, 15, 101, 255, 101, 15, 101, 15]
        .into_iter()
        .flat_map(|c| [c, c, c, 255])
        .collect();
    assert_eq!(actual, expected);
    Ok(())
}

#[test]
fn invalid_sizes_degeneracy_and_overflow_are_explicit() -> Result<(), crate::ShapeError> {
    use crate::ShapeError::{CoordinateOverflow, NegativeSize};
    let r = RasterCoord;
    for (w, h) in [(-1, 0), (0, -1), (1, -1)] {
        assert_eq!(Path::rect(r(0), r(0), r(w), r(h)).err(), Some(NegativeSize));
    }
    assert_eq!(Path::circle(r(0), r(0), r(-1)).err(), Some(NegativeSize));
    for (cx, cy) in [(i32::MIN, 0), (i32::MAX, 0), (0, i32::MIN), (0, i32::MAX)] {
        assert_eq!(
            Path::circle(r(cx), r(cy), r(1)).err(),
            Some(CoordinateOverflow)
        );
    }
    assert_eq!(
        Path::rect(r(i32::MAX), r(0), r(1), r(1)).err(),
        Some(CoordinateOverflow)
    );
    assert_eq!(
        Path::rect(r(0), r(i32::MAX), r(1), r(1)).err(),
        Some(CoordinateOverflow)
    );
    assert_eq!(
        Path::rect(r(i32::MAX), r(i32::MAX), r(0), r(1))?
            .contours()
            .count(),
        0
    );
    assert_eq!(
        Path::circle(r(i32::MAX), r(i32::MIN), r(0))?
            .contours()
            .count(),
        0
    );
    assert_eq!(
        Path::circle(r(i32::MAX - 1), r(i32::MIN + 1), r(1))?
            .contours()
            .count(),
        1
    );
    Ok(())
}

#[test]
fn subpixel_circle_has_nonzero_coverage_in_one_cell() -> Result<(), &'static str> {
    let r = RasterCoord;
    let actual = rgba(
        &Path::circle(r(128), r(128), r(64)).map_err(|_| "circle")?,
        2,
    )
    .map_err(|_| "frame")?;
    assert_eq!(
        actual,
        [32, 32, 32, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]
    );
    Ok(())
}

#[test]
fn seeded_fractional_centers_reflect_within_one_coverage_unit() -> Result<(), &'static str> {
    const SIZE: usize = 7;
    let mut state = 0x132b_57df_u32;
    let mut sample = || {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        i32::from(u16::from_be_bytes([
            state.to_be_bytes()[0],
            state.to_be_bytes()[1],
        ]))
    };
    let mask = |cx, cy, r| {
        let path =
            Path::circle(RasterCoord(cx), RasterCoord(cy), RasterCoord(r)).map_err(|_| "circle")?;
        rgba(&path, SIZE).map_err(|_| "frame")
    };
    for _ in 0..128 {
        let (cx, cy, r) = (
            sample() % 2048 - 128,
            sample() % 2048 - 128,
            1 + sample() % 1100,
        );
        let normal = mask(cx, cy, r)?;
        let horizontal = mask(1792 - cx, cy, r)?;
        let vertical = mask(cx, 1792 - cy, r)?;
        for y in 0..SIZE {
            for x in 0..SIZE {
                let byte = normal[4 * (y * SIZE + x)];
                assert!(
                    byte.abs_diff(horizontal[4 * (y * SIZE + SIZE - 1 - x)]) <= 1,
                    "x at {cx},{cy},{r} cell {x},{y}"
                );
                assert!(
                    byte.abs_diff(vertical[4 * ((SIZE - 1 - y) * SIZE + x)]) <= 1,
                    "y at {cx},{cy},{r} cell {x},{y}"
                );
            }
        }
    }
    Ok(())
}

#[test]
fn circle_control_offset_rounds_a_half_raw_unit_up_once() -> Result<(), crate::ShapeError> {
    // r*kappa = 18_097.5. The first of 15 equal steps in the first quarter
    // evaluates to (32_576, 3_571) with k=18_098 and (32_576, 3_570) with k=18_097.
    let path = Path::circle(RasterCoord(0), RasterCoord(0), RasterCoord(32_768))?;
    assert_eq!(
        path.contours().next().and_then(|p| p.get(1)),
        Some(&(RasterCoord(32_576), RasterCoord(3_571)))
    );
    Ok(())
}
