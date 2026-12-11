# Packed Bijou cells in a native window

`geordi-bijou-window` presents one validated `packed-bijou-cells/1` input. Run this command from
the repository root to display the paint fixture on the same physical canvas as the checked-in
offscreen proof:

```bash
cargo run --locked -p geordi-bijou-window -- fixtures/bijou-gpu/width1-paint.packed-bijou-cells.json --canvas 67x117
```

Close the window with its native close control to exit successfully. The grid stays at the
upper left, as specified by the canonical shader. Pixels to its right and below use the default
background, `#0D1117`. Without `--canvas` the host requests a physical canvas of at least
640 × 384, enlarged when necessary to contain the grid. An explicit canvas must contain the grid
and meet the [proof's resource limits](./bijou-gpu-native-wgpu.md). Pass `--repo-root <dir>` when
launching elsewhere. The input path is relative to the working directory.

## Rendering and evidence

Before creating an event loop, the binary uses the proof library to load the bounded input and
pinned glyph pack, validate the cells, prepare their integer records, validate the frame geometry
and verify the assembled shader identity. These stages preserve the proof's refusal codes.

The surface-compatible device runs the canonical `bijou-surface.wgsl` into an offscreen
`Rgba8Uint` texture. A single readback supplies the tight RGBA bytes for the proof hash.
The window then samples the **same GPU texture**. The display shader copies code values to the
swapchain and converts sRGB code values to linear light when the swapchain itself applies sRGB
encoding. Platform rounding of the requested window size can leave an additional margin, which
also uses the default background.

After the first successful presentation submission and each successful resize or scale-change submission, stdout reports one JSON object with the prepared-buffer and
offscreen-frame SHA-256 digests, shader digest, adapter name, backend, physical surface dimensions,
display scale factor, present mode and visible grid extent in physical pixels. Submission confirms that wgpu accepted the presentation request. Physical display of the frame is unobserved. The hash source is `offscreen-target`. On the fixture above:

| Field | SHA-256 |
| --- | --- |
| `preparedBufferSha256` | `277e96bb097114358e1bda28f2a7db483032be5e35a600ef9667951c72cd38e1` |
| `frameRgbaSha256` | `2094e5febfba192401e795e1bb2e6c26bdb20e9b71ffbc51167fd49c2d21367c` |

The first receipt records a presentation submission that returned without a scoped GPU error. The host requests one follow-up redraw so the next acquisition can detect a lost or outdated surface. Desktop composition is outside the receipt boundary.

The window can resize. For a supported physical size, the resize handler configures the
surface and immediately attempts presentation. A timeout, lost or outdated surface schedules
a retry. Only a successful submission emits a receipt. A scale change schedules a redraw. A paired native resize supplies the new physical size.
If the size stays unchanged, the scheduled redraw reads the committed inner size and applies
the new scale factor.
The cell width and height remain the glyph pack's physical pixel dimensions at every
scale. The visible column count is the lesser of the file width and the surface width
divided by the cell width, rounded down. Apply the same rule to rows. The grid remains at
the upper left. The shader copies visible cell pixels one-to-one and paints the rest
of the surface with the canonical background. A surface smaller than one cell shows only
background. A zero width or height suspends configuration and presentation until both
dimensions are positive. The host constrains the window to the device texture limit and
waits through any transient oversized event. Minimized and occluded windows skip acquisition.

The receipt fields `surfaceWidthPx`, `surfaceHeightPx`, `visibleGridWidthPx`,
`visibleGridHeightPx`, `scaleFactor`, `adapter`, and `presentMode` describe the
submitted window frame. The file's grid and offscreen proof digest stay constant through
these placement changes.

An outdated surface is reconfigured;
a lost surface is recreated before configuration. A repeated failure during that recovery exits
with `GEORDI_E_BIJOU_RENDERER_FAULT`. If the display cannot open, stderr reports
`GEORDI_E_BIJOU_DISPLAY_UNAVAILABLE` and the process exits 1. See the
[window test plan](./bijou-gpu-native-window-test-plan.md) for the automated and live checks.
