import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseJson, stringifyJson } from './lib/contract-gate/json.mjs';

class FrameDiffInputError extends Error {}

async function loadFrame(path) {
  const [bytes, metadata] = await Promise.all([readFile(path), readFile(path + '.json', 'utf8')]);
  const { width, height } = parseJson(metadata);
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) || width * height * 4 !== bytes.length) {
    throw new FrameDiffInputError(`Invalid RGBA8 dimensions or byte length: ${path}`);
  }
  return { width, height, bytes };
}

function pixelOffset(frame, x, y) {
  return x < frame.width && y < frame.height ? (y * frame.width + x) * 4 : -1;
}

function sample(frame, offset) {
  return offset < 0 ? null : Array.from(frame.bytes.subarray(offset, offset + 4));
}

export async function diffFrames(nativePath, browserPath, directory) {
  const [native, browser] = await Promise.all([loadFrame(nativePath), loadFrame(browserPath)]);
  const width = Math.max(native.width, browser.width);
  const height = Math.max(native.height, browser.height);
  const mask = Buffer.alloc(width * height * 3);
  let firstDifference = null;
  let differentPixels = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = pixelOffset(native, x, y);
      const b = pixelOffset(browser, x, y);
      if (a === -1 && b === -1) continue;
      if (a >= 0 && b >= 0 && native.bytes.readUInt32LE(a) === browser.bytes.readUInt32LE(b)) continue;
      differentPixels++;
      firstDifference ??= { x, y, native: sample(native, a), browser: sample(browser, b) };
      mask[(y * width + x) * 3] = 255;
    }
  }
  const report = {
    native: { width: native.width, height: native.height },
    browser: { width: browser.width, height: browser.height },
    differentPixels, firstDifference,
  };
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'diff.json'), stringifyJson(report) + '\n'),
    writeFile(join(directory, 'diff.ppm'), Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), mask])),
  ]);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 5) throw new FrameDiffInputError('usage: diff-frames.mjs NATIVE.rgba BROWSER.rgba OUTPUT_DIRECTORY');
  const [, , nativePath, browserPath, directory] = process.argv;
  process.stdout.write(stringifyJson(await diffFrames(nativePath, browserPath, directory)) + '\n');
}
