import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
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
  await mkdir(directory, { recursive: true });
  const mask = await open(join(directory, 'diff.svg'), 'w');
  let firstDifference = null;
  let differentPixels = 0;
  try {
    await mask.writeFile(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" shape-rendering="crispEdges">\n`);
    await mask.writeFile('<rect width="100%" height="100%" fill="black"/><g fill="red">\n');
    let paths = '';
    for (let y = 0; y < height; y++) {
      const rowWidth = Math.max(y < native.height ? native.width : 0, y < browser.height ? browser.width : 0);
      let start = -1;
      for (let x = 0; x <= rowWidth; x++) {
        const a = pixelOffset(native, x, y);
        const b = pixelOffset(browser, x, y);
        const different = x < rowWidth && (a < 0 || b < 0 || native.bytes.readUInt32LE(a) !== browser.bytes.readUInt32LE(b));
        if (different) {
          if (start < 0) start = x;
          differentPixels++;
          firstDifference ??= { x, y, native: sample(native, a), browser: sample(browser, b) };
        } else if (start >= 0) {
          paths += `<rect x="${start}" y="${y}" width="${x - start}" height="1"/>\n`;
          start = -1;
          if (paths.length >= 65_536) {
            await mask.writeFile(paths);
            paths = '';
          }
        }
      }
    }
    await mask.writeFile(paths + '</g></svg>\n');
  } finally {
    await mask.close();
  }
  const report = {
    native: { width: native.width, height: native.height },
    browser: { width: browser.width, height: browser.height },
    differentPixels, firstDifference,
  };
  await writeFile(join(directory, 'diff.json'), stringifyJson(report) + '\n');
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 5) throw new FrameDiffInputError('usage: diff-frames.mjs NATIVE.rgba BROWSER.rgba OUTPUT_DIRECTORY');
  const [, , nativePath, browserPath, directory] = process.argv;
  process.stdout.write(stringifyJson(await diffFrames(nativePath, browserPath, directory)) + '\n');
}
