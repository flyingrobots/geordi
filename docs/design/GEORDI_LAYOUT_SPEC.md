# Geordi Layout Engine (`geordi-layout`) Design Specification

**Status**: Proposed Architecture & Design
**Author**: Flying Robots
**Date**: 2026-09-07
**Crate**: `crates/geordi-layout`
**Parent Workspace**: `geordi`

---

## Proposal and contract boundary

CSS-D is a proposed compiler input for documents and components. The compiler would resolve styles
and sizes before emitting geometry. Today the rectangle scene and strict positioned glyph-run
fixture have distinct consumers. A layout implementation must name the output profile for each
feature it lowers. A matching layout receipt establishes agreement on layout data. Pixel parity
requires a separate renderer witness.

## Solver and shaping evidence

The [Taffy study](2026-11-taffy-wasm32-determinism.md) compared the floating-point layout fields
of a fixed corpus on native and wasm32 targets. The [Rustybuzz study](2026-11-rustybuzz-wasm32-determinism.md)
compared shaped glyph data. Both studies report matching streams on the tested configurations.
Neither study defines CSS-D conversion, overflow, line breaking, or a rounding rule for converting
solver outputs to fixed-point coordinates. Those decisions need fixtures before adoption.

## 3. The CSS-D (Deterministic CSS) Subset

The table is the proposed authoring vocabulary. Each group requires an explicit lowering rule and a fixture before an implementation may advertise support.

### 3.1 Candidate CSS properties

| Category | Proposed properties |
| :--- | :--- |
| **Box Model** | `display` (`flex`, `grid`, `block`, `none`), `width`, `height`, `min/max-width`, `min/max-height`, `padding`, `margin`, `border-width`, `box-sizing` (`border-box`) |
| **Flexbox** | `flex-direction`, `flex-wrap`, `justify-content`, `align-items`, `align-self`, `align-content`, `flex-grow`, `flex-shrink`, `flex-basis`, `gap` |
| **Grid** | `grid-template-columns`, `grid-template-rows`, `grid-column`, `grid-row`, `row-gap`, `column-gap` |
| **Typography** | `font-family` (content-addressed hash), `font-size`, `line-height`, `font-weight`, `letter-spacing`, `text-align` (`left`, `right`, `center`, `justify`), `word-break`, `white-space` |
| **Appearance** | `background-color`, `border-color`, `border-radius`, `opacity`, `color` |

### 3.2 Explicitly excluded CSS properties

- **No `float` / `clear`**: Eliminates non-deterministic margin-collapsing edge cases.
- **No unpinned system fonts**: `font-family: system-ui` is forbidden; fonts must be explicit content-addressed font packs.
- **No CSS cascade specificity wars**: Styles are passed either inline or via deterministic atomic class dictionaries.
- **No runtime JS DOM mutation during layout**.

---

## 4. Text Wrapping & Line-Box Generation

Geordi’s strict text milestone requires `text.lineBoxes` and `text.positionedGlyphRuns`.

The [strict text contract](2026-05-strict-positioned-glyph-run-plan.md) currently rejects multiline
wrapping. Keep single-line fixtures valid. Multiline needs a new declared capability with explicit
baselines, line membership, overflow, and break rules. The following steps describe a candidate
compiler algorithm. The choice of break algorithm and Unicode data version remains open:

1. **Font Ingress**: Loads the pinned `geordi-font-pack/1` TTF asset via zero-copy parser (`ttf-parser`).
2. **Measurement Phase**:
   - Analyzes font metrics: `units_per_em`, `ascender`, `descender`, `line_gap`.
   - Computes glyph advances for words in 26.6 fixed-point arithmetic (`Fixed26_6`).
3. **Wrapping Pass**:
   - Given available container width from the flex/block solver:
   - Breaks text at unicode word boundaries.
   - Evaluates line breaks (greedy or Knuth-Plass optimal line-breaking).
4. **Line Box Emission**:
   - Emits exact bounding boxes for each line.
   - Positions each glyph with exact subpixel coordinates relative to the line origin.

---

### Property and milestone gates

- Box model, flex, and grid require golden sizes for constrained and unconstrained axes, including
  ties, percentage resolution, and overflow. Freeze quantization before exporting coordinates.
- Typography requires pinned font bytes, shaping inputs, line breaks, and a per-line baseline.
  Font metrics alone do not identify the shaped glyphs. Keep shaping in preparation.
- Appearance needs a supported scene primitive and a compositing rule for every emitted effect.
  Reject unsupported effects, including rounded borders where the target lacks that primitive.
- Reject excluded properties and ambient font lookup at compilation. Record the property and node.
- Treat each milestone below as a proposal. First establish solver and text fixtures, then add
  lowering and parsing, and finally compare canonical output bytes across named targets.

## 5. Crate Architecture (`crates/geordi-layout`)

```text
crates/geordi-layout/
├── Cargo.toml
├── src/
│   ├── lib.rs              # Public API entry points
│   ├── style.rs            # CSS-D style declarations and parser
│   ├── tree.rs             # Layout node tree and hierarchy
│   ├── solver.rs           # Taffy-backed spatial constraint resolution
│   ├── text.rs             # Pinned font text-wrapping and line-box generator
│   └── emitter.rs          # Lowers layout tree to geordi-ir/1 artifacts
└── tests/
    ├── flex_box_tests.rs   # Golden layout coordinate assertions
    ├── text_wrap_tests.rs  # Line-box wrapping verification
    └── css_parser_tests.rs # CSS-D property parsing tests
```

---

## 6. Implementation Milestones

1. **Milestone 1: Box Layout Solver**:
   - Integrate `taffy` as the underlying Flexbox/Grid constraint solver.
   - Map `Style` structs to Taffy layout trees.
   - Assert deterministic rectangle bounding box output.

2. **Milestone 2: Font Metric & Line-Box Wrapper**:
   - Implement word-wrapping algorithm using `ttf-parser` glyph advances.
   - Emit `geordi-strict-positioned-glyph-run/1` line boxes and coordinates.

3. **Milestone 3: `geordi-ir` Bridge & CSS-D Parser**:
   - Lower resolved layout nodes into complete `geordi-ir/1` scene descriptors.
   - Add lightweight CSS-D parser for declarative styling in Markdown and Bijou templates.

4. **Milestone 4: Conformance & Golden Fixtures**:
   - Golden-vector tests comparing layout receipts across native and WASM targets.
