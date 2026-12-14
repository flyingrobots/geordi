import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseJson, stringifyJson } from '../../scripts/lib/contract-gate/json.mjs';

const root = new URL('../../', import.meta.url);
const load = (name) => readFile(new URL(name, root));
const hello = await load('fixtures/render-everywhere/hello-panel/scene.geordi.json');
const manifest = parseJson(await load('fixtures/render-everywhere/frame-hashes.geordi.json'));
const fixture = parseJson(await load('fixtures/render-everywhere/hello-panel/fixture.json'));
const composite = await load('fixtures/render-everywhere/composite/scene.geordi.json');
const wasm = await WebAssembly.compile(await load('target/wasm32-unknown-unknown/browser-wasm/geordi_raster_wasm.wasm'));

test('standalone release module renders the manifest golden and returns typed failures', async () => {
  assert.deepEqual(WebAssembly.Module.imports(wasm), []);
  const { exports: api } = await WebAssembly.instantiate(wasm);
  function upload(bytes) {
    assert.equal(api.alloc_input(bytes.length), 0);
    const view = new Uint8Array(api.memory.buffer, api.input_ptr(), bytes.length);
    view.set(bytes);
    return api.render_ir(bytes.length);
  }
  function noFrame() {
    for (const key of ['frame_width', 'frame_height', 'frame_bytes', 'frame_hash', 'frame_bytes_len', 'frame_hash_len']) {
      assert.equal(api[key](), 0, key);
    }
  }
  noFrame();
  assert.equal(upload(hello), 0);
  assert.equal(api.frame_width(), fixture.canvas.width);
  assert.equal(api.frame_height(), fixture.canvas.height);
  const hash = new TextDecoder().decode(new Uint8Array(api.memory.buffer, api.frame_hash(), api.frame_hash_len()));
  assert.equal(hash, manifest.find((entry) => entry.id === fixture.id).hash);
  assert.equal(api.frame_bytes_len(), fixture.canvas.width * fixture.canvas.height * 4);
  const frame = new Uint8Array(api.memory.buffer, api.frame_bytes(), api.frame_bytes_len());
  for (const { x, y, rgba } of fixture.pixelProbes) {
    const at = (y * fixture.canvas.width + x) * 4;
    assert.deepEqual(Array.from(frame.subarray(at, at + 4)), rgba);
  }
  const wide = parseJson(hello);
  wide.nodes[0].props.width = 2 ** 32;
  wide.nodes[0].props.height = 2 ** 32;
  assert.equal(upload(new TextEncoder().encode(stringifyJson(wide))), 0);
  const clippedHash = new TextDecoder().decode(new Uint8Array(api.memory.buffer, api.frame_hash(), api.frame_hash_len()));
  assert.equal(clippedHash, hash);
  assert.equal(upload(hello), 0);
  assert.equal(api.render_ir(hello.length + 1), 2);
  noFrame();
  assert.equal(api.render_ir(hello.length), 0);
  assert.equal(api.alloc_input(0xffff_ffff), 1);
  assert.equal(api.input_ptr(), 0);
  noFrame();
  assert.equal(api.render_ir(1), 2);
  assert.equal(upload(new Uint8Array()), 3);
  for (const [change, status] of [
    [(ir) => { ir.scene.width = -1; }, 4],
    [(ir) => { ir.scene.width = -3000; ir.scene.height = -3000; }, 4],
    [(ir) => { ir.requires.push('shape.image'); }, 5],
    [(ir) => { ir.scene.width = 4_194_305; }, 6],
    [(ir) => { ir.scene.width = 1.5; }, 8],
  ]) {
    const ir = parseJson(hello);
    change(ir);
    assert.equal(upload(new TextEncoder().encode(stringifyJson(ir))), status);
    noFrame();
  }
  assert.equal(upload(composite), 7);
  noFrame();
  let seed = 0x8237;
  for (let length = 1; length <= 256; length++) {
    const bytes = Uint8Array.from({ length }, () => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed >>> 24;
    });
    assert.equal(upload(bytes), 3);
    noFrame();
  }
  assert.equal(upload(hello), 0);
});

test('strict text renders both native goldens, invalidates failed frames and recovers', async () => {
  const { exports: api } = await WebAssembly.instantiate(wasm);
  const dir = 'fixtures/render-everywhere/strict-text';
  function render(fixtureBytes, evidenceBytes) {
    assert.equal(api.alloc_input(fixtureBytes.length + evidenceBytes.length), 0);
    const target = new Uint8Array(api.memory.buffer, api.input_ptr());
    target.set(fixtureBytes);
    target.set(evidenceBytes, fixtureBytes.length);
    return api.render_strict_text(fixtureBytes.length, evidenceBytes.length);
  }

  for (const name of ['geordi', 'text-0123']) {
    const fixtureBytes = await load(`${dir}/${name}.strict-text.geordi.json`);
    const evidenceBytes = await load(`${dir}/${name}.outline-evidence.geordi.json`);
    const golden = manifest.find(entry => entry.id === parseJson(fixtureBytes).id);
    assert.equal(render(fixtureBytes, evidenceBytes), 0);
    assert.equal(api.frame_width(), golden.width);
    assert.equal(api.frame_height(), golden.height);
    assert.equal(new TextDecoder().decode(new Uint8Array(api.memory.buffer, api.frame_hash(), api.frame_hash_len())), golden.hash);
    assert.equal(api.render_strict_text(fixtureBytes.length, evidenceBytes.length + 1), 2);
    assert.equal(api.frame_bytes_len(), 0);
    assert.equal(api.frame_hash_len(), 0);
    assert.equal(render(fixtureBytes, new Uint8Array([255])), 3);
  }

  const geordi = await load(`${dir}/geordi.strict-text.geordi.json`);
  const evidence = await load(`${dir}/geordi.outline-evidence.geordi.json`);
  for (const name of ['bad-outline-command', 'missing-glyph-evidence', 'unknown-glyph-evidence', 'unsupported-paint']) {
    assert.equal(render(geordi, await load(`${dir}/failures/${name}.outline-evidence.geordi.json`)), 8, name);
    assert.equal(api.frame_bytes_len(), 0);
  }
  const large = parseJson(geordi);
  large.lineBoxes[0].width = 640_000_000;
  assert.equal(render(new TextEncoder().encode(stringifyJson(large)), evidence), 6);
  assert.equal(api.frame_hash_len(), 0);
  assert.equal(render(geordi, evidence), 0);
});
