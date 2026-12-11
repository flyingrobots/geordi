# Integer raster profile

The coordinate law for `geordi-raster-integer/1` uses signed 32-bit Q24.8
device coordinates. One raw unit represents 1/256 of a device pixel. The
origin is the top-left corner. Positive x points right and positive y points
down. Pixel (x, y) occupies [x, x+1) × [y, y+1).

## Conversion from Q32.32

Given a signed 64-bit Q32.32 raw integer r, the raster raw integer is
floor((r + 2²³) / 2²⁴). Evaluate the numerator with enough precision to
represent the sum exactly. Round to the nearest raster step, with ties toward
positive infinity. A positive half step maps to 1 and a negative half step
maps to 0. Reject a rounded result outside [−2³¹, 2³¹−1].

## Opaque RGBA8 frame and source-over

Initialize every pixel with the supplied background RGB bytes and alpha 255.
Store premultiplied RGBA8 in row-major order, with red first and no row
padding. A span starting at (x0, y) applies its coverage bytes from left to
right. Reject an out-of-bounds span before writing any pixels. An empty span
is valid at any x0 from zero through the row width on an existing row.

Paint is straight RGBA8. Evaluate the following equations in integer byte
space, without a transfer function. Use unsigned intermediates at least 16
bits wide. For every product x in [0, 65025], rounded division by 255 is
defined by `div255(x) = (t + (t >> 8)) >> 8`, where `t = x + 128`.

1. Compute effective source alpha `sa = div255(paint.a * coverage)`.
2. For each RGB channel, compute `src_pm = div255(paint.channel * sa)`.
3. Compute `out.channel = src_pm + div255(dst.channel * (255 - sa))`.
4. Compute `out.a = sa + div255(dst.a * (255 - sa))`. With opaque
   destination alpha, this equals 255 for every coverage and paint alpha.

The opaque output's straight RGBA8 bytes equal its premultiplied bytes.
Coverage generation is specified separately.

## Closed line polygon coverage

Close the last vertex to the first. Horizontal edges contribute no winding.
Within each pixel, coverage is the exact area on which the signed winding
number is nonzero. Oppositely directed visits cancel wherever they overlap.
Clip integration to the frame before converting the area to a byte.

Sweep each pixel row in horizontal bands. Split a band at vertices and edge
intersections so the active edges have a fixed order. Walking from left to
right, add +1 for an edge directed down and −1 for an edge directed up.
Between a transition out of zero and the next return to zero, integrate the
covered width. For a pixel column, clamp both boundary x coordinates to
the column. Split either boundary where it crosses a column side. On each
linear piece, its integral is its mean endpoint x times its change in y.
Subtract the left boundary integral from the right and accumulate the
result in the cell. Preserve fractional intersections exactly.

For cell area A in squared raw units, coverage is
floor(255 × A / 65536 + 1/2). Apply these bytes with the opaque frame's
source-over span operation. Reversing or cyclically rotating a contour
preserves the resulting bytes.

A cell can store two signed quantities: a difference in band height for
fully covered columns and a partial area for boundaries crossing the cell.
Prefix-sum the height differences across the row. The final cell area is
the partial area plus 256 times the running height. An edge outside the
right side can still contribute full-column height inside the frame.

## Frame identity

For `geordi-frame-hash/1`, feed SHA-256 the following bytes in order.

1. The ASCII bytes of `geordi-frame/1` followed by one zero byte.
2. Width, height, and format code, each encoded as an unsigned 32-bit little-endian integer. Format code 1 denotes straight RGBA8. Reject dimensions outside the unsigned 32-bit range.
3. The straight RGBA8 pixels in row-major order, without padding. A zero-area frame contributes no pixel bytes.

Prefix the 64 lowercase hexadecimal digest digits with `sha256:`. The shared [golden vectors](../fixtures/render-everywhere/frame-hash-vectors.geordi.json) encode the pixel payload as hexadecimal.

## Paths and fill rules

A path contains zero or more contours. A move starts a contour at the given
point. A line appends its endpoint to the current contour. A line with no
current point starts at its own endpoint. Close connects the final point to
the start. A line following close starts a new contour at the closed
contour's start. Repeated closes have no further effect. Filling implicitly
closes every open contour. Contours with fewer than three points contribute
no area.

Evaluate the winding number across all contours in one sweep. The nonzero
rule includes each region where winding is nonzero. The even-odd rule
includes each region where winding is odd, including negative odd values.
Integrate that region's area within each pixel, round once with the coverage
formula above, and composite once. Two coincident same-direction contours
produce a solid interior under nonzero and an empty one under even-odd.

## Straight polyline strokes

`stroke_polyline` takes Q24.8 centerline points and a Q24.8 width and returns a fill path.
Fill the whole path once with the nonzero rule. Each segment contributes a rectangle. At
each turn, a bevel triangle connects the joint to the outside corners of the two rectangles.
The rectangles and bevels have the same winding so that retraced segments, self-intersections
and overlapping joins contribute their union to a single coverage calculation.

For a segment difference `(dx, dy)`, let `s = dx² + dy²`. Its tangent is
`(dx, dy) / √s` and its left normal is `(-dy, dx) / √s`. The rectangle extends half
the width to either side. Butt caps end on the endpoint perpendiculars. Square caps
extend the first and last endpoints by half the width along the outward tangent.
Combine tangent and normal offsets before rounding each corner component to the nearest
raw coordinate. Break ties toward positive infinity, including negative offsets.

A corner offset has the form `n / (2√s)`, with integral numerator `n`. Its doubled
absolute value has integer part `k = isqrt(floor(n² / s))`. An even `k` rounds the
magnitude down. An odd `k` rounds it up except at an exact negative tie, identified by
`k²s = n²`. Use signed 64-bit segment differences and widened squared quantities to
support endpoints at opposite ends of the coordinate range.

Skip repeated consecutive points and combine collinear segments that continue in the same
direction. Keep a change of direction at a foldback. Fewer than two distinct points or a zero width yields
an empty path. The minimum positive width is one raw unit (1/256 pixel). Subpixel
geometry can collapse during corner rounding or produce zero coverage in an individual
pixel. Negative widths and corners outside signed Q24.8 return an error.
