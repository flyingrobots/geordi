//! Canonical frame identity for the integer raster profile.
use crate::Frame;
use alloc::string::String;
use core::num::TryFromIntError;
use sha2::{Digest, Sha256};

impl Frame {
    /// Returns the geordi-frame-hash/1 identity of the straight RGBA8 output.
    ///
    /// # Errors
    /// Returns an error when either dimension exceeds the profile's u32 field.
    pub fn frame_hash(&self) -> Result<String, TryFromIntError> {
        Ok(hash_rgba8(
            u32::try_from(self.width())?,
            u32::try_from(self.height())?,
            self.to_straight_rgba8(),
        ))
    }
}

/// Computes the canonical frame identity for straight row-major RGBA8.
/// Returns None when the buffer does not have the declared dimensions.
#[must_use]
pub fn frame_hash_rgba8(width: u32, height: u32, rgba: &[u8]) -> Option<String> {
    let bytes = u64::from(width)
        .checked_mul(u64::from(height))?
        .checked_mul(4)?;
    (usize::try_from(bytes).ok()? == rgba.len()).then(|| hash_rgba8(width, height, rgba))
}

fn hash_rgba8(width: u32, height: u32, rgba: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(b"geordi-frame/1\0");
    hash.update(width.to_le_bytes());
    hash.update(height.to_le_bytes());
    hash.update(1_u32.to_le_bytes());
    hash.update(rgba);
    let mut output = String::with_capacity(71);
    output.push_str("sha256:");
    for byte in hash.finalize() {
        const HEX: &[u8; 16] = b"0123456789abcdef";
        output.push(char::from(HEX[usize::from(byte >> 4)]));
        output.push(char::from(HEX[usize::from(byte & 15)]));
    }
    output
}

#[cfg(test)]
mod tests {
    use crate::Frame;
    use serde_json::Value;

    #[test]
    fn matches_shared_frame_hash_vectors() -> Result<(), alloc::string::String> {
        let source =
            include_str!("../../../fixtures/render-everywhere/frame-hash-vectors.geordi.json");
        let fixture: Value = serde_json::from_str(source).map_err(|e| alloc::format!("{e}"))?;
        let canonical =
            serde_json::to_string_pretty(&fixture).map_err(|e| alloc::format!("{e}"))?;
        assert_eq!(source, alloc::format!("{canonical}\n"));
        assert_eq!(fixture["profile"], "geordi-frame-hash/1");
        let vectors = fixture["vectors"]
            .as_array()
            .ok_or("missing vector array")?;
        assert_eq!(vectors.len(), 3);
        for vector in vectors {
            let width = usize::try_from(
                vector["width"]
                    .as_u64()
                    .ok_or("expected unsigned dimension")?,
            )
            .map_err(|e| alloc::format!("{e}"))?;
            let height = usize::try_from(
                vector["height"]
                    .as_u64()
                    .ok_or("expected unsigned dimension")?,
            )
            .map_err(|e| alloc::format!("{e}"))?;
            let mut frame =
                Frame::new(width, height, [0; 3]).map_err(|e| alloc::format!("{e:?}"))?;
            let hex = vector["rgba8"].as_str().ok_or("expected string")?;
            assert_eq!(hex.len(), width * height * 8);
            for (index, channels) in hex.as_bytes().chunks_exact(8).enumerate() {
                let mut rgba = [0; 4];
                for (channel, pair) in rgba.iter_mut().zip(channels.chunks_exact(2)) {
                    *channel = u8::from_str_radix(
                        core::str::from_utf8(pair).map_err(|e| alloc::format!("{e}"))?,
                        16,
                    )
                    .map_err(|e| alloc::format!("{e}"))?;
                }
                frame
                    .blend_span(index / width, index % width, &[255], rgba)
                    .map_err(|e| alloc::format!("{e:?}"))?;
            }
            assert_eq!(
                frame.frame_hash().map_err(|e| alloc::format!("{e}"))?,
                vector["digest"].as_str().ok_or("expected string")?
            );
        }
        Ok(())
    }

    #[test]
    #[cfg(target_pointer_width = "64")]
    fn empty_frames_still_validate_dimensions() -> Result<(), crate::FrameError> {
        let maximum = u32::MAX as usize;
        for (w, h) in [(maximum, 0), (0, maximum)] {
            assert!(Frame::new(w, h, [0; 3])?.frame_hash().is_ok());
        }
        for (w, h) in [(maximum + 1, 0), (0, maximum + 1)] {
            assert!(Frame::new(w, h, [0; 3])?.frame_hash().is_err());
        }
        Ok(())
    }
}
