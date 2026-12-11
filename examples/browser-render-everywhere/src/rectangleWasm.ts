import { frameHash } from './frameHash.js';

interface RasterAbi {
  readonly memory: WebAssembly.Memory;
  alloc_input(length: number): number;
  input_ptr(): number;
  render_ir(length: number): number;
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
    ['alloc_input', 'input_ptr', 'render_ir', 'frame_width', 'frame_height', 'frame_bytes', 'frame_bytes_len']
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

export interface RectangleFrameCanvas extends HTMLCanvasElement {
  copyRectangleRgba(): Uint8Array<ArrayBuffer>;
}

export async function renderRectangleWasm(scene: Uint8Array<ArrayBuffer>): Promise<RectangleFrameCanvas> {
  const abi = await loadRaster();
  const allocation = abi.alloc_input(scene.byteLength);
  if (allocation !== 0) {
    throw new BrowserRectangleRasterError(`Rectangle input allocation failed (status ${String(allocation)}).`);
  }
  new Uint8Array(abi.memory.buffer, abi.input_ptr(), scene.byteLength).set(scene);
  const status = abi.render_ir(scene.byteLength);
  if (status !== 0) {
    throw new BrowserRectangleRasterError(`Rectangle WebAssembly render failed (status ${String(status)}).`);
  }
  const width = abi.frame_width();
  const height = abi.frame_height();
  const rgba = new Uint8Array(abi.memory.buffer, abi.frame_bytes(), abi.frame_bytes_len()).slice();
  // Temporary hosted #104 acceptance witness: change one real frame pixel.
  rgba[0] = (rgba[0] ?? 0) ^ 1;
  const hash = await frameHash(width, height, rgba);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new BrowserRectangleRasterError('Rectangle canvas is unavailable.');
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), width, height), 0, 0);
  canvas.setAttribute('data-frame-hash', hash);
  return Object.assign(canvas, { copyRectangleRgba: () => rgba.slice() });
}
