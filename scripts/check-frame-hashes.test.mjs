import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { parseJson, stringifyJson } from "./lib/contract-gate/json.mjs";

const script = fileURLToPath(new URL("./check-frame-hashes.mjs", import.meta.url));
const vectorFile = new URL("../fixtures/render-everywhere/frame-hash-vectors.geordi.json", import.meta.url);
const vectors = parseJson(readFileSync(vectorFile, "utf8")).vectors;
const entries = vectors.slice(0, 2).map(({ width, height, digest }, index) => ({
  id: `vector-${index}`, profile: "geordi-raster-integer/1", width, height, hash: digest,
}));
const version = "geordi-frame-hash-manifest/1";
const lines = entries.map(({ id, hash }) => `${id} ${hash}`);

function run(t, manifest, input) {
  const dir = mkdtempSync(join(tmpdir(), "geordi-frame-hashes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "manifest.json");
  writeFileSync(path, stringifyJson(manifest));
  const result = spawnSync(process.execPath, [script, "--manifest", path], { input, cwd: dir, encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

test("accepts exact, reordered observations with trailing whitespace and CRLF", (t) => {
  const result = run(t, [version, ...entries], `${lines[1]} \t\r\n${lines[0]}\r\n`);
  assert.equal(result.status, 0, result.stderr);
});

for (const [name, input, error] of [
  ["missing", lines[0], /missing observed id: vector-1/u],
  ["extra", [...lines, `unknown ${entries[0].hash}`].join("\n"), /extra observed id: unknown/u],
  ["different", `vector-0 ${entries[1].hash}\n${lines[1]}`, /vector-0: expected sha256:.*observed sha256:/u],
  ["duplicate observation", [...lines, lines[0]].join("\n"), /duplicate observed id: vector-0/u],
  ["malformed observation", `${lines[0]} extra-field`, /invalid observed line 1/u],
]) {
  test(`rejects ${name}`, (t) => {
    const result = run(t, [version, ...entries], input);
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
  });
}

test("a manifest with no entries matches empty observations", (t) => {
  assert.equal(run(t, [version], "").status, 0);
  assert.match(run(t, [version], lines[0]).stderr, /extra observed id/u);
});

test("rejects invalid manifest versions, duplicate ids and invalid metadata", (t) => {
  for (const [manifest, error] of [
    [[], /expected a flat manifest/u],
    [[version, entries[0], entries[0]], /duplicate manifest id/u],
    [[version, { ...entries[0], width: -1 }], /invalid manifest entry/u],
  ]) {
    const result = run(t, manifest, "");
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
  }
});

test("the default CLI resolves the repository manifest from outside the checkout", (t) => {
  const manifest = new URL("../fixtures/render-everywhere/frame-hashes.geordi.json", import.meta.url);
  const [, ...goldens] = parseJson(readFileSync(manifest, "utf8"));
  const input = goldens.map(({ id, hash }) => `${id} ${hash}`).join("\n");
  const dir = mkdtempSync(join(tmpdir(), "geordi-frame-hashes-cwd-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [script], { input, cwd: dir, encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});
