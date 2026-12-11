//! Native surface lifecycle and whole-cell placement in physical pixels.

#![expect(
    clippy::redundant_pub_crate,
    reason = "these binary-internal items must be visible to their parent; workspace unreachable_pub forbids public visibility"
)]

use super::{Scene, display::Transfer};
use geordi_bijou_shadergen::sha256_hex;
use geordi_bijou_wgpu_proof::{ErrorCode, ProofError, render_on_device};
use std::sync::Arc;
use winit::application::ApplicationHandler;
use winit::dpi::PhysicalSize;
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, EventLoop};
use winit::window::{Window, WindowId};

#[derive(Debug)]
pub(super) struct Failure {
    pub(super) code: &'static str,
    pub(super) detail: String,
}
impl From<ProofError> for Failure {
    fn from(error: ProofError) -> Self {
        Self {
            code: error.code.as_str(),
            detail: error.to_string(),
        }
    }
}
fn display_error(error: impl Into<String>) -> Failure {
    Failure {
        code: "GEORDI_E_BIJOU_DISPLAY_UNAVAILABLE",
        detail: error.into(),
    }
}
fn fault(error: impl Into<String>) -> Failure {
    Failure {
        code: ErrorCode::RendererFault.as_str(),
        detail: error.into(),
    }
}

pub(super) fn open(scene: &Scene) -> Result<(), Failure> {
    let events = EventLoop::new().map_err(|error| display_error(error.to_string()))?;
    let mut app = App {
        scene,
        gpu: None,
        error: None,
    };
    events
        .run_app(&mut app)
        .map_err(|error| display_error(error.to_string()))?;
    app.error.map_or(Ok(()), Err)
}

struct App<'a> {
    scene: &'a Scene,
    gpu: Option<Presenter>,
    error: Option<Failure>,
}

impl ApplicationHandler for App<'_> {
    fn resumed(&mut self, events: &ActiveEventLoop) {
        if self.gpu.is_some() {
            return;
        }
        match Presenter::new(events, self.scene) {
            Ok(gpu) => {
                gpu.window.request_redraw();
                self.gpu = Some(gpu);
            }
            Err(error) => {
                self.error = Some(error);
                events.exit();
            }
        }
    }
    fn window_event(&mut self, events: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        let Some(gpu) = &mut self.gpu else {
            return;
        };
        let result = match event {
            WindowEvent::CloseRequested => {
                events.exit();
                return;
            }
            WindowEvent::RedrawRequested => gpu.handle_change(Change::Redraw),
            WindowEvent::Resized(size) => gpu.handle_change(Change::Resize(size)),
            WindowEvent::ScaleFactorChanged { scale_factor, .. } => {
                gpu.handle_change(Change::Scale(scale_factor))
            }
            WindowEvent::Occluded(hidden) => {
                gpu.occluded = hidden;
                if !hidden {
                    gpu.window.request_redraw();
                }
                return;
            }
            _ => return,
        };
        if let Err(error) = result {
            self.error = Some(error);
            events.exit();
        }
    }
}

/// Recover a lost surface by creating a new surface before configuring it. An outdated
/// surface only needs reconfiguration. One failed recovery is reported to the caller.
fn restore_surface<T>(
    already_retried: bool,
    lost: bool,
    current: &mut Option<T>,
    recreate: impl FnOnce() -> Result<T, String>,
    configure: impl FnOnce(&T) -> Result<(), Failure>,
) -> Result<(), Failure> {
    if already_retried {
        return Err(fault("surface unavailable after recovery"));
    }
    if lost {
        drop(current.take());
        let replacement = recreate().map_err(fault)?;
        configure(&replacement)?;
        *current = Some(replacement);
    } else {
        configure(current.as_ref().ok_or_else(|| fault("surface missing"))?)?;
    }
    Ok(())
}

/// Convert wgpu's scoped errors to the host diagnostic before returning a result.
fn gpu_checked<T>(device: &wgpu::Device, operation: impl FnOnce() -> T) -> Result<T, Failure> {
    let internal = device.push_error_scope(wgpu::ErrorFilter::Internal);
    let memory = device.push_error_scope(wgpu::ErrorFilter::OutOfMemory);
    let validation = device.push_error_scope(wgpu::ErrorFilter::Validation);
    let value = operation();
    let errors = [validation, memory, internal].map(|scope| pollster::block_on(scope.pop()));
    if let Some(error) = errors.into_iter().flatten().next() {
        return Err(fault(error.to_string()));
    }
    Ok(value)
}

fn configure_surface(
    surface: &wgpu::Surface<'_>,
    device: &wgpu::Device,
    config: &wgpu::SurfaceConfiguration,
) -> Result<(), Failure> {
    gpu_checked(device, || surface.configure(device, config))
}

