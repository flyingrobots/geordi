# Canonical IR WebAssembly ABI

The standalone `wasm32-unknown-unknown` module exposes a C-compatible interface to
`geordi-renderer`. It has no imports, generated JavaScript glue, or companion CLI.
This keeps a browser and a Node host on the same wire interface and leaves the native
domain crates independent of WebAssembly. The only unsafe language construct publishes
the named ABI symbols on WebAssembly. The module never accepts a caller-supplied pointer.

## Calling convention

All arguments, results and linear-memory offsets are unsigned 32-bit integers on
WebAssembly. The module exports its own `memory`. Use one instance for each independent
render stream. Call `alloc_input`, copy UTF-8 JSON into its writable range, then call
`render_ir` with the actual byte count. Both mutating calls invalidate any previous
frame, including on failure. The input remains allocated until the next allocation.
The host must access only the returned regions, write only to the input range, and
reacquire `memory.buffer` after calls that may grow memory.

| Export | Arguments | Result |
| --- | --- | --- |
| `alloc_input` | byte capacity | Status. Replaces input with zeroed bytes, or clears it on error. |
| `input_ptr` | none | Writable offset for the current capacity, or 0 for an empty buffer. |
| `render_ir` | initialized prefix length in bytes | Status. Reads that prefix and publishes a frame only on success. |
| `render_strict_text` | fixture byte length, evidence byte length | Render the two adjacent UTF-8 JSON documents from the input buffer, using the native strict-text outline renderer and the same output limits. A refusal clears the frame. |
| `frame_width` | none | Width in pixels, or 0 without a frame. |
| `frame_height` | none | Height in pixels, or 0 without a frame. |
| `frame_bytes` | none | Read-only offset for straight RGBA8, row-major and top row first, or 0 without a frame. |
| `frame_bytes_len` | none | Frame byte count, or 0 without a frame. |
| `frame_hash` | none | Read-only offset for the ASCII canonical frame hash, or 0 without a frame. |
| `frame_hash_len` | none | Number of ASCII bytes, excluding any terminator, or 0 without a frame. |

The hash uses the shared `geordi-frame-hash/1` law. It includes dimensions and format.
Input capacity is at most 4 MiB, and an output frame holds at most 4,194,304 pixels
(16 MiB of RGBA8). Those limits bound the ABI instance's accepted input and output.
They do not change the renderer's numerical profile.

| Status | Meaning |
| --- | --- |
| 0 | Success. |
| 1 | Requested allocation exceeds the input limit or the allocator refused it. |
| 2 | Input length exceeds the current allocation. |
| 3 | Invalid UTF-8, malformed JSON, or a document that cannot decode as Geordi IR. |
| 4 | Decoded IR failed domain validation. |
| 5 | Native runtime profile negotiation refused a requirement. |
| 6 | The requested frame exceeds the ABI pixel budget. |
| 7 | The renderer refused an unsupported node. |
| 8 | Other typed renderer or frame-hash failure. |

## Verification

Build and exercise the same release binary that hosts load.

```sh
cargo build --locked -p geordi-raster-wasm --target wasm32-unknown-unknown --profile browser-wasm
node --test crates/geordi-raster-wasm/abi.test.mjs
cargo test --locked -p geordi-raster-wasm
```
