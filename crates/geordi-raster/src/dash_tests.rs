//! Exact dash boundaries, coverage bytes and pattern-distance conservation.
use super::*;
use crate::{FillRule, Frame, stroke_polyline};
use alloc::vec;
type Raw = (i32, i32);
fn points(raw: &[Raw]) -> Vec<Point> {
    raw.iter()
        .map(|&(x, y)| (RasterCoord(x), RasterCoord(y)))
        .collect()
}
fn entries(raw: &[i32]) -> Vec<RasterCoord> {
    raw.iter().copied().map(RasterCoord).collect()
}
fn runs(line: &[Raw], pattern: &[i32], phase: i32) -> Result<Vec<Vec<Raw>>, StrokeError> {
    let mut out = Vec::new();
    dash_runs(
        &points(line),
        Pattern::new(&entries(pattern), RasterCoord(phase))?,
        |piece| {
            out.push(piece.iter().map(|&(x, y)| (x.raw(), y.raw())).collect());
            Ok(())
        },
    )?;
    Ok(out)
}
fn mask(path: &Path, w: usize, h: usize) -> Result<Vec<u8>, crate::FrameError> {
    let mut frame = Frame::new(w, h, [0; 3])?;
    frame.fill_path(path, FillRule::NonZero, [255; 4])?;
    Ok(frame
        .to_straight_rgba8()
        .chunks_exact(4)
        .map(|p| p[0])
        .collect())
}
#[test]
fn two_horizontal_patterns_paint_exact_dash_and_gap_pixels() -> Result<(), &'static str> {
    for (pattern, phase, expected) in [
        (&[512, 256][..], 0, [255, 255, 0, 255, 255, 0, 255, 255]),
        (&[256, 256][..], 1280, [0, 255, 0, 255, 0, 255, 0, 255]),
    ] {
        let dashed = stroke_dashed_polyline(
            &points(&[(0, 128), (2048, 128)]),
            RasterCoord(256),
            Cap::Butt,
            Join::Bevel,
            &entries(pattern),
            RasterCoord(phase),
        )
        .map_err(|_| "stroke")?;
        assert_eq!(mask(&dashed, 8, 1).map_err(|_| "fill")?, expected);
    }
    Ok(())
}

#[test]
fn two_diagonal_patterns_have_exact_rounded_boundaries() -> Result<(), StrokeError> {
    let line = [(0, 0), (12, 16)]; // raw Euclidean length 20
    assert_eq!(
        runs(&line, &[5, 3], 803)?,
        vec![
            vec![(0, 0), (1, 2)],
            vec![(3, 4), (6, 8)],
            vec![(8, 10), (11, 14)]
        ]
    );
    assert_eq!(
        runs(&line, &[4, 2], 0)?,
        vec![
            vec![(0, 0), (2, 3)],
            vec![(4, 5), (6, 8)],
            vec![(7, 10), (10, 13)],
            vec![(11, 14), (12, 16)]
        ]
    );
    Ok(())
}

#[test]
fn dash_spans_corner_with_bevel_and_carries_remaining_phase() -> Result<(), &'static str> {
    let line = [(256, 256), (1024, 256), (1024, 1536)];
    let expected = vec![
        vec![(256, 256), (1024, 256), (1024, 768)],
        vec![(1024, 1024), (1024, 1536)],
    ];
    assert_eq!(runs(&line, &[1280, 256], 0).map_err(|_| "runs")?, expected);
    // A long first dash is precisely the existing connected stroke, including
    // its bevel at the corner and square extensions only at the open ends.
    let path = stroke_dashed_polyline(
        &points(&line),
        RasterCoord(128),
        Cap::Square,
        Join::Bevel,
        &entries(&[4096, 256]),
        RasterCoord(0),
    )
    .map_err(|_| "stroke")?;
    let solid = stroke_polyline(&points(&line), RasterCoord(128), Cap::Square, Join::Bevel)
        .map_err(|_| "solid")?;
    assert_eq!(mask(&path, 6, 7), mask(&solid, 6, 7));
    Ok(())
}

#[test]
fn validates_pattern_and_skips_zero_entries_without_losing_parity() -> Result<(), StrokeError> {
    let line = [(0, 0), (10, 0)];
    for invalid in [&[][..], &[0, 0], &[1, -1]] {
        assert_eq!(
            runs(&line, invalid, 0),
            Err(StrokeError::InvalidDashPattern)
        );
    }
    assert_eq!(runs(&line, &[0, 1], 0)?, Vec::<Vec<Raw>>::new());
    assert_eq!(runs(&line, &[1, 0], 0)?, vec![line.to_vec()]);
    assert_eq!(
        runs(&line, &[2], -1)?,
        vec![
            vec![(1, 0), (3, 0)],
            vec![(5, 0), (7, 0)],
            vec![(9, 0), (10, 0)]
        ]
    );
    assert_eq!(
        runs(&line, &[2, 0, 3, 2], 0)?,
        vec![vec![(0, 0), (5, 0)], vec![(7, 0), (10, 0)]]
    );
    let oblique = [(0, 0), (87, 41)];
    assert_eq!(
        runs(&oblique, &[2, 0, 3, 2], 0)?,
        runs(&oblique, &[5, 2], 0)?
    );
    Ok(())
}

#[test]
fn subdivision_and_duplicate_points_preserve_diagonal_phase() -> Result<(), StrokeError> {
    let diagonal: Vec<_> = (0..=160).map(|i| (i * 3, i * 4)).collect();
    let mut split = diagonal.clone();
    split.insert(7, diagonal[6]);
    assert_eq!(
        runs(&split, &[17, 6], -12)?,
        runs(&[(0, 0), (480, 640)], &[17, 6], -12)?
    );
    let extreme = [(i32::MIN, i32::MIN), (i32::MAX, i32::MAX)];
    let pieces = runs(&extreme, &[i32::MAX, i32::MAX], 0)?;
    assert_eq!(pieces.len(), 2);
    assert_eq!(pieces[0][0], extreme[0]);
    assert_eq!(pieces[1].last(), Some(&extreme[1]));
    Ok(())
}

#[test]
fn seeded_patterns_conserve_exact_painted_distance_over_many_turns() -> Result<(), StrokeError> {
    let mut seed = 9_u32;
    let mut next = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        i32::from((seed >> 16).to_le_bytes()[0])
    };
    for _ in 0..64 {
        let pattern = [next() % 17 + 1, next() % 13 + 1, next() % 19 + 1];
        let phase = next() - 128;
        let mut line = vec![(0, 0)];
        let mut position = (0, 0);
        let mut length = 0;
        for i in 0..48 {
            let step = next() % 9 + 1;
            if i % 2 == 0 {
                position.0 += step;
            } else {
                position.1 += step;
            }
            line.push(position);
            length += step;
        }
        let pieces = runs(&line, &pattern, phase)?;
        let actual: i32 = pieces
            .iter()
            .flat_map(|p| p.windows(2))
            .map(|p| (p[1].0 - p[0].0).abs() + (p[1].1 - p[0].1).abs())
            .sum();
        // Independent per-raw-unit membership oracle on integer axis-aligned segments.
        let period = 2 * pattern.iter().sum::<i32>();
        let mut oracle = 0;
        for unit in 0..length {
            let mut pos = (phase + unit).rem_euclid(period);
            for (i, n) in pattern.iter().cycle().enumerate() {
                if pos < *n {
                    oracle += i32::from(i.is_multiple_of(2));
                    break;
                }
                pos -= *n;
            }
        }
        assert_eq!(actual, oracle);
    }
    Ok(())
}
