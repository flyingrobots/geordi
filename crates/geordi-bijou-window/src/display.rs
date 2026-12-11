//! Copy the canonical integer texture's sRGB bytes to the native UNORM surface view.

#![expect(
    clippy::redundant_pub_crate,
    reason = "these binary-internal items must be visible to their parent; workspace unreachable_pub forbids public visibility"
)]

use std::borrow::Cow;
use wgpu::{Device, Queue, Texture, TextureFormat};

pub(super) struct Transfer {
    pipeline: wgpu::RenderPipeline,
    binding: wgpu::BindGroup,
    visible: wgpu::Buffer,
}

impl Transfer {
    pub(super) fn new(device: &Device, format: TextureFormat, source: &Texture) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("display byte transfer"),
            source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(include_str!("display.wgsl"))),
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("display byte transfer"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some(if format.is_srgb() { "fs_srgb" } else { "fs" }),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let visible = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("visible grid in physical pixels"),
            size: 8,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let binding = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("canonical canvas"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(
                        &source.create_view(&wgpu::TextureViewDescriptor::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: visible.as_entire_binding(),
                },
            ],
        });
        Self {
            pipeline,
            binding,
            visible,
        }
    }

    pub(super) fn draw(
        &self,
        device: &Device,
        queue: &Queue,
        view: &wgpu::TextureView,
        visible: (u32, u32),
    ) {
        let mut extent = [0; 8];
        extent[..4].copy_from_slice(&visible.0.to_le_bytes());
        extent[4..].copy_from_slice(&visible.1.to_le_bytes());
        queue.write_buffer(&self.visible, 0, &extent);
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("display transfer"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &self.binding, &[]);
            pass.draw(0..3, 0..1);
        }
        let _submission = queue.submit(Some(encoder.finish()));
    }
}
