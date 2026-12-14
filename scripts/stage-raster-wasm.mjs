import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

class RasterWasmSizeError extends Error {}

const root = new URL('../', import.meta.url);
// The initial pinned release measured 368,410 bytes. Allow up to 25 percent growth.
const maxBytes = Math.floor(368_410 * 1.25);
const input = new URL('target/wasm32-unknown-unknown/browser-wasm/geordi_raster_wasm.wasm', root);
const destination = new URL('examples/browser-render-everywhere/public/geordi_raster_wasm.wasm', root);

export async function stageRasterWasm(source, output) {
  const bytes = await readFile(source);
  if (bytes.length > maxBytes) {
    throw new RasterWasmSizeError(`Raster WASM module is ${bytes.length} bytes, above the ${maxBytes}-byte budget`);
  }
  const directory = dirname(fileURLToPath(output));
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `.raster-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, output);
  } finally {
    await rm(temporary, { force: true });
  }
  return bytes.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const size = await stageRasterWasm(input, destination);
  process.stdout.write(`Staged raster WASM: ${size} of ${maxBytes} bytes\n`);
}