enum Change {
    Scale(f64),
    Resize(PhysicalSize<u32>),
    Redraw,
}

#[derive(Debug, PartialEq)]
enum Action {
    RequestRedraw,
    Resize(PhysicalSize<u32>, f64),
    Present,
}

// Winit can deliver the scale notification before the platform commits its
// proposed physical size. Defer that lookup until resize or our own redraw.
fn next_action(
    change: Change,
    pending_scale: &mut Option<f64>,
    size: impl FnOnce() -> PhysicalSize<u32>,
    scale: impl FnOnce() -> f64,
) -> Action {
    match change {
        Change::Scale(factor) => {
            *pending_scale = Some(factor);
            Action::RequestRedraw
        }
        Change::Resize(size) => Action::Resize(size, pending_scale.take().unwrap_or_else(scale)),
        Change::Redraw => match pending_scale.take() {
            Some(factor) => Action::Resize(size(), factor),
            None => Action::Present,
        },
    }
}

#[derive(Clone, Copy, Debug)]
struct Layout {
    width: u32,
    height: u32,
    scale: f64,
    visible: (u32, u32),
}

impl Layout {
    const fn new(size: PhysicalSize<u32>, scale: f64, grid: (u32, u32), cell: (u32, u32)) -> Self {
        let cols = size.width / cell.0;
        let rows = size.height / cell.1;
        Self {
            width: size.width,
            height: size.height,
            scale,
            visible: (
                if cols < grid.0 { cols } else { grid.0 } * cell.0,
                if rows < grid.1 { rows } else { grid.1 } * cell.1,
            ),
        }
    }

    fn receipt(self, base: &serde_json::Value) -> serde_json::Value {
        let mut facts = base.clone();
        facts["surfaceWidthPx"] = self.width.into();
        facts["surfaceHeightPx"] = self.height.into();
        facts["scaleFactor"] = self.scale.into();
        facts["visibleGridWidthPx"] = self.visible.0.into();
        facts["visibleGridHeightPx"] = self.visible.1.into();
        facts
    }

    const fn supported(self, max_dimension: u32) -> bool {
        self.width > 0
            && self.height > 0
            && self.width <= max_dimension
            && self.height <= max_dimension
    }

    const fn may_acquire(
        self,
        max_dimension: u32,
        occluded: bool,
        minimized: Option<bool>,
    ) -> bool {
        self.supported(max_dimension) && !occluded && !matches!(minimized, Some(true))
    }
}

trait ResizeSurface {
    fn max_dimension(&self) -> u32;
    fn set_layout(&mut self, layout: Layout);
    fn configure(&mut self, layout: Layout) -> Result<(), Failure>;
    fn present_resize(&mut self) -> Result<(), Failure>;
}

fn resize_surface(target: &mut impl ResizeSurface, layout: Layout) -> Result<(), Failure> {
    target.set_layout(layout);
    if !layout.supported(target.max_dimension()) {
        return Ok(());
    }
    target.configure(layout)?;
    target.present_resize()
}

struct Presenter {
    window: Arc<Window>,
    instance: wgpu::Instance,
    surface: Option<wgpu::Surface<'static>>,
    config: wgpu::SurfaceConfiguration,
    device: wgpu::Device,
    queue: wgpu::Queue,
    transfer: Transfer,
    evidence: Option<serde_json::Value>,
    recovering: bool,
    occluded: bool,
    pending_scale: Option<f64>,
    max_dimension: u32,
    layout: Layout,
    base_evidence: serde_json::Value,
    grid: (u32, u32),
    cell: (u32, u32),
}

