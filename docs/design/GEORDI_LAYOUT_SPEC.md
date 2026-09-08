# Geordi Layout Engine (`geordi-layout`) Design Specification

**Status**: Proposed Architecture & Design  
**Author**: Flying Robots  
**Date**: 2026-09-07  
**Crate**: `crates/geordi-layout`  
**Parent Workspace**: `geordi`  

---

## 1. Executive Summary & Thesis

`geordi-layout` is the deterministic spatial resolution engine for Geordi. It takes semantic UI trees, styling constraints, and unshaped text runs, and resolves them into explicit, content-addressed `geordi-ir/1` scene artifacts containing fixed-point line boxes, bounding rectangles, and positioned glyph coordinates.

### The Question: "Is Supporting CSS Nuts?"

**No, it is not nuts—provided we support a *strict, deterministic subset* of CSS.**

Full browser CSS is non-deterministic, legacy-burdened, and host-dependent (e.g. ambient platform font fallback, browser-specific subpixel raster rounding, unpredictable inline-block baseline alignments, and quirk-mode float margin collapsing).

Instead of cloning a 25-year-old browser engine, `geordi-layout` implements **Deterministic CSS Substrate (CSS-D)**:
1. **Modern Layout Models**: Flexbox and CSS Grid semantics (powered by a deterministic solver such as Taffy).
2. **Deterministic Text Flow**: Word wrapping, line height, text-align, letter-spacing, and padding computed against pinned, content-addressed font metrics (`geordi-font-pack/1`).
3. **No Ambient Cascading Chaos**: Style resolution is pure, explicit, and compile-time verifiable.

---

## 2. System Pipeline & Boundary

```
┌────────────────────────────────────────────────────────────────────────┐
│                        AUTHORING LAYER                                 │
│  - Markdown / CommonMark AST                                           │
│  - Bijou Component Directives                                          │
│  - CSS-D (Deterministic CSS Subset: Flex, Grid, Margins, Typography)   │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                      GEORDI-LAYOUT ENGINE                              │
│                                                                        │
│   ┌─────────────────────┐             ┌────────────────────────────┐   │
│   │  Style Resolution   │             │   Text-Prep & Line Boxer   │   │
│   │  - Flexbox / Grid   │             │   - Content-addressed TTF  │   │
│   │  - Margin / Padding │             │   - Word break / Wrapping  │   │
│   │  - Border metrics   │             │   - 26.6 Fixed-point Coord │   │
│   └──────────┬──────────┘             └─────────────┬──────────────┘   │
│              │                                      │                  │
│              └──────────────────┬───────────────────┘                  │
│                                 │                                      │
│                                 ▼                                      │
│                [ Spatial Constraint Solver (Taffy) ]                   │
│               Outputs exact 2D coordinates (x, y, w, h)                │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        GEORDI-IR EMISSION                              │
│  - `geordi-ir/1` Rectangles, Meshes, and Transform DAG                 │
│  - `geordi-strict-positioned-glyph-run/1` (LineBoxes + GlyphRuns)      │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        GEORDI-RENDERER                                 │
│  - Deterministic GPU Rasterization (Metal / WGPU / Software)           │
│  - Bit-for-bit SHA-256 Render Receipt                                 │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. The CSS-D (Deterministic CSS) Subset

`geordi-layout` supports the core CSS box and typography properties that matter for modern document and UI authoring, while refusing ambiguous or non-deterministic properties.

### 3.1 Supported CSS Properties

| Category | Supported Properties |
| :--- | :--- |
| **Box Model** | `display` (`flex`, `grid`, `block`, `none`), `width`, `height`, `min/max-width`, `min/max-height`, `padding`, `margin`, `border-width`, `box-sizing` (`border-box`) |
| **Flexbox** | `flex-direction`, `flex-wrap`, `justify-content`, `align-items`, `align-self`, `align-content`, `flex-grow`, `flex-shrink`, `flex-basis`, `gap` |
| **Grid** | `grid-template-columns`, `grid-template-rows`, `grid-column`, `grid-row`, `row-gap`, `column-gap` |
| **Typography** | `font-family` (content-addressed hash), `font-size`, `line-height`, `font-weight`, `letter-spacing`, `text-align` (`left`, `right`, `center`, `justify`), `word-break`, `white-space` |
| **Appearance** | `background-color`, `border-color`, `border-radius`, `opacity`, `color` |

### 3.2 Explicitly Excluded (Banned) CSS Properties
- **No `float` / `clear`**: Eliminates non-deterministic margin-collapsing edge cases.
- **No unpinned system fonts**: `font-family: system-ui` is forbidden; fonts must be explicit content-addressed font packs.
- **No CSS cascade specificity wars**: Styles are passed either inline or via deterministic atomic class dictionaries.
- **No runtime JS DOM mutation during layout**.

---

## 4. Text Wrapping & Line-Box Generation

Geordi’s strict text milestone requires `text.lineBoxes` and `text.positionedGlyphRuns`.

`geordi-layout` computes these using the following deterministic algorithm:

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

## 5. Crate Architecture (`crates/geordi-layout`)

```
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
