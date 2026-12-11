# Browser Render-Everywhere Harness

This Vite example is the browser side of the Geordi render-everywhere proof.

It loads the shared fixture manifest from:

```text
fixtures/render-everywhere/hello-panel/fixture.json
```

It loads the shared Geordi IR artifact from:

```text
fixtures/render-everywhere/hello-panel/scene.geordi.json
```

The same fixture also contains constrained GPVue source at:

```text
fixtures/render-everywhere/hello-panel/source.gpvue
```

The harness parses and validates the fixture through the shared TypeScript fixture package, parses
the scene through the core JSON port, then renders the artifact into a browser canvas.

The same browser harness also loads the Stanford bunny mesh asset from:

```text
fixtures/render-everywhere/assets/stanford-bunny
```

The bunny path validates the checked-in mesh manifest, parses the checked-in PLY bytes, computes
fixed-rate playback frames, and draws the mesh as a rotating Canvas 2D wireframe.

The browser startup path also preflights the committed unsupported strict text fixture:

```text
fixtures/render-everywhere/strict-text/failures/unsupported-runtime-shaping.strict-text.geordi.json
```

That preflight uses the shared TypeScript strict text validator and must reject the fixture before
any browser drawing path treats it as compliant.

The same page now loads the canonical strict positioned glyph-run fixture and its first outline
evidence pack:

```text
fixtures/render-everywhere/strict-text/geordi.strict-text.geordi.json
fixtures/render-everywhere/strict-text/geordi.outline-evidence.geordi.json
fixtures/render-everywhere/strict-text/geordi.probe-policy.geordi.json
```

The text path validates the strict text fixture, validates the referenced font-pack manifest, rejects
unresolved font references, validates the outline evidence pack, and renders glyph outlines with the shared integer WebAssembly rasterizer. Its metadata disclosure shows fixture, font-pack, glyph-run, line-box, evidence,
profile, position-encoding, renderer, and semantic-text non-rendering fields. It does not use
semantic strings, platform text APIs, host fonts, fallback, wrapping, or runtime shaping to produce
pixels.

## Rectangle frame parity

The rectangle demo streams the standalone raster WebAssembly module. The renderer receives the
fixture's original IR bytes. Its returned straight RGBA8 bytes feed both the canonical frame hash
and the canvas `putImageData` call. Chromium, Firefox and WebKit compare `data-frame-hash`
with the shared manifest. Chromium also checks the displayed canvas against the fixture probes and
verifies the user-visible module-loading failure.

## Commands

Run the interactive browser harness:

```bash
pnpm --filter @flyingrobots/geordi-example-browser-render-everywhere dev
```

Run unit tests:

```bash
pnpm --filter @flyingrobots/geordi-example-browser-render-everywhere test
```

Install the Playwright engines for the workspace, then run the browser gate. The Chromium project
runs the full suite. Firefox and WebKit select the tagged `@frame-hash` test. CI runs all three
on Linux. The WebKit project allows 60 seconds for its test.

```bash
pnpm --filter @flyingrobots/geordi-example-browser-render-everywhere exec playwright install chromium firefox webkit
pnpm --filter @flyingrobots/geordi-example-browser-render-everywhere test:browser
```

The Playwright gate compiles `source.gpvue` and routes the page's `fixture.json` and
`scene.geordi.json` requests to the emitted manifest and scene artifact. It also switches to the
strict `Text` panel, samples the strict text canvas using the fixture-local probe policy, verifies
the rendered nonblank bounds stay inside the evidence-derived allowed bounds, and fails if the
browser calls Canvas text APIs or `FontFace` while producing the strict text proof. When
`GEORDI_RENDER_EVERYWHERE_COMPILED_MANIFEST` and `GEORDI_RENDER_EVERYWHERE_COMPILED_SCENE` are set,
the gate uses those files instead; this is how the root render-everywhere smoke shares one temporary
fixture directory with the native Rust harness.

## Strict Text Browser Demo

The `Text` panel is the browser proof for `geordi-strict-positioned-glyph-run/1`. It is not part of
`geordi-ir/1` yet. It loads this fixture-local bundle:

```text
fixtures/render-everywhere/strict-text/geordi.strict-text.geordi.json
fixtures/render-everywhere/strict-text/geordi.outline-evidence.geordi.json
fixtures/render-everywhere/strict-text/geordi.probe-policy.geordi.json
fixtures/render-everywhere/assets/fonts/font-pack.geordi.json
```

Startup validates the strict text fixture, font-pack bytes, font references, outline evidence
shape, outline command state, fixture-to-evidence glyph coverage, line-box containment, and fill-only
paint scope before drawing. Valid input renders from committed outline evidence in WebAssembly. The harness hashes the straight RGBA8 frame before uploading it to the canvas. Open `/?textFixture=text-0123` to inspect the second strict-text fixture. The default is GEORDI. Each text report includes its canonical frame hash.

The browser demo must not call:

- `CanvasRenderingContext2D.fillText`;
- `CanvasRenderingContext2D.strokeText`;
- `CanvasRenderingContext2D.measureText`;
- `FontFace`;
- host font lookup or fallback APIs.

