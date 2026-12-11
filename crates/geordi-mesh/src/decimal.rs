//! Exact decimal conversion for authored mesh coordinates.

use bunny_num::FixedQ32_32;

/// Split the decimal significand and optional signed exponent after checking their grammar.
pub(super) fn decimal_parts(unsigned: &str) -> Option<(&str, &str)> {
    let (mantissa, exponent) = unsigned.split_once(['e', 'E']).unwrap_or((unsigned, "0"));
    let (_, exponent_digits) = sign(exponent);
    if exponent_digits.is_empty() || !exponent_digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let mut digits = whole.bytes().chain(fraction.bytes());
    if (whole.is_empty() && fraction.is_empty()) || !digits.all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some((mantissa, exponent))
}

/// Parse a signed decimal with an optional decimal point and base-ten exponent.
///
/// Round once to the nearest Q32.32 raw unit, ties to even. Both signs of zero
/// produce raw zero. Invalid syntax and rounded values outside i64 return None.
#[must_use]
pub fn parse_coordinate(text: &str) -> Option<FixedQ32_32> {
    let (negative, unsigned) = sign(text);
    let (mantissa, exponent) = decimal_parts(unsigned)?;
    let (exp_negative, exponent) = sign(exponent);
    let shift = exponent.bytes().fold(0_i128, |n, b| {
        n.saturating_mul(10).saturating_add(i128::from(b - b'0'))
    });
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let digits = whole.bytes().chain(fraction.bytes());
    let leading = digits.clone().take_while(|&b| b == b'0').count();
    if leading == whole.len() + fraction.len() {
        return Some(FixedQ32_32::from_raw(0));
    }
    let point = i128::try_from(whole.len()).ok()? - i128::try_from(leading).ok()?;
    let point = point.saturating_add(if exp_negative { -shift } else { shift });
    // Eleven whole digits overflow. Below 1e-10 the nearest raw unit is zero.
    if point > 10 {
        return None;
    }
    if point < -9 {
        return Some(FixedQ32_32::from_raw(0));
    }
    let significant = mantissa.as_bytes();
    let start = significant.iter().position(|b| matches!(b, b'1'..=b'9'))?;
    let mut significant = significant[start..].iter().copied().filter(|&b| b != b'.');
    let mut integer = 0_i128;
    for _ in 0..point {
        integer = integer * 10 + i128::from(significant.next().unwrap_or(b'0') - b'0');
    }

    // Multiply the decimal fraction by 2^32 from right to left. Carry is
    // the integer part. The last emitted digit is tenths, and every earlier
    // emitted digit contributes to the tie decision.
    let mut carry = 0_u64;
    let mut tenths = 0;
    let mut sticky = false;
    for digit in significant.rev().chain((point..0).map(|_| b'0')) {
        let product = (u64::from(digit - b'0') << 32) + carry;
        sticky |= tenths != 0;
        tenths = product % 10;
        carry = product / 10;
    }
    let round_up = tenths > 5 || (tenths == 5 && (sticky || carry % 2 == 1));
    let magnitude = (integer << 32) + i128::from(carry) + i128::from(round_up);
    i64::try_from(if negative { -magnitude } else { magnitude })
        .ok()
        .map(FixedQ32_32::from_raw)
}

pub(super) fn sign(text: &str) -> (bool, &str) {
    text.strip_prefix('-').map_or_else(
        || (false, text.strip_prefix('+').unwrap_or(text)),
        |rest| (true, rest),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_decimal_midpoints_once_including_distant_digits() {
        let half = "0.000000000116415321826934814453125";
        for (text, expected) in [
            (half, 0),
            ("-0e999999999999999999999999", 0),
            ("+.5E+1", 5_i64 << 32),
            ("-2147483648", i64::MIN),
            ("2147483647.99999999976716935634613037109375", i64::MAX),
            ("-.000000000349245965480804443359375", -2),
            ("1e-999999999999999999999999999999999999999999", 0),
        ] {
            assert_eq!(parse_coordinate(text).map(FixedQ32_32::raw), Some(expected));
        }
        let above = format!("{half}{}1", "0".repeat(4096));
        assert_eq!(parse_coordinate(&above).map(FixedQ32_32::raw), Some(1));
        for bad in [
            "",
            ".",
            "--1",
            "1e",
            "1e+",
            "nan",
            "1e2e3",
            "1.2.3",
            "-2147483649",
            "9e9999999999999999999999999999999999999999999",
        ] {
            assert_eq!(parse_coordinate(bad), None);
        }
    }

    #[test]
    fn generated_decimals_match_integer_quotient_and_remainder() {
        let mut state = 72_u32;
        for _ in 0..10000 {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let numerator = i64::from(state.cast_signed());
            let power = 1 + state % 15;
            let denominator = 10_i128.pow(power);
            let scaled = i128::from(numerator.unsigned_abs()) << 32;
            let quotient = scaled / denominator;
            let twice_rem = 2 * (scaled % denominator);
            let rounded = quotient
                + i128::from(
                    twice_rem > denominator || (twice_rem == denominator && quotient % 2 == 1),
                );
            let expected = rounded * i128::from(numerator.signum());
            let text = format!("{numerator}e-{power}");
            assert_eq!(
                parse_coordinate(&text).map(|v| i128::from(v.raw())),
                Some(expected)
            );
            assert!(parse_coordinate(&format!("{text}x")).is_none());
        }
    }
}
