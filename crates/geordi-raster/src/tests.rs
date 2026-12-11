//! Integer conformance vectors for device-coordinate conversion.
use super::RasterCoord;
use bunny_num::FixedQ32_32;

const STEP: i64 = 1 << 24;
const HALF: i64 = STEP / 2;

fn convert(raw: i64) -> Option<i32> {
    RasterCoord::try_from(FixedQ32_32::from_raw(raw))
        .ok()
        .map(RasterCoord::raw)
}

#[test]
fn golden_coordinates_and_ties() {
    for (raw, expected) in [
        (0, 0),
        (1 << 31, 128),
        (-(1 << 31), -128),
        (257 * STEP, 257),
        (HALF - 1, 0),
        (HALF, 1),
        (-HALF, 0),
        (-HALF - 1, -1),
        (-3 * HALF, -1),
    ] {
        assert_eq!(convert(raw), Some(expected), "raw={raw}");
    }
}

#[test]
fn narrow_only_after_rounding() {
    let min = i64::from(i32::MIN) * STEP - HALF;
    let max = i64::from(i32::MAX) * STEP + HALF - 1;
    assert_eq!(convert(min), Some(i32::MIN));
    assert_eq!(convert(max), Some(i32::MAX));
    for raw in [i64::MIN, min - 1, max + 1, i64::MAX] {
        assert_eq!(convert(raw), None, "raw={raw}");
    }
}

#[test]
fn conversion_is_monotonic_across_quantization_boundaries() {
    // Sample across the full output range; straddle each sampled half-step.
    for cell in (i32::MIN..i32::MAX).step_by(65537) {
        let tie = i64::from(cell) * STEP + HALF;
        assert_eq!(
            [convert(tie - 1), convert(tie), convert(tie + 1)],
            [Some(cell), Some(cell + 1), Some(cell + 1)]
        );
    }
}

#[test]
fn native_bunny_coordinates_cross_the_raw_boundary_losslessly() {
    for raw in [-HALF - 1, -HALF, 0, HALF, i64::MAX] {
        let native = native_bunny_num::FixedQ32_32::from_raw(raw);
        let raster = RasterCoord::from_q32_32_raw(native.raw());
        assert_eq!(raster.ok().map(RasterCoord::raw), convert(raw));
    }
}

#[test]
fn opaque_frame_golden_spans() -> Result<(), crate::FrameError> {
    let background = [10, 120, 240, 255];
    let faint = [11, 120, 239, 255];
    let half = [130, 105, 130, 255];
    for (alpha, expected) in [
        (0, [background; 5]),
        (128, [background, faint, [70, 113, 185, 255], half, half]),
        (
            255,
            [
                background,
                faint,
                half,
                [249, 90, 21, 255],
                [250, 90, 20, 255],
            ],
        ),
    ] {
        let mut frame = crate::Frame::new(5, 2, [10, 120, 240])?;
        frame.blend_span(1, 0, &[0, 1, 128, 254, 255], [250, 90, 20, alpha])?;
        let bytes = frame.to_straight_rgba8();
        assert!(bytes[..20].chunks_exact(4).all(|p| p == background));
        assert!(
            bytes[20..]
                .chunks_exact(4)
                .eq(expected.iter().map(<[u8; 4]>::as_slice))
        );
    }
    Ok(())
}

#[test]
fn one_pixel_accepts_empty_spans_and_checks_bounds_before_writing() -> Result<(), crate::FrameError>
{
    let mut frame = crate::Frame::new(1, 1, [0; 3])?;
    frame.blend_span(0, 1, &[], [255; 4])?;
    frame.blend_span(0, 0, &[255], [255; 4])?;
    assert_eq!(frame.to_straight_rgba8(), &[255; 4]);
    frame.fill_opaque([3, 4, 5]);
    assert!(frame.blend_span(0, 0, &[255, 255], [255; 4]).is_err());
    assert!(frame.blend_span(1, 0, &[], [255; 4]).is_err());
    assert_eq!(frame.to_straight_rgba8(), &[3, 4, 5, 255]);
    Ok(())
}

#[test]
fn overlapping_spans_blend_into_the_previous_row_major_result() -> Result<(), crate::FrameError> {
    let mut frame = crate::Frame::new(3, 2, [0; 3])?;
    assert_eq!((frame.width(), frame.height()), (3, 2));
    frame.blend_span(1, 1, &[128, 255], [255, 0, 0, 255])?;
    frame.blend_span(1, 1, &[128], [0, 255, 0, 255])?;
    assert_eq!(
        &frame.to_straight_rgba8()[12..],
        &[0, 0, 0, 255, 64, 128, 0, 255, 255, 0, 0, 255]
    );
    Ok(())
}

#[test]
fn unaddressable_dimensions_fail_before_allocation() {
    assert!(matches!(
        crate::Frame::new(usize::MAX, 2, [0; 3]),
        Err(crate::FrameError::BufferTooLarge)
    ));
}