impl Presenter {
    fn new(events: &ActiveEventLoop, scene: &Scene) -> Result<Self, Failure> {
        #[cfg(target_os = "macos")]
        if events.available_monitors().next().is_none() {
            return Err(display_error("no monitor is available"));
        }
        let requested = PhysicalSize::new(scene.frame.canvas_px_w, scene.frame.canvas_px_h);
        let attributes = Window::default_attributes()
            .with_title("Geordi — Bijou cells")
            .with_inner_size(requested)
            .with_resizable(true);
        let window = Arc::new(
            events
                .create_window(attributes)
                .map_err(|error| display_error(error.to_string()))?,
        );
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_with_display_handle(
            Box::new(events.owned_display_handle()),
        ));
        let surface = instance
            .create_surface(window.clone())
            .map_err(|error| display_error(error.to_string()))?;
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            compatible_surface: Some(&surface),
            ..Default::default()
        }))
        .map_err(|e| Failure {
            code: ErrorCode::BackendUnavailable.as_str(),
            detail: e.to_string(),
        })?;
        let size = window.inner_size();
        let grid = (scene.frame.width_cells, scene.frame.height_cells);
        let cell = (scene.frame.cell_px_w, scene.frame.cell_px_h);
        let layout = Layout::new(size, window.scale_factor(), grid, cell);
        let caps = surface.get_capabilities(&adapter);
        let mut config = surface
            .get_default_config(&adapter, size.width.max(1), size.height.max(1))
            .ok_or_else(|| display_error("adapter cannot present to this window"))?;
        config.format = [
            wgpu::TextureFormat::Bgra8Unorm,
            wgpu::TextureFormat::Rgba8Unorm,
            wgpu::TextureFormat::Bgra8UnormSrgb,
            wgpu::TextureFormat::Rgba8UnormSrgb,
        ]
        .into_iter()
        .find(|f| caps.formats.contains(f))
        .ok_or_else(|| display_error("surface has no supported 8-bit RGBA format"))?;
        let mut limits = wgpu::Limits::downlevel_defaults();
        limits.max_texture_dimension_2d = adapter.limits().max_texture_dimension_2d;
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            required_limits: limits,
            ..Default::default()
        }))
        .map_err(|e| Failure {
            code: ErrorCode::BackendUnavailable.as_str(),
            detail: e.to_string(),
        })?;
        let (target, rgba) = render_on_device(
            &device,
            &queue,
            &scene.shader,
            &scene.prepared,
            &scene.pack,
            &scene.frame,
        )?;
        let max_dimension = device.limits().max_texture_dimension_2d;
        window.set_max_inner_size(Some(PhysicalSize::new(max_dimension, max_dimension)));
        if layout.supported(max_dimension) {
            configure_surface(&surface, &device, &config)?;
        }
        let transfer = gpu_checked(&device, || Transfer::new(&device, config.format, &target))?;
        let info = adapter.get_info();
        let base_evidence = serde_json::json!({
            "preparedBufferSha256":scene.prepared.sha256(), "frameRgbaSha256":sha256_hex(&rgba),
            "assembledWgslSha256":scene.shader.assembled_wgsl_sha256, "frameSource":"offscreen-target",
            "presentMode": format!("{:?}",config.present_mode),
            "adapter":info.name,"backend":info.backend.to_str(),
        });
        let evidence = Some(layout.receipt(&base_evidence));
        Ok(Self {
            window,
            instance,
            surface: Some(surface),
            config,
            device,
            queue,
            transfer,
            evidence,
            recovering: false,
            pending_scale: None,
            occluded: false,
            max_dimension,
            base_evidence,
            layout,
            grid,
            cell,
        })
    }
    fn handle_change(&mut self, event: Change) -> Result<(), Failure> {
        let action = next_action(
            event,
            &mut self.pending_scale,
            || self.window.inner_size(),
            || self.window.scale_factor(),
        );
        match action {
            Action::RequestRedraw => {
                self.window.request_redraw();
                Ok(())
            }
            Action::Resize(size, scale) => self.resize(size, scale),
            Action::Present => self.present(),
        }
    }

    fn resize(&mut self, size: PhysicalSize<u32>, scale: f64) -> Result<(), Failure> {
        resize_surface(self, Layout::new(size, scale, self.grid, self.cell))
    }

    fn present(&mut self) -> Result<(), Failure> {
        use wgpu::CurrentSurfaceTexture as Acquired;
        if !self.layout.may_acquire(
            self.max_dimension,
            self.occluded,
            self.window.is_minimized(),
        ) {
            return Ok(());
        }
        let surface = self
            .surface
            .as_ref()
            .ok_or_else(|| fault("surface missing"))?;
        let frame = match gpu_checked(&self.device, || surface.get_current_texture())? {
            Acquired::Success(frame) | Acquired::Suboptimal(frame) => frame,
            Acquired::Timeout => {
                self.window.request_redraw();
                return Ok(());
            }
            Acquired::Occluded => return Ok(()),
            state @ (Acquired::Lost | Acquired::Outdated) => {
                restore_surface(
                    self.recovering,
                    matches!(state, Acquired::Lost),
                    &mut self.surface,
                    || {
                        self.instance
                            .create_surface(self.window.clone())
                            .map_err(|error| error.to_string())
                    },
                    |surface| configure_surface(surface, &self.device, &self.config),
                )?;
                self.recovering = true;
                self.window.request_redraw();
                return Ok(());
            }
            Acquired::Validation => return Err(fault("surface acquisition failed validation")),
        };
        self.recovering = false;
        gpu_checked(&self.device, || {
            self.transfer.draw(
                &self.device,
                &self.queue,
                &frame
                    .texture
                    .create_view(&wgpu::TextureViewDescriptor::default()),
                self.layout.visible,
            );
        })?;
        self.window.pre_present_notify();
        submit_with_receipt(
            || gpu_checked(&self.device, || frame.present()),
            &mut self.evidence,
            |report| {
                println!("{report}");
                self.window.request_redraw();
            },
        )
    }
}

