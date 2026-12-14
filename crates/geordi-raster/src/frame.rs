//! Opaque RGBA8 frames for the integer raster profile.
use alloc::vec::Vec;

/// Reasons a frame operation cannot complete.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FrameError {
    /// The pixel buffer size exceeds addressable or available memory.
    BufferTooLarge,
    /// The span does not fit wholly within the requested row.
    SpanOutOfBounds,
}

/// Premultiplied RGBA8 pixels in row-major order, opaque from construction.
#[derive(Debug)]
pub struct Frame {
    width: usize,
    height: usize,
    pixels: Vec<[u8; 4]>,
}

impl Frame {
    /// Allocates a frame and fills it with the supplied opaque RGB color.
    ///
    /// # Errors
    /// Returns an error if the buffer cannot be allocated.
    pub fn new(width: usize, height: usize, [r, g, b]: [u8; 3]) -> Result<Self, FrameError> {
        let count = width
            .checked_mul(height)
            .ok_or(FrameError::BufferTooLarge)?;
        let mut pixels = Vec::new();
        pixels
            .try_reserve_exact(count)
            .map_err(|_| FrameError::BufferTooLarge)?;
        pixels.resize(count, [r, g, b, 255]);
        Ok(Self {
            width,
            height,
            pixels,
        })
    }

    /// Returns the number of pixels per row.
    #[must_use]
    pub const fn width(&self) -> usize {
        self.width
    }

    /// Returns the number of rows.
    #[must_use]
    pub const fn height(&self) -> usize {
        self.height
    }

    /// Replaces every pixel with an opaque RGB color.
    pub fn fill_opaque(&mut self, [r, g, b]: [u8; 3]) {
        self.pixels.fill([r, g, b, 255]);
    }

    /// Composites straight RGBA8 paint over one row using byte coverages.
    ///
    /// # Errors
    /// Returns an error before writing any pixels if the span exceeds the row.
    pub fn blend_span(
        &mut self,
        y: usize,
        x0: usize,
        coverages: &[u8],
        paint: [u8; 4],
    ) -> Result<(), FrameError> {
        if y >= self.height || x0 > self.width || coverages.len() > self.width - x0 {
            return Err(FrameError::SpanOutOfBounds);
        }
        let start = y * self.width + x0;
        for (pixel, &coverage) in self.pixels[start..start + coverages.len()]
            .iter_mut()
            .zip(coverages)
        {
            let alpha = div255(u16::from(paint[3]) * u16::from(coverage));
            for (dst, src) in pixel[..3].iter_mut().zip(paint) {
                *dst = div255(u16::from(src) * u16::from(alpha))
                    + div255(u16::from(*dst) * u16::from(255 - alpha));
            }
        }
        Ok(())
    }

    /// Borrows the straight RGBA8 output. Opaque premultiplied bytes already have this representation.
    #[must_use]
    pub const fn to_straight_rgba8(&self) -> &[u8] {
        self.pixels.as_slice().as_flattened()
    }
}

// The rounded product of two byte channels is at most 255.
const fn div255(product: u16) -> u8 {
    let biased = product + 128;
    // The high byte is the quotient after the final right shift by eight.
    (biased + (biased >> 8)).to_be_bytes()[0]
}

#[cfg(test)]
mod tests {
    #[test]
    fn rounded_division_is_exact_over_every_byte_product() {
        for product in 0..=65_025_u16 {
            assert_eq!(
                u32::from(super::div255(product)),
                (u32::from(product) + 127) / 255
            );
        }
    }
}
