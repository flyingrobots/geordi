# Geordi Status

**Date**: 2026-11-08
**Version**: `0.1.0-dev`
**Work tracking**: [GitHub Issues](https://github.com/flyingrobots/geordi/issues)

This document is a stable status signpost. It intentionally avoids fixed package test counts because
those drift quickly; use CI, the current PR checks, and the commands in [`../README.md`](../README.md)
for current gate output.

## Current Position

The [render roadmap](https://github.com/flyingrobots/geordi/issues/149) tracks work toward matching
canonical RGBA8 frames for declared profiles. The existing browser and native harnesses establish
the fixture-specific claims below. The [render law](design/2026-11-render-law.md#decision)
defines the requirement for a conforming implementation.

1. Rectangle render-everywhere proof: complete.
2. Stanford bunny mesh proof: complete for shared asset identity and coarse browser/native rendering
   smoke, not pixel-identical 3D rasterization.
3. Strict positioned glyph-run text: proof complete, including CI coverage.
4. Portable Profunctor Page target: complete (PR #53).

The portable page proof consumes the canonical Keep `profunctor-page/0` fixture
without taking authority over its content or publication semantics. It emits
structural target evidence and explicit residuals; it does not claim public
prose rendering, accessibility behavior, native links, semantic HTML, or
general text.

## Strict text milestone decision

The completed strict-text profile renders positioned glyph runs. In
[#70](https://github.com/flyingrobots/geordi/issues/70), James Ross ratified
**Option C (Deterministic runtime text)** as the next strict text milestone.

| Option | What the milestone delivers | Disposition |
| --- | --- | --- |
| A. Precomputed glyph runs in the IR | Add strict text nodes to `geordi-ir/1` and specify their numeric representation. | Deferred as a future IR capability; existing glyph-run fixtures remain independently verifiable inputs and conformance fixtures. |
| B. Production text preparation | Produce runs ahead of time with pinned font and shaping provenance under `geordi-text-prep-shaping-fingerprint/1`. | Deferred as a future optimization and preparation pipeline. |
| C. Deterministic runtime text | Specify single-line layout from pinned font bytes, integer advances, and a versioned layout profile (`geordi-text-advance/1`). | **Ratified** for the next milestone. Complex shaping, kerning, bidirectional text, and richer layout follow in later versioned profiles. |

Under Option C, the [render law](design/2026-11-render-law.md) requires an
implementation-independent specification that owns the semantics. Rust serves as
the reference implementation and establishes conformance vectors for the profile.
`geordi-text-advance/1` covers single-line integer-advance layout without runtime
shaping; the active shaping and text-prep boundaries below remain in force for
`geordi-strict-positioned-glyph-run/1` and any future shaping profiles.

## Completed Capabilities

| Area | Current state |
| --- | --- |
| Compiler core | Canonical AST parse/canonicalize/validate/emit path with deterministic artifacts and diagnostics. |
| GraphQL SDL adapter | Source-located SDL extraction and typed diagnostic transport into compiler-core. |
| Core IR | `geordi-ir/1` constants, validation, numeric profile, JSON port, and feature vocabulary. |
| Runtime profile | Runtime feature support checks reject missing, malformed, unknown, or unsupported requirements. |
| Render fixture package | Shared fixture contracts, hash helpers, mesh/font/strict-text/probe-policy validators, and Node helpers. |
| GPVue fixture compiler | Constrained GPVue source can reproduce the checked-in hello-panel render fixture. |
| Browser proof harness | Browser canvas harness renders rectangle and bunny proof paths. |
| Native Rust proof harness | Rust workspace loads, validates, and renders rectangle and bunny proof paths. |
| Mesh asset proof | Stanford bunny PLY bytes are content-addressed, parsed, bounded, and exercised by browser/native gates. |
| Strict font assets | Lato font pack and failure fixtures prove content-addressed font/license boundaries. |
| Strict text manifests | TypeScript and Rust can validate strict text manifest structure, font references, line-box geometry, both canonical checked-in fixtures, and canonical fixture JSON normalization. |
| Strict text receipts | The receipt schema defines fixture, font-pack, glyph-run, line-box, semantic-text, and future glyph-evidence hash inputs; TypeScript and Rust can build canonical receipts for both strict text fixtures. |
| Strict text outline evidence | The first `geordi-glyph-evidence-pack/1` schema and two fixture-local `outlinePaths` evidence files are committed, canonicalized, covered by glyph-id smoke tests, parsed by TypeScript/Rust DTO APIs, and guarded by command-shape, missing-glyph, unknown-glyph, line-box containment, and unsupported-paint failure fixtures. |
| Browser strict text renderer | Browser harness code can load a strict text fixture/evidence/font-pack asset set, validate font references, render parsed outline evidence into Canvas path geometry without calling Canvas text APIs, disclose the strict text metadata contract in the browser UI, pass Playwright nonblank/text-API/coarse-probe smoke, and document the `Text` panel's exact claim boundary. |
| Native strict text renderer | Rust renderer code can validate a strict text fixture/evidence pair, lower fixed 26.6 outline evidence into software path segments, fill nonzero outline geometry into the shared RGBA8 buffer, and report native strict text renderer metadata. The native harness has `--strict-text-smoke` for offscreen fixture/evidence/font validation, rendering, browser-aligned metadata reporting, nonblank visible-text smoke, named coarse pixel probes, and documented native claim boundaries without opening a window. |
| Strict text parity | Browser and native strict text reports now compare exact fixture/font/glyph-run/line-box/evidence/profile/count/semantic metadata before any pixel parity claim, and both runtimes guard the canonical text proof with the same fixture-local fill/transparent probe policy and evidence-derived allowed nonblank bounds. |
| Text-prep tooling | `@flyingrobots/geordi-text-prep` provides `geordi-text-prep prepare`, validates pinned `geordi-text-prep-input/1` JSON, rejects host font lookup/fallback/multiline/bidi/variable-axis/source-drift inputs with stable diagnostics, writes deterministic `text-prep.generation-plan.geordi.json` audit data, and emits the first generated `geordi-strict-text-fixture/1` from prepared glyph-run/line-box input. |
| Line-box measurement | `readTtfMetrics` parses TTF `head`/`hhea` tables for `unitsPerEm`, `ascender`, and `descender` without external dependencies. `measureFontLineBox` converts those metrics into a `geordi-fixed-26.6/1` line box. `FONT_ASCENT_DESCENT_BASELINE_POLICY` and `SINGLE_LINE_FONT_BOUNDS_LINE_BOX_POLICY` name the measurement approach. |
| Ray-traced scene contract | Rust `geordi-ir` parses and validates `geordi-ray-traced-scene/1` with the `geordi-fixed-q32.32/1` numeric profile, verifies mesh asset hashes, computes scene and image hashes, and builds `geordi-ray-traced-render-receipt/1`; `geordi-renderer` adds ray-tracing runtime profile negotiation and a checked `RenderedImage::from_rgba8`. There is no ray tracer in Geordi and `geordi/ray-traced-3d/1` is not claimed. See [`ray-traced-scene-profile.md`](./ray-traced-scene-profile.md). |
| Bijou GPU conformance kit | `@flyingrobots/geordi-bijou-gpu` provides the `bijou-surface-gpu/1` presenter contract, a strict `packed-bijou-cells/1` width-1 validator, a checked-in paint/erase/width-2-negative fixture suite, the `geordi-bijou-gpu-receipt/1` validator, a pure-integer CPU reference rasteriser (`renderReferenceRgba`) with a bundled test glyph pack, and a Playwright browser probe harness. The kit itself renders on the CPU only; the WebGL2, WebGPU and Canvas 2D presenters and the offscreen native `wgpu` proof are checked against it. See [`bijou-gpu-conformance-kit.md`](./bijou-gpu-conformance-kit.md). |
| Bijou GPU dirty-union cell packer | `packSurfaceDamage()` in `@flyingrobots/geordi-bijou-gpu` lowers the union damage of a `(current, target)` `PackedSurface` pair into a retained `bijou-surface-gpu/1` staging buffer and reports the changed rows, with `accumulateSurfaceDamage()` for coalesced frames. It is checked against the kit's whole-grid lowering. It uploads nothing itself; the WebGL2 and WebGPU presenters call it and upload the rows it reports, and the Canvas 2D presenter composites them. Glyph slots come from an injected callback. See [`bijou-gpu-surface-damage.md`](./bijou-gpu-surface-damage.md). |
| Bijou GPU glyph atlas | `createGlyphAtlas()` in `@flyingrobots/geordi-bijou-gpu` caches width-1 glyphs by `(grapheme, bold)` in an `rgba8uint` bitmap at integer physical cell metrics, tags monochrome and colour-emoji slots, reports dirty sub-rects, and resets with a new `generation` on overflow, font arrival, or a DPR change. The core uses no host API and takes an injected rasterizer; a browser adapter supplies a 2D-canvas rasterizer and a `document.fonts` / DPR watcher. The packer accepts an atlas directly. It uploads nothing itself; the WebGL2 and WebGPU presenters upload it, and the Canvas 2D presenter reads its bitmap from CPU memory. Browser glyph pixels depend on host fonts and are checked in Chrome only for structure, not exact values. See [`bijou-gpu-glyph-atlas.md`](./bijou-gpu-glyph-atlas.md). |
| Bijou GPU Canvas 2D presenter | `createCanvas2DSurfacePresenter()` in `@flyingrobots/geordi-bijou-gpu` presents `PackedSurface` frames on a 2D canvas with no WebGL or WebGPU. It packs with `packSurfaceDamage()` and reads glyphs from a `GlyphAtlas`. Changed cells are composited with the pure-integer blend law into a retained `ImageData` and blitted with one `putImageData` per horizontal run. Its `geordi-canvas2d/1` `software-probed` receipt hashes the canvas readback, which equals the CPU oracle's frame hash on the conformance fixtures. Pixels are checked in Chrome only; no timing is measured. See [`bijou-gpu-canvas2d-presenter.md`](./bijou-gpu-canvas2d-presenter.md). |
| Bijou GPU shader | `packages/bijou-gpu/shaders/bijou-surface.wgsl` is the canonical `bijou-surface-gpu/1` shader, assembled from pinned Bunny WGSL helpers and the procedural glyph table. `geordi-bijou-shadergen` validates it with `naga 29.0.4`, generates checked-in GLSL ES 3.00 stages and an implementation manifest, and has a `--check` drift gate. Tests execute the translated GLSL in WebGL2 against the Bunny vector fixtures, an Option E4 reference model and the CPU reference oracle. The WebGL2 presenter executes the generated GLSL; the WebGPU presenter executes the WGSL verbatim, and the offscreen native `wgpu` proof executes it unchanged. The package publishes the manifest and the generated artifacts in `shaders/` and serves them to the presenters through a `ShaderSourcePort`, with bundled WebGL2 and WebGPU adapters and a Node file adapter; a drift gate keeps the bundled copies equal to the files. See [`bijou-gpu-shaders.md`](./bijou-gpu-shaders.md). |
| Bijou GPU WebGL2 presenter | `createWebGL2SurfacePresenter()` in `@flyingrobots/geordi-bijou-gpu` executes the checked-in generated GLSL ES 3.00 unmodified, from its bundled shader source unless the host passes another `ShaderSourcePort`, uploads `RGBA32UI` cell row spans from the packer and `RGBA8UI` atlas sub-rects, draws one fullscreen triangle into an `RGBA8UI` canonical target and a second display triangle onto the canvas, recovers from WebGL context loss from its retained staging buffer, and emits validated receipts. In Chrome its frames equal the CPU oracle bit for bit on SwiftShader (`software-probed`) and, in a local run, on Apple Metal (`gpu-probed`). Nothing mounts it in an application yet. See [`bijou-gpu-webgl2-presenter.md`](./bijou-gpu-webgl2-presenter.md). |
| Bijou GPU native `wgpu` proof | `geordi-bijou-wgpu-proof` validates one `packed-bijou-cells/1` file in Rust before any GPU call, prepares the `rgba32uint` cell record, and renders it offscreen with `wgpu 29.0.4` and the manifest's `bijou-surface.wgsl` into an `rgba8uint` target. It strips the 256-byte row padding, hashes tight RGBA8, and writes a `geordi-bijou-gpu-receipt/1` receipt that the kit's validator accepts. Checked-in `gpu-probed` receipts from one Apple M5 (Metal, integrated GPU) match the CPU oracle frame hashes exactly for the paint, erase and Bijou RE-036 frames. CI has no adapter and records a typed `capability-refused` result, not a pass. It opens no window and presents CPU-authored cells only. See [`bijou-gpu-native-wgpu.md`](./bijou-gpu-native-wgpu.md). |
| Bijou GPU WebGPU presenter | `createWebGPUSurfacePresenter()` in `@flyingrobots/geordi-bijou-gpu` runs `bijou-surface.wgsl` verbatim from its bundled shader source unless the host passes another `ShaderSourcePort`, checked against the shader manifest digest, into an `rgba8uint` target and shows it through a separate non-sRGB display pass. It uploads the packer's dirty row spans and the atlas with `queue.writeTexture`, reads frames back with `copyTextureToBuffer` into probed receipts, refuses a missing backend with `BackendUnavailableError` and reports shader and pipeline errors as `RendererFaultError`, and recovers from `device.lost` from the retained staging buffer. Browser probes read back frames bit-identical to the CPU reference oracle in Chrome on Apple Metal (`gpu-probed`) and SwiftShader on the same Mac (`software-probed`); hosted Linux CI exposes no WebGPU adapter and skips them as `capability-refused`. See [`bijou-gpu-webgpu-presenter.md`](./bijou-gpu-webgpu-presenter.md). |
| Profunctor Page target | `@flyingrobots/geordi-profunctor-page` validates the canonical Keep artifact family and emits deterministic resolved-rectangle IR, a target map, a byte-binding receipt, and a structural SVG witness with explicit residuals and nonclaims. |

## Portable Page Target Rules

The portable page target is a structural page target proof, not general page
or text support. Open work is tracked in GitHub Issues.

Its rules:

- the website remains page and prose authority;
- Geordi owns target geometry, render identities, mappings, receipts, and
  structural preview evidence;
- upstream HTML claims are not inherited;
- every visible semantic node receives one unique structural render node;
- unsupported semantic capabilities become explicit residuals;
- the proof uses no CSS text, platform text, host font lookup, or runtime
  shaping; and
- `geordi-ir/1` and its numeric profile remain unchanged.

## Active Architecture Corrections

| Correction | Policy |
| --- | --- |
| Shared DTO drift | Serialized TypeScript/Rust contract DTOs must be generated from one Wesley common schema. |
| Runtime boundary | TypeScript remains native at browser, Node, tooling, and fixture-authoring edges. Rust remains native at the renderer and CLI core. WASM is reserved for hard deterministic kernels. |
| Shaping boundary | Compliant browser/native renderers do not shape strings. Future shaping enters through a pinned text-prep CLI, preferably with a Rust-native core; WASM is optional only after the hard kernel is justified. Any generated shaped artifact must carry a complete `geordi-text-prep-shaping-fingerprint/1` record before it can claim Geordi-owned shaping provenance. |
| Shaping spike boundary | Exploratory shaping output must use `geordi-text-shaping-spike-noncompliant/1`, declare `mayFeedStrictRenderer: false`, and stay out of browser/native strict smoke gates. |
| Text-prep boundary | `geordi-text-prep-boundary/1` keeps source strings, shaping, line metrics, and evidence generation in compiler/tooling space; renderers consume prepared strict artifacts only. |
| Generated shaped output | `geordi-text-prep-generated-output/1` defines the text-prep output bundle manifest tying source hash, font identity, shaping fingerprint, generated strict fixture, evidence pack, and receipt hashes together for audit/comparison tooling. |
| Text-prep CLI | The CLI emits a deterministic generation plan and the first generated strict fixture from pinned prepared data. `geordi-text-prep compare` and `pnpm test:render-everywhere:strict-text-generated` now fail on regenerated byte drift. |
| Receipt shaping provenance | Strict text fixture receipts now accept either `precomputed-fixture/1` or `geordi-text-prep-shaping-fingerprint/1`; the fingerprinted profile requires `shapingFingerprintHash`, while precomputed receipts must omit it. |
| Receipt glyph-run checksum | TypeScript and Rust receipt builders prove the generated strict text fixture's canonical `glyphRuns` fragment hashes to `sha256:7b7551d5d6698fa00854b98aa15eef22436974163e60861d5454b725a4d2f472`. |
| Receipt line-box checksum | TypeScript and Rust receipt builders prove the generated strict text fixture's canonical `lineBoxes` fragment hashes to `sha256:6d0b4e63bd04bd33e7213240a173f86fb478f23fa4cd505514c0b8af425f1e10`. |
| No-fallback validator | Text-prep input requires `shaping.fallbackPolicy: "no-fallback/1"`, carries that policy into the generation plan, and rejects fallback-chain keys by presence under `font` or `shaping`, including empty arrays. |
| Fallback-chain rejection fixture | `fixtures/render-everywhere/strict-text/failures/fallback-chain.text-prep.input.geordi.json` proves fallback-chain text-prep inputs remain rejected with `GEORDI_TEXT_PREP_FALLBACK_REQUIRED`. |
| Multiline rejection fixture | `fixtures/render-everywhere/strict-text/failures/multiline.text-prep.input.geordi.json` proves multiline source text remains rejected with `GEORDI_TEXT_PREP_UNSUPPORTED_MULTILINE`. |
| Bidi and complex-script rejection fixtures | `fixtures/render-everywhere/strict-text/failures/bidi-rtl.text-prep.input.geordi.json` and `fixtures/render-everywhere/strict-text/failures/complex-script.text-prep.input.geordi.json` prove RTL direction and non-Latin script metadata remain rejected with `GEORDI_TEXT_PREP_UNSUPPORTED_BIDI`. |
| Variable-axis rejection fixture | `fixtures/render-everywhere/strict-text/failures/variable-axis.text-prep.input.geordi.json` proves non-empty variation-axis text-prep input remains rejected with `GEORDI_TEXT_PREP_UNSUPPORTED_VARIABLE_AXES`. |
| TTF line-box measurement | `readTtfMetrics` reads TTF `head`/`hhea` tables directly; `measureFontLineBox` derives `geordi-fixed-26.6/1` line box from font ascent/descent; `FONT_ASCENT_DESCENT_BASELINE_POLICY` and `SINGLE_LINE_FONT_BOUNDS_LINE_BOX_POLICY` name the measured-geometry path. |
| Cross-runtime validation | Use stable diagnostic identities and shared conformance fixtures. Do not compare prose error text as contract data. |
| Strict text rendering evidence | First visible text proof uses fixture-local `outlinePaths` evidence, fixed 26.6 glyph-origin local commands, fill-only monochrome geometry, and metadata-first parity. S052 defines the schema; S053 commits evidence data; S054/S055 add independent parsers; S056 hardens command validation; S057-S069 add browser/native render, probe, metadata, and bounds gates; S070-S073 add missing/unknown glyph, line-box containment, and unsupported-paint rejection; S074-S075 align browser/native demo documentation. |

Primary docs:

- [`design/2026-05-wesley-common-type-generation.md`](design/2026-05-wesley-common-type-generation.md)
- [`design/2026-05-typescript-rust-wasm-boundary.md`](design/2026-05-typescript-rust-wasm-boundary.md)
- [`design/2026-05-strict-text-remaining-slices-prd-test-plan.md`](design/2026-05-strict-text-remaining-slices-prd-test-plan.md)
- [`../fixtures/render-everywhere/strict-text/outline-evidence-pack.schema.md`](../fixtures/render-everywhere/strict-text/outline-evidence-pack.schema.md)

## Current Nonclaims

Geordi does not currently claim:

- compliant general text rendering;
- `text.raw-runtime-shaping` as a compliant text path — it is the current compiler-emitted baseline
  placeholder, not the strict text contract; it relies on host font metrics and host shaping;
- platform-native text as a deterministic path;
- CSS text;
- host font fallback;
- runtime shaping in strict mode;
- pixel-identical 3D mesh rasterization;
- production WebGPU/Metal/Vulkan renderers;
- a production-grade full Geordi CLI;
- binary IR packing;
- generated common DTOs already implemented;
- a required WASM dependency for ordinary TypeScript validation.

## Gate Map

Use the narrow gate for the files changed, then run full gates before PR handoff.

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:docs
pnpm test:package-names
pnpm test:repo-sludge
pnpm test:placeholders
pnpm test:exports
git diff --check
```

Rust changes should also run:

```bash
cargo fmt --check
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```

Render-everywhere proof gates:

```bash
pnpm test:render-everywhere:gpvue
pnpm test:render-everywhere:bunny
pnpm test:render-everywhere:strict-text-generated
```

## Decision Log

| Decision | Current stance |
| --- | --- |
| Renderer contract | `geordi-ir/1` is the public renderer contract. Draw-ready scene preparation is runtime-internal unless separately versioned. |
| Numeric profile | v0 uses `geordi-finite-binary64/1` plus explicit fixed-point profiles where needed. |
| Feature profile | Artifacts declare required features; runtimes reject unsupported requirements loudly. |
| JSON boundary | Production JSON ingress and egress goes through explicit ports that reject non-finite values and canonicalize output. |
| Time | `geordi-ir/1` describes scene snapshots; animation profiles must be explicit. |
| Text | Strict positioned glyph evidence is the current proof path; broad text remains deferred. |
| WASM | Optional future kernel boundary, not the default TypeScript package implementation strategy. |