impl ResizeSurface for Presenter {
    fn max_dimension(&self) -> u32 {
        self.max_dimension
    }
    fn set_layout(&mut self, layout: Layout) {
        self.layout = layout;
        self.evidence = Some(layout.receipt(&self.base_evidence));
    }

    fn configure(&mut self, layout: Layout) -> Result<(), Failure> {
        self.config.width = layout.width;
        self.config.height = layout.height;
        configure_surface(
            self.surface
                .as_ref()
                .ok_or_else(|| fault("surface missing"))?,
            &self.device,
            &self.config,
        )
    }

    fn present_resize(&mut self) -> Result<(), Failure> {
        self.present()
    }
}

fn submit_with_receipt(
    submit: impl FnOnce() -> Result<(), Failure>,
    evidence: &mut Option<serde_json::Value>,
    emit: impl FnOnce(serde_json::Value),
) -> Result<(), Failure> {
    submit()?;
    if let Some(report) = evidence.take() {
        emit(report);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lost_surface_is_released_before_recreation() {
        use std::cell::Cell;
        struct Surface<'a>(&'a Cell<bool>);
        impl Drop for Surface<'_> {
            fn drop(&mut self) {
                self.0.set(true);
            }
        }
        let released = Cell::new(false);
        let mut surface = Some(Surface(&released));
        let mut configured = false;
        let result = restore_surface(
            false,
            true,
            &mut surface,
            || {
                assert!(released.get());
                Err("recreation failed".into())
            },
            |_| {
                configured = true;
                Ok(())
            },
        );
        assert_eq!(
            result.err().map(|e| e.code),
            Some(ErrorCode::RendererFault.as_str())
        );
        assert!(surface.is_none());
        assert!(!configured);
    }

    #[test]
    fn initial_submission_schedules_one_followup_to_observe_surface_loss() {
        let mut evidence = Some(serde_json::json!({}));
        let mut redraws = 0;
        let mut surface = Some("first");
        assert!(submit_with_receipt(|| Ok(()), &mut evidence, |_| redraws += 1).is_ok());
        assert_eq!(redraws, 1);
        // The scheduled acquisition reports Lost after a normally returning present.
        assert!(restore_surface(false, true, &mut surface, || Ok("second"), |_| Ok(())).is_ok());
        assert_eq!(surface, Some("second"));
        assert!(submit_with_receipt(|| Ok(()), &mut evidence, |_| redraws += 1).is_ok());
        assert_eq!(redraws, 1);
    }

    #[test]
    fn failed_submission_emits_only_a_failure_diagnostic() {
        let mut stdout = Vec::new();
        let mut stderr = Vec::new();
        let result = submit_with_receipt(
            || Err(fault("present failed")),
            &mut Some(serde_json::json!({})),
            |report| stdout.push(report),
        );
        let status = crate::exit_status(result, |diagnostic| stderr.push(diagnostic));
        assert_eq!(status, std::process::ExitCode::FAILURE);
        assert!(stdout.is_empty());
        assert_eq!(
            stderr,
            [
                serde_json::json!({"code":ErrorCode::RendererFault.as_str(),"message":"present failed"})
            ]
        );
    }

    #[test]
    fn recovery_rejects_an_unconfigurable_surface() {
        for lost in [false, true] {
            let mut current = Some("original");
            let result = restore_surface(
                false,
                lost,
                &mut current,
                || Ok("replacement"),
                |candidate| {
                    assert_eq!(*candidate, if lost { "replacement" } else { "original" });
                    Err(fault("configuration rejected"))
                },
            );
            assert_eq!(
                result.err().map(|error| error.code),
                Some(ErrorCode::RendererFault.as_str())
            );
            assert_eq!(current, if lost { None } else { Some("original") });
        }
    }

    #[test]
    fn loss_recreates_once_and_outdated_keeps_the_surface() {
        for (retried, lost, expected_calls, success) in [
            (false, true, 1, true),
            (false, false, 0, true),
            (true, true, 0, false),
            (true, false, 0, false),
        ] {
            let mut calls = 0;
            let result = restore_surface(
                retried,
                lost,
                &mut Some(()),
                || {
                    calls += 1;
                    Ok(())
                },
                |()| Ok(()),
            );
            assert_eq!((calls, result.is_ok()), (expected_calls, success));
            if let Err(error) = result {
                assert_eq!(error.code, ErrorCode::RendererFault.as_str());
            }
        }
    }
}

#[cfg(test)]
#[path = "resize_tests.rs"]
mod resize_tests;
