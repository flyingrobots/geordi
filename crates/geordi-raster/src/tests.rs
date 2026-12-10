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
