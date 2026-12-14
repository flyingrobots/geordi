# Font pack for the native Bijou window

Ratified **Option A** in [Geordi #231](https://github.com/flyingrobots/geordi/issues/231).

## Ratified choice

Choose **A**, a checked-in atlas generated offline from JetBrains Mono. Start
with one physical cell size, **8 × 16 pixels**, and two static faces,
**Regular (400) and Bold (700)**. Select bold through the slot key. Read the
checked-in pixels at runtime. A missing glyph or weight produces
`GEORDI_E_BIJOU_MISSING_GLYPH_SLOT`. The host must never look up a font.

This preserves the cell dimensions of the [proof atlas](../../fixtures/bijou-gpu/test-glyph-pack.json).
The two faces both map U+0020–007E and U+00A0–00FF, as verified with
`fc-query --format '%{charset}'` on the pinned files. These ranges give 191
characters and 382 slots. At four bytes per texel, the slots use 195,584 bytes
before atlas padding or file encoding. A second size needs a separately
generated and identified atlas. The rendered-sheet test in
[Geordi #232](https://github.com/flyingrobots/geordi/issues/232) must establish
legibility and placement at 8 × 16. Character coverage alone cannot do that.

## Exact inputs

The source is the [JetBrains Mono asset directory in Bijou at commit 21daddca](https://github.com/flyingrobots/bijou/tree/21daddca00797dcc94e8729788f0a20847034c61/assets/fonts/jetbrains-mono).
The adjacent notice names the JetBrains Mono Project Authors and SIL Open
Font License 1.1. Include that copyright and license text beside the generated
pack. Geordi's [Lato fixture](../../fixtures/render-everywhere/assets/fonts/lato/SELECTION.md)
contains only a regular face selected for body text.

| Input in the pinned directory | SHA-256 |
| --- | --- |
| JetBrainsMono-Regular.ttf | `a0bf60ef0f83c5ed4d7a75d45838548b1f6873372dfac88f71804491898d138f` |
| JetBrainsMono-Bold.ttf | `5590990c82e097397517f275f430af4546e1c45cff408bde4255dad142479dcb` |
| OFL.txt | `30f0c136e3c88e422d0791acd97238870f9054a9729bc34cf2ff0d4ed8cac4ad` |

## Alternatives and compatibility

| Option | Disposition and consequence |
| --- | --- |
| A. Generate offline (**Ratified**) | Every host consumes the same decoded texels. Pin the generator, inputs, size, baseline, hinting and rasterization settings so a fresh generation reproduces the recorded pack digest. |
| B. Rasterize the bundled font at startup (**Deferred**) | Deferred until a demonstrated requirement for arbitrary cell sizes justifies runtime rasterization. Reproducibility also depends on the runtime rasterizer version and settings. |
| C. Keep the proof pack (**Retained permanently**) | Retained permanently as a conformance fixture. Its eight slots preserve the current conformance witness but omit most application text. |

The [native decoder](../../crates/geordi-bijou-wgpu-proof/src/proof/glyph_pack.rs)
already checks the file digest and uses a grapheme and bold flag to look up a
slot. It currently accepts only the proof pack. The readable pack requires
its own identity and admission in the native window. Box Drawing, Block
Elements and Braille remain procedural under #232.

[Bijou RE-510](https://github.com/flyingrobots/bijou/blob/21daddca00797dcc94e8729788f0a20847034c61/docs/design/RE-510-geordi-native-gpu-host-for-bijou-cell-buffers.md#glyph-and-font-preparation)
also requires explicit runs for decomposed e + U+0301 and private-use U+F000
in its first positive proof. Retain those proof assets and their mappings.
The 382 printable-character slots alone do not establish RE-510 conformance.
