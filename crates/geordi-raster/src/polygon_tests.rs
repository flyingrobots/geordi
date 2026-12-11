//! Golden masks and area-conservation checks against the shoelace formula.
use crate::{Frame, FrameError, RasterCoord};
use alloc::vec::Vec;

fn mask(points: &[(i32, i32)], width: usize, height: usize) -> Result<Vec<u8>, FrameError> {
    let mut frame = Frame::new(width, height, [0; 3])?;
    let vertices: Vec<_> = points
        .iter()
        .map(|&(x, y)| (RasterCoord(x), RasterCoord(y)))
        .collect();
    frame.fill_polygon(&vertices, [255; 4])?;
    Ok(frame
        .to_straight_rgba8()
        .chunks_exact(4)
        .map(|rgba| rgba[0])
        .collect())
}

#[test]
fn exact_square_and_offset_rectangles() -> Result<(), FrameError> {
    assert_eq!(
        mask(&[(0, 0), (256, 0), (256, 256), (0, 256)], 2, 2)?,
        [255, 0, 0, 0]
    );
    assert_eq!(
        mask(&[(128, 128), (384, 128), (384, 384), (128, 384)], 2, 2)?,
        [64; 4]
    );
    assert_eq!(
        mask(&[(128, 128), (640, 128), (640, 384), (128, 384)], 3, 2)?,
        [64, 128, 64, 64, 128, 64]
    );
    Ok(())
}

#[test]
fn sloping_edges_and_self_intersections() -> Result<(), FrameError> {
    assert_eq!(
        mask(&[(0, 0), (512, 0), (0, 512)], 2, 2)?,
        [255, 128, 128, 0]
    );
    // At y=256 the hypotenuse intersects x=512/3; the lower-left triangle has exactly 1/6 pixel of area.
    assert_eq!(mask(&[(0, 0), (512, 0), (0, 384)], 2, 2)?, [244, 96, 43, 0]);
    // The lobes have opposite winding, cover disjoint quarters and must both count.
    assert_eq!(
        mask(&[(0, 0), (256, 256), (0, 256), (256, 0)], 1, 1)?,
        [128]
    );
    // The crossing is outside the left edge. The two visible triangle tips total 1/8 pixel.
    assert_eq!(
        mask(&[(-384, 0), (128, 256), (-384, 256), (128, 0)], 1, 1)?,
        [32]
    );
    let twice = [
        (0, 0),
        (256, 0),
        (256, 256),
        (0, 256),
        (0, 0),
        (256, 0),
        (256, 256),
        (0, 256),
    ];
    assert_eq!(mask(&twice, 1, 1)?, [255]);
    let cancelled = [
        (0, 0),
        (256, 0),
        (256, 256),
        (0, 256),
        (0, 0),
        (0, 256),
        (256, 256),
        (256, 0),
    ];
    assert_eq!(mask(&cancelled, 1, 1)?, [0]);
    Ok(())
}

#[test]
fn clips_extreme_edges_and_discards_degenerate_shapes() -> Result<(), FrameError> {
    let (a, b) = (i32::MIN, i32::MAX);
    assert_eq!(mask(&[(a, a), (b, a), (b, b), (a, b)], 2, 2)?, [255; 4]);
    assert_eq!(mask(&[(a, a), (b, b), (a, b)], 2, 2)?, [128, 0, 255, 128]);
    assert_eq!(
        mask(&[(-128, 0), (128, 0), (128, 256), (-128, 256)], 2, 2)?,
        [128, 0, 0, 0]
    );
    for points in [
        &[][..],
        &[(1, 2)],
        &[(0, 0), (256, 256), (512, 512)],
        &[(0, 0), (100, 0), (512, 0)],
    ] {
        assert_eq!(mask(points, 2, 2)?, [0; 4]);
    }
    Ok(())
}

#[test]
fn seeded_triangles_conserve_area_and_reversal() -> Result<(), FrameError> {
    let mut state = 12345_u32;
    let mut coord = || {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        i32::from((state >> 16).to_le_bytes()[0]) * 3
    };
    for _ in 0..32 {
        let mut vertices = [(coord(), coord()), (coord(), coord()), (coord(), coord())];
        let mask_forward = mask(&vertices, 3, 3)?;
        let [(ax, ay), (bx, by), (cx, cy)] = vertices;
        let double_area = i64::from(((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)).abs());
        let sum: i64 = mask_forward.iter().copied().map(i64::from).sum();
        // At most half a byte of rounding error for each of the nine cells.
        assert!((sum * 131_072 - double_area * 255).abs() <= 9 * 65536);
        vertices.reverse();
        assert_eq!(mask(&vertices, 3, 3)?, mask_forward);
    }
    Ok(())
}
