//! Scripted physical resize and scale events at the production window seam.
use super::*;

#[derive(Default)]
struct ScriptedSurface {
    configured: Vec<(u32, u32)>,
    presented: Vec<serde_json::Value>,
    layout: Option<Layout>,
}

impl ResizeSurface for ScriptedSurface {
    fn max_dimension(&self) -> u32 {
        1024
    }
    fn set_layout(&mut self, layout: Layout) {
        self.layout = Some(layout);
    }
    fn configure(&mut self, layout: Layout) -> Result<(), Failure> {
        self.configured.push((layout.width, layout.height));
        Ok(())
    }
    fn present_resize(&mut self) -> Result<(), Failure> {
        let layout = self.layout.ok_or_else(|| fault("no current layout"))?;
        assert_eq!(self.configured.last(), Some(&(layout.width, layout.height)));
        self.presented.push(
            layout.receipt(&serde_json::json!({"adapter":"test-adapter","presentMode":"Fifo"})),
        );
        Ok(())
    }
}

fn geometry(w: u32, h: u32, scale: f64) -> Layout {
    Layout::new(PhysicalSize::new(w, h), scale, (4, 3), (8, 16))
}

#[test]
fn resize_and_scale_present_immediately_with_physical_facts() -> Result<(), Failure> {
    let mut target = ScriptedSurface::default();
    for (w, h, scale, visible) in [
        (35, 51, 1.0, (32, 48)),
        (70, 102, 2.0, (32, 48)),
        (13, 31, 2.0, (8, 16)),
        (3, 8, 1.0, (0, 0)),
    ] {
        let count = target.presented.len();
        resize_surface(&mut target, geometry(w, h, scale))?;
        assert_eq!(target.presented.len(), count + 1);
        let receipt = &target.presented[count];
        assert_eq!(receipt["surfaceWidthPx"], w);
        assert_eq!(receipt["surfaceHeightPx"], h);
        assert_eq!(receipt["scaleFactor"], scale);
        assert_eq!(receipt["visibleGridWidthPx"], visible.0);
        assert_eq!(receipt["visibleGridHeightPx"], visible.1);
        assert_eq!(receipt["adapter"], "test-adapter");
        assert_eq!(receipt["presentMode"], "Fifo");
    }
    let count = target.presented.len();
    for (w, h) in [(0, 24), (10, 0), (0, 0)] {
        resize_surface(&mut target, geometry(w, h, 2.0))?;
        assert_eq!(target.configured.len(), count);
        assert_eq!(target.presented.len(), count);
    }
    resize_surface(&mut target, geometry(32, 48, 1.0))?;
    assert_eq!(target.presented.len(), count + 1);
    Ok(())
}

#[test]
fn seeded_200_changes_keep_whole_cells_at_both_scales() -> Result<(), Failure> {
    let mut seed = 31_u32;
    let mut next = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 16) % 100
    };
    let mut target = ScriptedSurface::default();
    for i in 0..200 {
        let (w, h) = (next(), next());
        let scale = if i % 2 == 0 { 1.0 } else { 2.0 };
        let layout = geometry(w, h, scale);
        let before = target.presented.len();
        resize_surface(&mut target, layout)?;
        assert_eq!(target.presented.len() - before, usize::from(w > 0 && h > 0));
        assert_eq!(layout.visible, (w.min(32) / 8 * 8, h.min(48) / 16 * 16));
    }
    Ok(())
}

#[test]
fn dpi_notifications_wait_for_committed_size_or_request_a_redraw() {
    let mut pending = None;
    let old = PhysicalSize::new(35, 51);
    let new = PhysicalSize::new(70, 102);
    let action = next_action(Change::Scale(2.0), &mut pending, || old, || 1.0);
    assert_eq!(action, Action::RequestRedraw);
    assert_eq!(
        next_action(Change::Resize(new), &mut pending, || old, || 1.0),
        Action::Resize(new, 2.0)
    );
    assert_eq!(
        next_action(Change::Redraw, &mut pending, || new, || 2.0),
        Action::Present
    );
    assert_eq!(
        next_action(Change::Scale(1.0), &mut pending, || new, || 2.0),
        Action::RequestRedraw
    );
    // No native resize: our requested redraw observes the unchanged physical size.
    assert_eq!(
        next_action(Change::Redraw, &mut pending, || new, || 1.0),
        Action::Resize(new, 1.0)
    );
}

#[test]
fn unsupported_sizes_and_hidden_redraws_skip_acquisition_and_recover() -> Result<(), Failure> {
    let mut surface = ScriptedSurface::default();
    let limit = surface.max_dimension();
    for (w, h) in [(0, 96), (96, 0), (limit + 1, 96), (96, limit + 1)] {
        let layout = geometry(w, h, 2.0);
        resize_surface(&mut surface, layout)?;
        assert!(!layout.may_acquire(limit, false, None));
    }
    assert!(surface.configured.is_empty() && surface.presented.is_empty());
    let valid = geometry(limit, 96, 2.0);
    assert!(!valid.may_acquire(limit, true, None));
    assert!(!valid.may_acquire(limit, false, Some(true)));
    assert!(valid.may_acquire(limit, false, Some(false)));
    resize_surface(&mut surface, valid)?;
    assert_eq!(surface.presented.len(), 1);
    Ok(())
}
