import { frameHash } from './frameHash.js';

interface RasterAbi {
  readonly memory: WebAssembly.Memory;
  alloc_input(length: number): number;
  input_ptr(): number;
  render_ir(length: number): number;
  render_strict_text(fixtureLength: number, evidenceLength: number): number;
  frame_width(): number;
  frame_height(): number;
  frame_bytes(): number;
  frame_bytes_len(): number;
}

export class BrowserRectangleRasterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrowserRectangleRasterError';
  }
}

function hasRasterAbi(exports: WebAssembly.Exports): exports is WebAssembly.Exports & RasterAbi {
  const { memory } = exports;
  return memory instanceof WebAssembly.Memory &&
    ['alloc_input', 'input_ptr', 'render_ir', 'render_strict_text', 'frame_width', 'frame_height', 'frame_bytes', 'frame_bytes_len']
      .every((name) => typeof exports[name] === 'function');
}

async function loadRaster(): Promise<RasterAbi> {
  try {
    const response = await fetch(new URL('geordi_raster_wasm.wasm', document.baseURI));
    if (response.ok) {
      const { instance } = await WebAssembly.instantiateStreaming(response);
      if (hasRasterAbi(instance.exports)) return instance.exports;
    }
  } catch {
    // Fetch, streaming compilation and module linkage all prevent the rectangle demo starting.
  }
  throw new BrowserRectangleRasterError('Could not load the rectangle WebAssembly renderer.');
}

export interface CanonicalFrameCanvas extends HTMLCanvasElement {
  copyCanonicalRgba(): Uint8Array<ArrayBuffer>;
}

export async function renderRectangleWasm(scene: Uint8Array<ArrayBuffer>): Promise<CanonicalFrameCanvas> {
  return renderRaster([scene], (abi) => abi.render_ir(scene.byteLength), 'Rectangle');
}

export async function renderStrictTextWasm(fixture: string, evidence: string): Promise<CanonicalFrameCanvas> {
  const encoder = new TextEncoder();
  const first = encoder.encode(fixture);
  const second = encoder.encode(evidence);
  return renderRaster([first, second], (abi) => abi.render_strict_text(first.byteLength, second.byteLength), 'Strict text');
}

async function renderRaster(parts: readonly Uint8Array[], render: (abi: RasterAbi) => number, label: string): Promise<CanonicalFrameCanvas> {
  const abi = await loadRaster();
  const length = parts.reduce((size, part) => size + part.byteLength, 0);
  const allocation = abi.alloc_input(length);
  if (allocation !== 0) {
    throw new BrowserRectangleRasterError(`${label} input allocation failed (status ${String(allocation)}).`);
  }
  let offset = abi.input_ptr();
  for (const bytes of parts) {
    new Uint8Array(abi.memory.buffer, offset, bytes.byteLength).set(bytes);
    offset += bytes.byteLength;
  }
  const status = render(abi);
  if (status !== 0) {
    throw new BrowserRectangleRasterError(`${label} WebAssembly render failed (status ${String(status)}).`);
  }
  const width = abi.frame_width();
  const height = abi.frame_height();
  const rgba = new Uint8Array(abi.memory.buffer, abi.frame_bytes(), abi.frame_bytes_len()).slice();
  const hash = await frameHash(width, height, rgba);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new BrowserRectangleRasterError(`${label} canvas is unavailable.`);
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), width, height), 0, 0);
  canvas.setAttribute('data-frame-hash', hash);
  return Object.assign(canvas, { copyCanonicalRgba: () => rgba.slice() });
}
