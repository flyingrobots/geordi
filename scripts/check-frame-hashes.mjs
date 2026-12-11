import { readFileSync } from "node:fs";

import { parseJson } from "./lib/contract-gate/json.mjs";

class FrameHashManifestError extends Error {}

const version = "geordi-frame-hash-manifest/1";
const defaultManifest = new URL("../fixtures/render-everywhere/frame-hashes.geordi.json", import.meta.url);

function token(value) {
  return typeof value === "string" && value.length > 0 && !/\s/u.test(value);
}

function digest(value) {
  return typeof value === "string" && value.length === 71 && /^sha256:[0-9a-f]{64}$/u.test(value);
}

function dimension(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;
}

function expectedHashes(path) {
  const manifest = parseJson(readFileSync(path, "utf8"));
  if (!Array.isArray(manifest) || manifest[0] !== version) {
    throw new FrameHashManifestError(`expected a flat manifest beginning with ${version}`);
  }
  const expected = new Map();
  for (const [index, entry] of manifest.entries()) {
    if (index === 0) continue;
    if (!entry || !token(entry.id) || !token(entry.profile) ||
        !dimension(entry.width) || !dimension(entry.height) || !digest(entry.hash)) {
      throw new FrameHashManifestError(`invalid manifest entry at index ${index}`);
    }
    if (expected.has(entry.id)) throw new FrameHashManifestError(`duplicate manifest id: ${entry.id}`);
    expected.set(entry.id, entry.hash);
  }
  return expected;
}

function check(expected, input) {
  const seen = new Set();
  for (const [index, row] of input.split("\n").entries()) {
    const line = row.trim();
    if (!line) continue;
    const fields = line.split(/\s+/u);
    const [id, hash] = fields;
    if (fields.length !== 2 || !digest(hash)) {
      throw new FrameHashManifestError(`invalid observed line ${index + 1}: expected <id> <sha256:hex>`);
    }
    if (seen.has(id)) throw new FrameHashManifestError(`duplicate observed id: ${id}`);
    if (!expected.has(id)) throw new FrameHashManifestError(`extra observed id: ${id}`);
    if (hash !== expected.get(id)) {
      throw new FrameHashManifestError(`${id}: expected ${expected.get(id)}, observed ${hash}`);
    }
    seen.add(id);
  }
  for (const id of expected.keys()) {
    if (!seen.has(id)) throw new FrameHashManifestError(`missing observed id: ${id}`);
  }
}

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--manifest")) {
    throw new FrameHashManifestError("usage: node scripts/check-frame-hashes.mjs [--manifest PATH]");
  }
  check(expectedHashes(args[1] ?? defaultManifest), readFileSync(0, "utf8"));
} catch (error) {
  process.stderr.write(`check-frame-hashes: ${error.message}\n`);
  process.exitCode = 1;
}
