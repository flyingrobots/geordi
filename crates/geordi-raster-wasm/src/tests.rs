use super::*;
use serde_json::Value;

const HELLO: &[u8] =
    include_bytes!("../../../fixtures/render-everywhere/hello-panel/scene.geordi.json");
const MANIFEST: &str = include_str!("../../../fixtures/render-everywhere/frame-hashes.geordi.json");

fn upload(bytes: &[u8]) {
    assert_eq!(alloc_input(bytes.len()), Status::Ok);
    STATE.with_borrow_mut(|state| state.input.copy_from_slice(bytes));
}

fn assert_empty_frame() {
    assert_eq!((frame_width(), frame_height()), (0, 0));
    assert!(frame_bytes().is_null());
    assert!(frame_hash().is_null());
    assert_eq!((frame_bytes_len(), frame_hash_len()), (0, 0));
}

#[test]
fn hello_panel_matches_manifest_and_invalidates_on_failure() -> Result<(), Box<dyn Error>> {
    let manifest: Value = serde_json::from_str(MANIFEST)?;
    let golden = manifest
        .as_array()
        .and_then(|rows| {
            rows.iter()
                .find(|r| r["id"] == "render-everywhere:hello-panel")
        })
        .ok_or("missing hello-panel")?;
    upload(HELLO);
    assert!(!input_ptr().is_null());
    assert_eq!(render_ir(HELLO.len()), Status::Ok);
    assert_eq!((frame_width(), frame_height()), (640, 360));
    assert_eq!(frame_bytes_len(), 640 * 360 * 4);
    assert_eq!(frame_hash_len(), 71);
    let hash_ptr = frame_hash();
    let bytes_ptr = frame_bytes();
    STATE.with_borrow(|state| -> Result<(), &'static str> {
        let f = state.frame.as_ref().ok_or("missing frame")?;
        assert_eq!(hash_ptr, f.hash.as_ptr());
        assert_eq!(bytes_ptr, f.image.rgba().as_ptr());
        assert_eq!(Some(f.hash.as_str()), golden["hash"].as_str());
        Ok(())
    })?;
    let mut wide: Value = serde_json::from_slice(HELLO)?;
    wide["nodes"][0]["props"]["width"] = Value::from(1_u64 << 32);
    wide["nodes"][0]["props"]["height"] = Value::from(1_u64 << 32);
    let bytes = serde_json::to_vec(&wide)?;
    upload(&bytes);
    assert_eq!(render_ir(bytes.len()), Status::Ok);
    STATE.with_borrow(|state| {
        assert_eq!(
            state.frame.as_ref().map(|f| f.hash.as_str()),
            golden["hash"].as_str()
        );
    });
    upload(HELLO);
    assert_eq!(render_ir(HELLO.len() + 1), Status::InputBounds);
    assert_empty_frame();
    assert_eq!(render_ir(HELLO.len()), Status::Ok);
    assert_eq!(alloc_input(INPUT_LIMIT + 1), Status::InputLimit);
    assert!(input_ptr().is_null());
    assert_empty_frame();
    Ok(())
}

#[test]
fn malformed_and_random_prefixes_return_statuses() {
    assert_eq!(alloc_input(0), Status::Ok);
    assert_eq!(render_ir(0), Status::InvalidInput);
    let mut seed = 0x41ab_7829_u32;
    for len in 1..=256 {
        let mut bytes = vec![0; len];
        for byte in &mut bytes {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            *byte = seed.to_be_bytes()[0];
        }
        upload(&bytes);
        assert_eq!(render_ir(len), Status::InvalidInput);
        assert_empty_frame();
    }
}
