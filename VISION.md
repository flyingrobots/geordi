# Geordi Vision

**Status**: Product and architecture north star
**Date**: 2026-05-25

Geordi exists to make rich UI render artifacts portable, inspectable, and deterministic enough to
prove across runtimes.

The target is not "run web pages somewhere else." The target is a versioned scene artifact with
explicit geometry, explicit assets, explicit feature requirements, stable receipts, and fail-loud
runtime negotiation.

## Product Thesis

Modern UI stacks hide too much inside ambient platform state:

- CSS cascade;
- host font lookup;
- browser layout quirks;
- runtime text shaping;
- device-dependent raster behavior;
- implicit asset loading;
- renderer-specific fallbacks.

Those behaviors are useful for the web, but they are hostile to portable rendering proofs. Geordi's
job is to move as much rendering intent as possible into explicit, reviewable artifacts.

## North-Star Claim

A declared rendering profile fixes the arithmetic, coverage, compositing and conversion to
canonical pixels. Given the same artifact, viewport, assets and profile, each conforming backend
must produce byte-identical RGBA8 output. A backend unable to satisfy the profile must report that
failure explicitly. The planned HTML and CSS subset will have to meet the same requirement.

The profile defines correctness. A simple reference implementation, language-independent vectors,
and differential tests let implementers check it. Matching one fixture's frame hash establishes
agreement for that input. See the [ratified render law](docs/design/2026-11-render-law.md#decision).

## What Geordi Is

Geordi is:

- a canonical scene IR;
- a feature-profile and numeric-profile contract;
- a compiler output target;
- a render fixture and receipt format;
- a browser/native proof harness;
- a place to define deterministic rendering laws before broad support is claimed.

Geordi is intended to serve:

- UI framework compilers such as GPVue;
- design and tooling adapters;
- browser runtimes;
- native runtimes;
- CI proof tooling;
- humans reviewing artifacts, diffs, hashes, and receipts.

## What Geordi Is Not

Geordi is not:

- a DOM runtime;
- a CSS compatibility layer;
- a browser layout clone;
- a general text engine yet;
- a "best effort" renderer;
- a mandate that TypeScript must call Rust through WASM for ordinary validation;
- a claim that all backends are pixel-identical before explicit gates prove it.

## Proof Ladder

Geordi grows by claims, not by wishful API surface.

| Layer | Status | Claim |
| --- | --- | --- |
| Rectangle render-everywhere | Complete | One `geordi-ir/1` artifact renders through browser and native harnesses with exact rectangle pixel probes. |
| Whole-frame profile parity | In progress | Compare canonical frame hashes across implementations for the same fixture and declared profile. The rectangle probe, mesh metadata and strict-text probe gates retain their individual scopes. |
| Stanford bunny mesh | Complete | One content-addressed PLY asset and descriptor load in browser and native harnesses with shared identity and sampled-frame metadata. |
| Strict positioned glyph-run text | Complete | Text proof uses positioned glyph evidence and content-addressed font assets outside core IR, with browser/native validation and coarse proof gates. 100-slice DAG complete; fixture, receipt, and CI gates finalized. |
| Generated common contracts | Required drift correction | Shared serialized DTOs move from handwritten mirrors to Wesley/common-type generation. |
| Font/glyph/raster hard kernels | Future | Rust/WASM is introduced only where deterministic algorithmic reuse justifies the package cost. |

## Architecture Position

The durable architecture rule is:

```text
TypeScript-native at the edges.
Rust-native at the rendering core.
Generated at the contract boundary.
WASM-backed only for hard deterministic kernels.
```

TypeScript remains the right place for browser integration, Node helpers, docs tooling, fixture
authoring, and simple object-shaped validation. Rust remains the right place for native rendering,
CLI-grade validation, and hard binary/graphics algorithms.

Shared contracts should come from one schema and generate TypeScript and Rust DTOs. Behavior around
those DTOs may stay handwritten when it is host-specific or simple enough to prove with conformance
fixtures.

## Text Position

Strict Geordi text is not strings.

The active text milestone is `geordi-strict-positioned-glyph-run/1`:

- content-addressed font packs;
- explicit line boxes;
- fixed-point positioned glyph evidence;
- explicit semantic/source text that does not affect pixels;
- validation before rendering;
- browser/native proof before any broader text claim.

Strict mode does not allow host font fallback, platform text APIs, runtime shaping, runtime kerning,
ligature substitution, wrapping, bidi handling, complex-script support, or variable font axes.

Shaping may become a future preparation feature only behind a pinned text-prep boundary with
fingerprinted inputs and outputs. It must not become runtime shaping inside compliant renderers.

Those unsupported runtime behaviors may become future features only behind explicit profiles and
proof gates.

## Quality Bar

Geordi should prefer narrow, proven claims over broad, approximate features.

Every new rendering claim should answer:

- What exact artifact is consumed?
- What feature profile does it require?
- What assets are needed?
- What validates the artifact?
- What fails loudly?
- What browser and native gates prove the behavior?
- What is explicitly not claimed?

If the answer is unclear, the feature is not ready to become a public Geordi claim.

## Render milestones

The [roadmap](https://github.com/flyingrobots/geordi/issues/149) tracks the work and its dependencies.

- [Record the render law](https://github.com/flyingrobots/geordi/issues/77)
- [Native deterministic rasterization](https://github.com/flyingrobots/geordi/issues/80)
- [Browser frame hashes](https://github.com/flyingrobots/geordi/issues/95)
- [Deterministic text](https://github.com/flyingrobots/geordi/issues/107)
- [Echo scenes](https://github.com/flyingrobots/geordi/issues/113)
- [Stanford bunny frame-hash parity](https://github.com/flyingrobots/geordi/issues/130)
- [First deterministic HTML page](https://github.com/flyingrobots/geordi/issues/134)
