use geordi_raster::{stroke_polyline, Cap, FillRule, Frame, Join, RasterCoord};

fn coord(raw: i32) -> RasterCoord {
    RasterCoord::from_q32_32_raw(i64::from(raw) << 24).unwrap()
}

fn coverage(points: &[(i32, i32)], width: i32, cap: Cap) -> Vec<u8> {
    let points: Vec<_> = points.iter().map(|&(x, y)| (coord(x), coord(y))).collect();
    let path = stroke_polyline(&points, coord(width), cap, Join::Bevel).unwrap();
    let mut frame = Frame::new(3, 3, [0; 3]).unwrap();
    frame.fill_path(&path, FillRule::NonZero, [255; 4]).unwrap();
    frame
        .to_straight_rgba8()
        .chunks_exact(4)
        .map(|p| p[0])
        .collect()
}

#[test]
fn horizontal_pixel_center_fills_one_exact_row() {
    assert_eq!(
        coverage(&[(0, 384), (768, 384)], 256, Cap::Butt),
        [0, 0, 0, 255, 255, 255, 0, 0, 0]
    );
}

#[test]
fn square_cap_extends_both_ends_by_half_the_width() {
    assert_eq!(
        coverage(&[(128, 384), (640, 384)], 256, Cap::Square),
        [0, 0, 0, 255, 255, 255, 0, 0, 0]
    );
}

#[test]
fn coincident_points_emit_no_coverage() {
    assert_eq!(coverage(&[(384, 384); 3], 256, Cap::Square), [0; 9]);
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
