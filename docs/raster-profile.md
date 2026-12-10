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

This law covers coordinates. Coverage and compositing require additional
rules before an implementation can claim canonical rendering.
