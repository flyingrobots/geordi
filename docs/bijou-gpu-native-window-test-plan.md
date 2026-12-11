# Packed Bijou window test plan

Run the [native host](./bijou-gpu-native-window.md) tests with:

```bash
cargo test --locked -p geordi-bijou-window
cargo test --locked -p geordi-bijou-window -- --include-ignored
```

The second command requires a working GPU or software adapter. The Linux headless check runs in
the first command, clearing the display environment for its child process.

| Requirement | Test or witness |
| --- | --- |
| Prepared bytes equal the checked-in paint receipt | `prepared_bytes_match_the_offscreen_proof` |
| Invalid inputs retain the proof code before display access | `wide_cells_are_refused_before_opening_the_display` and process test `bad_input_precedes_display_access`; the remaining [proof intake tests](./bijou-gpu-native-wgpu-test-plan.md#intake) exercise the shared validator |
| Headless Linux refuses and exits 1 with empty stdout | `no_display_is_a_typed_refusal` |
| Lost and outdated surfaces take the correct recovery path once | `loss_recreates_once_and_outdated_keeps_the_surface` |
| A rejected configuration reports a renderer fault. An outdated surface stays in its slot. A lost surface is released before recreation and the slot stays empty if recovery fails | `recovery_rejects_an_unconfigurable_surface` and `lost_surface_is_released_before_recreation` |
| Canonical frame matches the 67 × 117 paint golden | `paint_golden_and_display_bytes_match_on_unorm_and_srgb` (adapter) |
| Display transfer retains every color and fills the extra row and column with the background | Same adapter test, on RGBA and BGRA targets with both UNORM and sRGB encoding |
| Resize and scale events configure and present at physical size, report current facts, clip to whole cells and suspend at zero area | `resize_and_scale_present_immediately_with_physical_facts` |
| DPI events that precede a physical resize or arrive alone | `dpi_notifications_wait_for_committed_size_or_request_a_redraw` |
| Zero and oversized dimensions suspend configuration, hidden windows skip acquisition, and supported sizes recover | `unsupported_sizes_and_hidden_redraws_skip_acquisition_and_recover` |
| Two hundred seeded size and scale changes retain whole-cell placement | `seeded_200_changes_keep_whole_cells_at_both_scales` |
| Whole-cell clipping retains source pixels inside one cell and paints background elsewhere | `paint_golden_and_display_bytes_match_on_unorm_and_srgb`, on a real adapter with four surface formats |
| A native window presents and exits 0 on close | Run the [fixture command](./bijou-gpu-native-window.md), check its two hashes, then press the native close control and inspect the exit status |

The live check on Apple M1 Pro / Metal produced both fixture hashes, reported a 68 × 118 physical
surface at scale 2, and exited 0 when the window's accessibility close button was pressed.
The attachment test independently compared the displayed color bytes on all four formats. The
desktop compositor may apply its own color management after presentation.

For a live resize check, resize the fixture window twice. Confirm each new physical size,
scale factor, visible grid extent and present mode on stdout. Close the window and check
exit status 0. The scale-1 and scale-2 transition is checked at the scripted event seam.