Expected `Text metadata` fields include:

| Field | Expected value or source |
| --- | --- |
| Renderer | `browser-wasm-outline-glyphs` |
| Fixture id | `render-everywhere:strict-text:geordi` |
| Text profile | `geordi-strict-positioned-glyph-run/1` |
| Position encoding | `geordi-fixed-26.6/1` |
| Evidence kind | `outlinePaths` |
| Glyph count | `6` |
| Draw glyph count | `6` |
| Semantic text | `semanticTextAffectsPixels=false` |

The browser gate checks visibility, exact metadata fields, named probe-policy samples, nonblank
bounds containment, and browser text API spies. It treats these as hard failures:

| Failure family | Diagnostic surface |
| --- | --- |
| Missing glyph evidence | `GEORDI_TEXT_EVIDENCE_MISSING_GLYPH` |
| Unreferenced glyph evidence | `GEORDI_TEXT_EVIDENCE_UNKNOWN_GLYPH` |
| Outline outside line box | `GEORDI_TEXT_EVIDENCE_OUTSIDE_LINE_BOX` |
| Unsupported evidence paint | `GEORDI_TEXT_EVIDENCE_UNSUPPORTED_PAINT` |
| Unsupported fixture text paint | strict text feature rejection before drawing |
| Canvas text or font API call | `BrowserGateStrictTextSmokeError` with recorded calls |

Current browser text nonclaims:

- no CSS text;
- no platform-native text rendering;
- no host font fallback;
- no runtime shaping, kerning, ligatures, glyph substitution, wrapping, bidi, or complex scripts;
- no variable font axes;
- no full antialiasing parity with native;
- no broad `shape.text` support inside `geordi-ir/1`.

Run typecheck, lint, and build:

```bash
pnpm --filter @flyingrobots/geordi-example-browser-render-everywhere typecheck
pnpm --filter @flyingrobots/geordi-example-browser-render-everywhere lint
pnpm --filter @flyingrobots/geordi-example-browser-render-everywhere build
```

The browser unit and Playwright gates also exercise sampled bunny frames. The interactive page uses
host time for smooth presentation; the tests use fixed frame indices so assertions remain
deterministic.

## Expected Page

The page should show:

- `Geordi Render Everywhere`
- a `Rectangles` / `Bunny` / `Text` scene switcher
- the `Bunny` scene selected by default
- the Stanford bunny drawn as a rotating wireframe mesh in the visible canvas
- a collapsed `Bunny metadata` disclosure containing the wireframe renderer name, frame report,
  transform profile, mesh counts, and Stanford bunny asset hash
- a collapsed `Rectangle metadata` disclosure after switching to `Rectangles`
- the rectangle-only panel fixture after switching to `Rectangles`
- rectangle metadata including `geordi-raster-wasm`, `render-everywhere:hello-panel`, the fixture
  artifact hash, `geordi-ir/1`, `geordi-finite-binary64/1`, and
  `geordi/core/1, layout.resolved, shape.rect, paint.solid`
- the strict positioned glyph-run text canvas after switching to `Text`
- a collapsed `Text metadata` disclosure containing `browser-wasm-outline-glyphs`, fixture hash,
  font-pack hash, glyph-run hash, line-box hash, evidence hash, `geordi-fixed-26.6/1`,
  `geordi-strict-positioned-glyph-run/1`, and `semanticTextAffectsPixels=false`

## Boundaries

This harness does not define its own scene. It consumes the same checked-in artifact as the native
Rust harness.

The GPVue source is a compiler input, not a browser runtime input. The interactive browser harness
renders the checked-in `scene.geordi.json` artifact directly. The root
`pnpm test:render-everywhere:gpvue` smoke command compiles GPVue into a temporary fixture directory,
then routes this browser gate to the emitted manifest and scene artifact.

The rectangle demo presents the WebAssembly framebuffer with Canvas 2D. Its Chromium gate checks
both the original frame bytes and the pixels displayed by the canvas.

General text rendering is intentionally excluded from this deterministic browser/native proof. The
browser harness has one strict positioned glyph-run text mode that consumes committed outline
evidence and exposes metadata. Unsupported raw/runtime-shaped strict text fixture requirements still
fail before drawing.

The bunny mesh path does not extend the pixel-identical rectangle proof. It proves shared asset
identity, parsed mesh metadata, deterministic sampled-frame metadata, and coarse nonblank drawing in
the browser canvas.

## Browser raster WASM build

Development, production build and Chromium test commands stage the module automatically. To build
only the module, run `pnpm build:wasm` from the repository root. The command builds the locked release crate, checks its byte size, and copies it to `public/geordi_raster_wasm.wasm` in this harness. Vite serves the standalone module at `/geordi_raster_wasm.wasm`. Browser tests run the build automatically. Git ignores the generated module.

The first release build with pinned Rust 1.96.0 measured 368,410 bytes. The size ceiling is 460,512 bytes, rounded down from 125 percent of that baseline.
