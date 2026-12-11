//! Real-device test of the exact offscreen digest and display attachment bytes.

use super::{Scene, display::Transfer};
use geordi_bijou_shadergen::sha256_hex;
use geordi_bijou_wgpu_proof::{
    DEFAULT_BG, padded_bytes_per_row, render_on_device, strip_row_padding,
};
use std::{error::Error, path::Path, sync::mpsc};
use wgpu::{Device, Queue, Texture, TextureFormat};

type TestResult = Result<(), Box<dyn Error>>;

fn read_attachment(
    device: &Device,
    queue: &Queue,
    texture: &Texture,
) -> Result<Vec<u8>, Box<dyn Error>> {
    let size = texture.size();
    let row = padded_bytes_per_row(size.width);
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: u64::from(row) * u64::from(size.height),
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(row),
                rows_per_image: Some(size.height),
            },
        },
        size,
    );
    let _submission = queue.submit(Some(encoder.finish()));
    let (send, recv) = mpsc::channel();
    buffer.map_async(wgpu::MapMode::Read, .., move |status| {
        let _sent = send.send(status);
    });
    device.poll(wgpu::PollType::wait_indefinitely())?;
    recv.try_recv()??;
    let bytes = strip_row_padding(&buffer.get_mapped_range(..), size.width, size.height)?;
    buffer.unmap();
    Ok(bytes)
}

fn read_rgba(device: &Device, queue: &Queue, texture: &Texture) -> Result<Vec<u8>, Box<dyn Error>> {
    let mut bytes = read_attachment(device, queue, texture)?;
    if matches!(
        texture.format(),
        TextureFormat::Bgra8Unorm | TextureFormat::Bgra8UnormSrgb
    ) {
        for pixel in bytes.chunks_exact_mut(4) {
            pixel.swap(0, 2);
        }
    }
    Ok(bytes)
}

#[test]
#[ignore = "requires a real wgpu adapter"]
fn paint_golden_and_display_bytes_match_on_unorm_and_srgb() -> TestResult {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let scene = Scene::load(
        &root,
        &root.join("fixtures/bijou-gpu/width1-paint.packed-bijou-cells.json"),
        Some((67, 117)),
    )?;
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter =
        pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions::default()))?;
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default()))?;
    let (source, rgba) = render_on_device(
        &device,
        &queue,
        &scene.shader,
        &scene.prepared,
        &scene.pack,
        &scene.frame,
    )?;
    assert_eq!(
        sha256_hex(&rgba),
        "2094e5febfba192401e795e1bb2e6c26bdb20e9b71ffbc51167fd49c2d21367c"
    );
    let [red, green, blue] = DEFAULT_BG;
    let margin = [red, green, blue, 255];
    let mut expected = Vec::new();
    for row in rgba.chunks_exact(67 * 4) {
        expected.extend_from_slice(row);
        expected.extend(margin);
    }
    for _ in 0..68 {
        expected.extend(margin);
    }
    for format in [
        TextureFormat::Rgba8Unorm,
        TextureFormat::Bgra8Unorm,
        TextureFormat::Rgba8UnormSrgb,
        TextureFormat::Bgra8UnormSrgb,
    ] {
        let dest = device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width: 68,
                height: 118,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let transfer = Transfer::new(&device, format, &source);
        transfer.draw(
            &device,
            &queue,
            &dest.create_view(&wgpu::TextureViewDescriptor::default()),
            (
                scene.frame.width_cells * scene.frame.cell_px_w,
                scene.frame.height_cells * scene.frame.cell_px_h,
            ),
        );
        assert_eq!(
            sha256_hex(&read_rgba(&device, &queue, &dest)?),
            sha256_hex(&expected),
            "{format:?}"
        );
        // Keep one complete glyph cell. Check actual pixels inside and outside
        // the clip, including the color transfer on sRGB swapchain formats.
        transfer.draw(
            &device,
            &queue,
            &dest.create_view(&wgpu::TextureViewDescriptor::default()),
            (8, 16),
        );
        let clipped = read_rgba(&device, &queue, &dest)?;
        for (i, pixel) in clipped.chunks_exact(4).enumerate() {
            let (x, y) = (i % 68, i / 68);
            let expected_pixel = if x < 8 && y < 16 {
                &rgba[(y * 67 + x) * 4..(y * 67 + x + 1) * 4]
            } else {
                &margin
            };
            assert_eq!(pixel, expected_pixel, "{format:?} ({x},{y})");
        }
    }
    Ok(())
}
