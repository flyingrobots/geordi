# Document profile for `geordi-css-subset/1`

**Ratified** in [Decision #135](https://github.com/flyingrobots/geordi/issues/135).
This profile defines the authoring acceptance boundary for static, styled reading pages
and gives the HTML and CSS parsers a common contract. Links, lists, landmarks, and
images are deferred to future profiles with deliberate semantics.

`geordi-css-subset/1` governs only this static authoring format; it does not constrain
the expressive power of Wesley's UI Scene IR or Geordi's underlying rendering
capabilities.

## Two pages to judge the trade-off

| Source page | Candidate document view | What the full source needs |
| --- | --- | --- |
| [Geordi overview](../README.md) | Render the title, introductory paragraphs and “Current Status” heading. A class can distinguish the lead paragraph and a bordered block can collect the status text. | The logo needs an image, the proof inventory needs lists, and the issue tracker needs a link. A port of the whole page would fail. |
| [Keep project page](../fixtures/profunctor-page/project-keep/input/page.profunctor.json) | Render “Keep”, “Content-addressed storage library.” and project facts such as “Rust library” as a one-column project brief. Use the same text with different line breaks at 600 and 900 px. | The source declares landmarks and native links. Rendering its headings and facts cannot fulfill its navigation or semantic HTML requirements. [Existing structural target](profunctor-page-target.md) |

These are source-backed candidate inputs for the decision. The 600 and 900 px frame hashes
require a pinned font, authored HTML fixtures and an implemented renderer. [Page hash fixture #146](https://github.com/flyingrobots/geordi/issues/146)

## Recommended choices

| Decision | Proposed profile 1 | Alternative and consequence |
| --- | --- | --- |
| Elements | Accept `html`, `body`, `h1`–`h3`, `p`, `div`, `span`, `strong`, `em`. Accept `head` and its `style` children as non-rendering containers. | Add links, landmarks, lists and images to port more of the source pages. Each needs its own semantics, and images also need an asset contract. |
| Selectors | One type, one class or one ID per rule. | Combinators would address nested content without adding classes, at the cost of tree-dependent matching and additional specificity cases. |
| Properties | Accept only the declarations in the table below. | Flex, grid and the wider CSS-D typography surface would support components while requiring more layout and font conformance cases. |
| Length units | Decimal `px` and unitless zero. Parse the original decimal token with integer arithmetic. | Adding `em` requires inherited font-size resolution before other lengths and a prescribed conversion for nested elements. |
| Margins | Add adjacent margins in normal block flow. Two consecutive 8 px margins leave a 16 px gap. | CSS collapsing changes that gap to 8 px and requires rules for empty blocks and parent/child margins. |
| Unsupported input | Refuse the document. Report the first offending token in source order with a stable category and UTF-8 byte offset. | Skipping an unknown declaration may render more pages but can silently remove a requested layout or font constraint. |

## Input for the parsers

Allow a UTF-8 HTML document, optional HTML doctype, HTML comments and character
references. Accept implied `html`, `head` and `body`. Stylesheets occur in
`head > style` in source order. The visible elements accept only `id` and `class`.
Reject inline styles, external stylesheets, scripts, event attributes and other
elements or attributes at their source positions. Exact refusal category names
and token-selection rules are owned by the parser and cascade contracts
([HTML parser #138](https://github.com/flyingrobots/geordi/issues/138),
[CSS parser #139](https://github.com/flyingrobots/geordi/issues/139),
[Cascade #140](https://github.com/flyingrobots/geordi/issues/140)). Collapse
normal text whitespace across adjacent inline text as for CSS `white-space: normal`.

Accept stylesheet comments. A selector such as `.lead` is valid. Reject
`p.lead`, `body p`, selector lists, pseudo-classes, at-rules and `!important`.
Match IDs and class tokens case-sensitively. A matching ID rule outranks a class
rule, which outranks a type rule. Later declarations win ties. Inherit the
typography properties, text alignment and foreground color. [CSS parser #139](https://github.com/flyingrobots/geordi/issues/139) · [Cascade #140](https://github.com/flyingrobots/geordi/issues/140)

| Property | Accepted values and effect |
| --- | --- |
| `display` | `block` or `inline`. By default `span`, `strong` and `em` are inline. Other visible elements are block. Emphasis adds no host font styling. |
| `margin`, `padding` | One to four nonnegative lengths, expanded in CSS top/right/bottom/left order. Initial values are zero. |
| `border` | One nonnegative width, the keyword `solid` and one color, in that order, on all four sides. Initially zero width. |
| `width` | Nonnegative content-box length. An unspecified block width fills available space after margin, border and padding, with a minimum content width of zero. |
| `color`, `background-color` | Opaque `#RRGGBB` literals, case-insensitive hex digits. Initial text is black. An unspecified background paints nothing. |
| `font-family`, `font-weight` | A single font-pack ID and a numeric weight from 100 to 900 in steps of 100. The selected face must exist at that weight in the pinned pack. No synthesized faces. |
| `font-size`, `line-height` | Positive lengths. Proposed root defaults are 16 px and 20 px with weight 400 and a face supplied by the document's pinned input manifest. |
| `text-align` | `left` (initial), `center` or `right`. |

For the first version, restrict explicit box declarations (margin, padding, border,
width and painted backgrounds) to elements whose computed display is block. Reject
an unsupported inline box effect even when a matching rule sets it indirectly.
The checked-in font pack offers `lato-regular` at weight 400. Selecting that ID
with weight 700 must fail (the cascade contract #140 defines which declaration
carries the reported byte offset). Authors can style emphasis with a supported text
property. [Pinned font manifest](../fixtures/render-everywhere/assets/fonts/font-pack.geordi.json)

## Relation to the render law

The accepted render law assigns normative computation semantics to Bunny and requires
identical canonical output within the declared profile. HTML parser output, computed
styles and layout receipts can each have independent witnesses. A rendered-page
claim further requires the downstream profile's full canonical output. Capture the
pinned font identity and viewport with a page fixture. Compare native and browser
results against versioned, language-independent vectors, including refusal cases.
[Enhanced render law](design/2026-11-render-law.md#decision)

The broader CSS-D layout design is a proposal. Its Taffy and Rustybuzz studies
establish agreement for their tested inputs and targets. Neither study selects
additional authoring properties here. The layout and text profiles still own their
quantization, line breaking and shaping laws. [Layout proposal](design/GEORDI_LAYOUT_SPEC.md) · [Taffy measurements](design/2026-11-taffy-wasm32-determinism.md) · [Shaping measurements](design/2026-11-rustybuzz-wasm32-determinism.md)

## Ratification

In [Decision #135](https://github.com/flyingrobots/geordi/issues/135), James Ross
ratified all six choices in Profile 1 for static reading excerpts. Links, lists,
landmarks, and images are deferred to future profiles. Unsupported inputs fail
closed, and the README and Keep fixture limitations remain explicitly disclosed.
