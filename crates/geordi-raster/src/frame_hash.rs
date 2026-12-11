//! Canonical frame identity for the integer raster profile.
use crate::Frame;
use alloc::string::String;
use core::{fmt::Write, num::TryFromIntError};
use sha2::{Digest, Sha256};

impl Frame {
    /// Returns the geordi-frame-hash/1 identity of the straight RGBA8 output.
    ///
    /// # Errors
    /// Returns an error when either dimension exceeds the profile's u32 field.
    pub fn frame_hash(&self) -> Result<String, TryFromIntError> {
        let mut hash = Sha256::new();
        hash.update(b"geordi-frame/1\0");
        hash.update(u32::try_from(self.width())?.to_le_bytes());
        hash.update(u32::try_from(self.height())?.to_le_bytes());
        hash.update(1_u32.to_le_bytes());
        hash.update(self.to_straight_rgba8());
        let mut output = String::with_capacity(71);
        output.push_str("sha256:");
        for byte in hash.finalize() {
            write!(output, "{byte:02x}").expect("writing to a String is infallible");
        }
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use crate::Frame;
    use serde_json::Value;

    #[test]
    fn matches_shared_frame_hash_vectors() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../fixtures/render-everywhere/frame-hash-vectors.geordi.json"
        ))
        .unwrap();
        assert_eq!(fixture["profile"], "geordi-frame-hash/1");
        let vectors = fixture["vectors"].as_array().unwrap();
        assert_eq!(vectors.len(), 3);
        for vector in vectors {
            let width = usize::try_from(vector["width"].as_u64().unwrap()).unwrap();
            let height = usize::try_from(vector["height"].as_u64().unwrap()).unwrap();
            let mut frame = Frame::new(width, height, [0; 3]).unwrap();
            let hex = vector["rgba8"].as_str().unwrap();
            assert_eq!(hex.len(), width * height * 8);
            for (index, channels) in hex.as_bytes().chunks_exact(8).enumerate() {
                let mut rgba = [0; 4];
                for (channel, pair) in rgba.iter_mut().zip(channels.chunks_exact(2)) {
                    *channel = u8::from_str_radix(core::str::from_utf8(pair).unwrap(), 16).unwrap();
                }
                frame
                    .blend_span(index / width, index % width, &[255], rgba)
                    .unwrap();
            }
            assert_eq!(
                frame.frame_hash().unwrap(),
                vector["digest"].as_str().unwrap()
            );
        }
    }

    #[test]
    #[cfg(target_pointer_width = "64")]
    fn empty_frames_still_validate_dimensions() {
        let maximum = u32::MAX as usize;
        for (w, h) in [(maximum, 0), (0, maximum)] {
            assert!(Frame::new(w, h, [0; 3]).unwrap().frame_hash().is_ok());
        }
        for (w, h) in [(maximum + 1, 0), (0, maximum + 1)] {
            assert!(Frame::new(w, h, [0; 3]).unwrap().frame_hash().is_err());
        }
    }
}
