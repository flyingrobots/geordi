import { readFileSync } from "node:fs";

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
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(manifest) || manifest[0] !== version) {
    throw new Error(`expected a flat manifest beginning with ${version}`);
  }
  const expected = new Map();
  for (const [index, entry] of manifest.entries()) {
    if (index === 0) continue;
    if (!entry || !token(entry.id) || !token(entry.profile) ||
        !dimension(entry.width) || !dimension(entry.height) || !digest(entry.hash)) {
      throw new Error(`invalid manifest entry at index ${index}`);
    }
    if (expected.has(entry.id)) throw new Error(`duplicate manifest id: ${entry.id}`);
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
      throw new Error(`invalid observed line ${index + 1}: expected <id> <sha256:hex>`);
    }
    if (seen.has(id)) throw new Error(`duplicate observed id: ${id}`);
    if (!expected.has(id)) throw new Error(`extra observed id: ${id}`);
    if (hash !== expected.get(id)) {
      throw new Error(`${id}: expected ${expected.get(id)}, observed ${hash}`);
    }
    seen.add(id);
  }
  for (const id of expected.keys()) {
    if (!seen.has(id)) throw new Error(`missing observed id: ${id}`);
  }
}

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--manifest")) {
    throw new Error("usage: node scripts/check-frame-hashes.mjs [--manifest PATH]");
  }
  check(expectedHashes(args[1] ?? defaultManifest), readFileSync(0, "utf8"));
} catch (error) {
  console.error(`check-frame-hashes: ${error.message}`);
  process.exitCode = 1;
}
