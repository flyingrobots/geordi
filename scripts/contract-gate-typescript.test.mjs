// Tests of the contract gate's TypeScript surface (flyingrobots/geordi#219): the public
// TypeScript API of each published package, computed from each tree's own sources by the
// TypeScript compiler's type checker and compared with the base like the other surfaces.
// Every line the gate writes, on stdout and stderr, is validated against the schema it names.
//
//   node --test scripts/contract-gate-typescript.test.mjs
//
// The trees are small synthetic repositories with one or two packages under packages/. The
// last test runs the gate over this repository's own published packages.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';

import { loadSchemaDirectory, validateJsonSchema } from './lib/json-schema-subset.mjs';
import { parseJson, stringifyJson } from './lib/contract-gate/json.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const GATE = join(REPO_ROOT, 'scripts', 'contract-gate.mjs');
const SCHEMAS = loadSchemaDirectory(join(REPO_ROOT, 'schemas', 'geordi-contract-gate'));
const SCRATCH = mkdtempSync(join(tmpdir(), 'geordi-contract-gate-ts-test-'));

after(() => rmSync(SCRATCH, { recursive: true, force: true }));

let counter = 0;
function scratchDir(name) {
  counter += 1;
  const dir = join(SCRATCH, `${String(counter)}-${name}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeTree(dir, files, transform = (text) => text) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      continue;
    }
    const absolute = join(dir, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, transform(typeof content === 'string' ? content : `${stringifyJson(content, 2)}\n`));
  }
  return dir;
}

/** Parse a stream as JSON Lines and validate each line against the schema its `_schema` names. */
function parseLines(text, stream) {
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const record = parseJson(line);
      const schema = SCHEMAS.get(record?._schema?.id);
      assert.ok(schema !== undefined, `${stream} line names no declared schema: ${line}`);
      assert.equal(record._schema.version, schema['x-schema-version'], line);
      validateJsonSchema(schema, record);
      return record;
    });
}

function runGate(args) {
  const result = spawnSync(process.execPath, [GATE, ...args], { encoding: 'utf8', cwd: REPO_ROOT, timeout: 600_000 });
  const stdout = parseLines(result.stdout, 'stdout');
  const stderr = parseLines(result.stderr, 'stderr');
  const of = (kind) => stdout.filter((line) => line.kind === kind);
  return {
    status: result.status,
    stdout,
    stderr,
    differences: of('difference'),
    violations: of('violation'),
    contracts: of('contract'),
    coverage: of('coverage'),
    result: of('result')[0],
    raw: result,
  };
}

function compare(baseFiles, headFiles, options = {}) {
  const base = writeTree(scratchDir('base'), baseFiles);
  const head = writeTree(scratchDir('head'), headFiles, options.headTransform);
  return runGate(['--base-dir', base, '--head-dir', head]);
}

const TSCONFIG = {
  compilerOptions: {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'bundler',
    lib: ['ES2022'],
    strict: true,
    outDir: './dist',
    rootDir: './src',
    types: [],
    skipLibCheck: true,
  },
  include: ['src/**/*'],
};

const CONTRACT = '@demo/api/0';
const DEP_CONTRACT = '@demo/dep/0';

/** A published package at packages/<dir>: manifest, tsconfig and `src` files. */
function pkg(dir, name, sources, manifest = {}) {
  const files = {
    [`packages/${dir}/package.json`]: {
      name,
      version: '0.1.0',
      type: 'module',
      exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
      scripts: { build: 'tsc' },
      ...manifest,
    },
    [`packages/${dir}/tsconfig.json`]: TSCONFIG,
  };
  for (const [path, text] of Object.entries(sources)) {
    files[`packages/${dir}/src/${path}`] = text;
  }
  return files;
}

function registry(extra = {}) {
  return {
    registryVersion: 'geordi-contract-registry/1',
    contracts: [],
    messageSchemaFamilies: [],
    ungated: [],
    typescriptPackages: { directory: 'packages', status: 'draft', statusEvidence: 'test fixture' },
    ...extra,
  };
}

const API_INDEX = [
  'export interface Options {',
  '  readonly size: number;',
  '  label?: string;',
  '}',
  'export type Mode = "fast" | "exact";',
  'export function render(options: Options): string {',
  '  return String(options.size);',
  '}',
  'export function parse(text: string): number;',
  'export function parse(text: string, radix: number): number;',
  'export function parse(text: string | Uint8Array, radix?: number | bigint): number {',
  '  return Number.parseInt(String(text), Number(radix ?? 10));',
  '}',
  'export const VERSION = "1";',
  'export class Renderer {',
  '  constructor(readonly mode: Mode) {}',
  '  draw(): void {}',
  '}',
  'export { helper } from "./helper.js";',
  'export * from "./more.js";',
  '',
].join('\n');

const HELPER = 'export function helper(value: number): number {\n  return value + 1;\n}\nexport function internalOnly(): void {}\n';
const MORE = 'export const MORE = 2;\nexport interface More {\n  more: number;\n}\n';

function apiTree(index = API_INDEX, extra = {}) {
  return {
    'contracts/registry.json': registry(),
    ...pkg('api', '@demo/api', { 'index.ts': index, 'helper.ts': HELPER, 'more.ts': MORE }),
    ...extra,
  };
}

function record(contract, change, extra = {}) {
  return {
    contract,
    change,
    summary: `test change to ${contract}`,
    why: 'test',
    references: ['flyingrobots/geordi#219'],
    ...extra,
  };
}

function codes(run) {
  return run.violations.map((violation) => violation.code).sort();
}

function differenceOf(run, item) {
  return run.differences.find((line) => line.surface === 'typescript-api' && line.item === item);
}

function edit(text, from, to) {
  assert.ok(text.includes(from), `fixture does not contain ${from}`);
  return text.replace(from, to);
}

test('an unchanged package passes with no record, and its coverage names the typescript-api surface', () => {
  const run = compare(apiTree(), apiTree());
  assert.equal(run.status, 0, run.raw.stdout + run.raw.stderr);
  assert.equal(run.differences.length, 0);
  const coverage = run.coverage.find((line) => line.contract === CONTRACT);
  assert.deepEqual(coverage.surfaces, ['typescript-api']);
  assert.equal(coverage.gated, true);
});

test('golden: a removed export fails without a change record and names the item', () => {
  const head = apiTree(edit(API_INDEX, 'export const VERSION = "1";\n', ''));
  const run = compare(apiTree(), head);
  assert.equal(run.status, 1, run.raw.stdout + run.raw.stderr);
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  const removed = differenceOf(run, 'export VERSION');
  assert.equal(removed.change, 'removed');
  assert.equal(removed.classification, 'breaking');
  assert.equal(removed.contract, CONTRACT);
  assert.equal(run.differences.length, 1, stringifyJson(run.differences));
  assert.equal(run.contracts.find((line) => line.contract === CONTRACT).classification, 'breaking');
  assert.equal(run.stderr.at(-1).code, 'GEORDI_E_CONTRACT_GATE_FAILED');

  const understated = compare(apiTree(), { ...head, 'contracts/changes/2026-11-23-demo.json': record(CONTRACT, 'additive') });
  assert.deepEqual(codes(understated), ['GEORDI_E_CONTRACT_RECORD_UNDERSTATED']);
  const recorded = compare(apiTree(), { ...head, 'contracts/changes/2026-11-23-demo.json': record(CONTRACT, 'breaking') });
  assert.equal(recorded.status, 0, recorded.raw.stdout + recorded.raw.stderr);
});

test('a renamed export is a removed export and an added one', () => {
  const run = compare(apiTree(), apiTree(edit(API_INDEX, 'export function render(', 'export function draw(')));
  assert.equal(differenceOf(run, 'export render').classification, 'breaking');
  assert.equal(differenceOf(run, 'export draw').classification, 'additive');
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
});

test('a changed function signature is breaking and shows both signatures', () => {
  const run = compare(apiTree(), apiTree(edit(API_INDEX, 'export function render(options: Options): string {', 'export function render(options: Options, scale: number): string {')));
  const changed = differenceOf(run, 'signature render');
  assert.equal(changed.change, 'changed');
  assert.equal(changed.classification, 'breaking');
  assert.equal(changed.before, '(Options) => string');
  assert.equal(changed.after, '(Options, number) => string');
});

test('renaming a parameter is not a difference, but narrowing its type is', () => {
  const renamed = compare(apiTree(), apiTree(edit(API_INDEX, 'render(options: Options): string {\n  return String(options.size);', 'render(input: Options): string {\n  return String(input.size);')));
  assert.equal(renamed.differences.length, 0, stringifyJson(renamed.differences));
  const helperNarrowed = compare(apiTree(), { ...apiTree(), 'packages/api/src/helper.ts': edit(HELPER, 'helper(value: number)', 'helper(value: 1 | 2)') });
  const changed = differenceOf(helperNarrowed, 'signature helper');
  assert.equal(changed.classification, 'breaking');
  assert.equal(changed.before, '(number) => number');
  assert.equal(changed.after, '(1 | 2) => number');
});

test('an added export is additive and passes with an additive record', () => {
  const head = apiTree(`${API_INDEX}export function extra(): void {}\n`);
  const run = compare(apiTree(), head);
  const added = differenceOf(run, 'export extra');
  assert.equal(added.change, 'added');
  assert.equal(added.classification, 'additive');
  assert.equal(run.contracts.find((line) => line.contract === CONTRACT).classification, 'additive');
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  const recorded = compare(apiTree(), { ...head, 'contracts/changes/2026-11-23-demo.json': record(CONTRACT, 'additive') });
  assert.equal(recorded.status, 0, recorded.raw.stdout + recorded.raw.stderr);
});

test('a type-only export is recorded as a type, and making a value export type-only is breaking', () => {
  const typeOnly = 'export type { Renderer as RendererType } from "./index.js";\n';
  const base = apiTree(API_INDEX, { 'packages/api/src/types.ts': typeOnly });
  const withTypes = (tree) => ({ ...tree, 'packages/api/src/index.ts': `${tree['packages/api/src/index.ts']}export type { RendererType } from "./types.js";\n` });
  const added = compare(base, withTypes(base));
  const line = differenceOf(added, 'export RendererType');
  assert.equal(line.classification, 'additive');
  assert.equal(line.after, 'class, type only');

  const head = apiTree(edit(API_INDEX, 'export class Renderer', 'class Renderer').concat('export type { Renderer };\n'));
  const run = compare(apiTree(), head);
  const changed = differenceOf(run, 'export Renderer');
  assert.equal(changed.change, 'changed');
  assert.equal(changed.classification, 'breaking');
  assert.equal(changed.before, 'class');
  assert.equal(changed.after, 'class, type only');

  const star = compare(apiTree(), apiTree(edit(API_INDEX, 'export * from "./more.js";', 'export type * from "./more.js";')));
  assert.equal(differenceOf(star, 'export MORE').classification, 'breaking');
  assert.equal(differenceOf(star, 'export More'), undefined, 'an interface is a type either way');
});

test('re-exports are followed: a re-exported item is compared, and dropping a re-export is breaking', () => {
  const changed = compare(apiTree(), { ...apiTree(), 'packages/api/src/helper.ts': edit(HELPER, '): number {', '): string {').replace('return value + 1;', 'return String(value);') });
  assert.equal(differenceOf(changed, 'signature helper').classification, 'breaking');

  const dropped = compare(apiTree(), apiTree(edit(API_INDEX, 'export { helper } from "./helper.js";\n', '')));
  assert.equal(differenceOf(dropped, 'export helper').classification, 'breaking');

  const starChanged = compare(apiTree(), { ...apiTree(), 'packages/api/src/more.ts': edit(MORE, 'more: number;', 'more: string;') });
  assert.equal(differenceOf(starChanged, 'member More.more').classification, 'breaking');
  assert.equal(differenceOf(changed, 'export internalOnly'), undefined, 'a function the entry does not re-export is not public');
});

test('an overload: adding one is additive, changing one is breaking', () => {
  const added = compare(apiTree(), apiTree(edit(API_INDEX, 'export function parse(text: string): number;', 'export function parse(text: string): number;\nexport function parse(text: Uint8Array): number;')));
  const line = differenceOf(added, 'signature parse');
  assert.equal(line.change, 'added');
  assert.equal(line.classification, 'additive');
  assert.equal(line.after, '(Uint8Array<ArrayBufferLike>) => number');

  const changed = compare(apiTree(), apiTree(edit(API_INDEX, 'export function parse(text: string, radix: number): number;', 'export function parse(text: string, radix: bigint): number;')));
  const kinds = changed.differences.filter((entry) => entry.item === 'signature parse').map((entry) => `${entry.change}:${entry.classification}`).sort();
  assert.deepEqual(kinds, ['added:additive', 'removed:breaking']);
  assert.equal(changed.contracts.find((entry) => entry.contract === CONTRACT).classification, 'breaking');
});

test('interface members: a new optional property is additive; a required, removed or re-typed one is breaking', () => {
  const optional = compare(apiTree(), apiTree(edit(API_INDEX, '  label?: string;', '  label?: string;\n  color?: string;')));
  assert.equal(differenceOf(optional, 'member Options.color').classification, 'additive');
  const required = compare(apiTree(), apiTree(edit(API_INDEX, '  label?: string;', '  label?: string;\n  color: string;')));
  assert.equal(differenceOf(required, 'member Options.color').classification, 'breaking');
  const removed = compare(apiTree(), apiTree(edit(API_INDEX, '  label?: string;\n', '')));
  assert.equal(differenceOf(removed, 'member Options.label').classification, 'breaking');
  const retyped = compare(apiTree(), apiTree(edit(API_INDEX, '  readonly size: number;', '  readonly size: bigint;').replace('String(options.size)', 'options.size.toString()')));
  const line = differenceOf(retyped, 'member Options.size');
  assert.equal(line.classification, 'breaking');
  assert.equal(line.before, 'readonly size: number');
  assert.equal(line.after, 'readonly size: bigint');
  const method = compare(apiTree(), apiTree(edit(API_INDEX, '  draw(): void {}', '  draw(): void {}\n  clear(): void {}')));
  assert.equal(differenceOf(method, 'member Renderer.clear').classification, 'additive', 'a method added to a class is additive');
});

test('an inferred type is compared, so a change that leaves the declaration text alone is seen', () => {
  const run = compare(apiTree(), apiTree(edit(API_INDEX, 'export const VERSION = "1";', 'export const VERSION = "2";')));
  const line = differenceOf(run, 'export VERSION');
  assert.equal(line.change, 'changed');
  assert.equal(line.classification, 'breaking');
  assert.equal(line.before, 'const "1"');
  assert.equal(line.after, 'const "2"');
});

test('the base resolves workspace packages to its own sources, not to the head\'s', () => {
  // @demo/api re-exports a constant whose type is inferred from @demo/dep. Only dep changes, so
  // api's source text is identical in both trees; api's API differs only if each tree's api
  // resolved its own dep.
  const tree = (value) => ({
    'contracts/registry.json': registry(),
    ...pkg('api', '@demo/api', { 'index.ts': 'import { DEP } from "@demo/dep";\nexport const FROM_DEP = DEP;\n' }),
    ...pkg('dep', '@demo/dep', { 'index.ts': `export const DEP = ${value} as const;\n` }),
  });
  const run = compare(tree('1'), tree('2'));
  const line = differenceOf(run, 'export FROM_DEP');
  assert.equal(line.contract, CONTRACT);
  assert.equal(line.before, 'const 1');
  assert.equal(line.after, 'const 2');
  assert.equal(run.differences.find((entry) => entry.contract === DEP_CONTRACT).item, 'export DEP');
});

test('a subpath export is its own entry point; removing it is breaking; a non-TypeScript export is recorded by target', () => {
  const manifest = {
    exports: {
      '.': { types: './dist/index.d.ts', import: './dist/index.js' },
      './node': { types: './dist/node.d.ts', import: './dist/node.js' },
      './data.json': './data/data.json',
    },
  };
  const tree = (withNode) => ({
    'contracts/registry.json': registry(),
    ...pkg('api', '@demo/api', { 'index.ts': 'export const A = 1;\n', 'node.ts': 'export function onNode(): void {}\n' }, withNode ? manifest : { exports: { '.': manifest.exports['.'], './data.json': manifest.exports['./data.json'] } }),
  });
  const same = compare(tree(true), tree(true));
  assert.equal(same.status, 0, same.raw.stdout + same.raw.stderr);
  const run = compare(tree(true), tree(false));
  assert.equal(differenceOf(run, 'entry ./node').classification, 'breaking');
  assert.equal(differenceOf(run, 'export ./node:onNode').classification, 'breaking');
  const retargeted = tree(true);
  retargeted['packages/api/package.json'] = { ...retargeted['packages/api/package.json'], exports: { ...manifest.exports, './data.json': './data/other.json' } };
  const moved = compare(tree(true), retargeted);
  const line = differenceOf(moved, 'entry ./data.json');
  assert.equal(line.classification, 'unknown');
  assert.equal(line.treatedAs, 'breaking');
});

test('a new package with no base is a new contract that needs a record', () => {
  const head = { ...apiTree(), ...pkg('dep', '@demo/dep', { 'index.ts': 'export const DEP = 1;\n' }) };
  const run = compare(apiTree(), head);
  const contract = run.contracts.find((line) => line.contract === DEP_CONTRACT);
  assert.equal(contract.state, 'new');
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  const recorded = compare(apiTree(), { ...head, 'contracts/changes/2026-11-23-dep.json': record(DEP_CONTRACT, 'additive') });
  assert.equal(recorded.status, 0, recorded.raw.stdout + recorded.raw.stderr);
});

test('a private package is not published and has no TypeScript contract', () => {
  const head = { ...apiTree(), ...pkg('tool', '@demo/tool', { 'index.ts': 'export const T = 1;\n' }, { private: true }) };
  const run = compare(apiTree(), head);
  assert.equal(run.status, 0, run.raw.stdout + run.raw.stderr);
  assert.equal(run.contracts.some((line) => line.contract.startsWith('@demo/tool')), false);
});

test('anti-evasion: a pin or stored snapshot edited in the head does not satisfy the gate', () => {
  // The base pins the export list in a file, as scripts/smoke-package-exports.mjs does. The head
  // removes an export, edits the pin to match, and adds a "snapshot" of the new API. The gate
  // reads neither: both snapshots are computed from source.
  const pin = (names) => `${stringifyJson({ exports: names }, 2)}\n`;
  const base = apiTree(API_INDEX, { 'contracts/typescript-api/demo-api.json': pin(['VERSION', 'render']) });
  const head = apiTree(edit(API_INDEX, 'export const VERSION = "1";\n', ''), {
    'contracts/typescript-api/demo-api.json': pin(['render']),
    'packages/api/api-snapshot.json': pin(['render']),
  });
  const run = compare(base, head);
  assert.equal(run.status, 1);
  assert.equal(differenceOf(run, 'export VERSION').classification, 'breaking');
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);

  // Marking the package private, or dropping the TypeScript section of the registry, removes the
  // contract, which is itself a breaking difference that needs a record.
  const hidden = compare(apiTree(), apiTree(API_INDEX, { 'packages/api/package.json': { ...apiTree()['packages/api/package.json'], private: true } }));
  assert.equal(hidden.contracts.find((line) => line.contract === CONTRACT).state, 'removed');
  assert.deepEqual(codes(hidden), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  const unregistered = compare(apiTree(), apiTree(API_INDEX, { 'contracts/registry.json': { ...registry(), typescriptPackages: undefined } }));
  assert.equal(unregistered.contracts.find((line) => line.contract === CONTRACT).state, 'removed');
  assert.deepEqual(codes(unregistered), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
});

test('line endings and file creation order do not change the snapshot', () => {
  const reversed = Object.fromEntries(Object.entries(apiTree()).reverse());
  const run = compare(apiTree(), reversed, { headTransform: (text) => text.replace(/\n/gu, '\r\n') });
  assert.equal(run.status, 0, run.raw.stdout + run.raw.stderr);
  assert.equal(run.differences.length, 0, stringifyJson(run.differences));
});

test('a package whose program has a compiler error fails closed with a schema-tagged error', () => {
  const run = compare(apiTree(), apiTree(`${API_INDEX}export const broken: number = "text";\n`));
  assert.equal(run.status, 1);
  const error = run.stderr.at(-1);
  assert.equal(error.code, 'GEORDI_E_CONTRACT_GATE_SNAPSHOT');
  assert.match(error.message, /@demo\/api/u);
  assert.match(error.message, /TS2322/u);
  assert.equal(run.result, undefined, 'no result line: the comparison did not run');
});

test('an import that resolves to a workspace symlink outside node_modules fails closed', () => {
  // The tree imports a package it does not contain. The installed repository links that name
  // to its own workspace sources; using them would compare against the head's code, so the
  // gate refuses instead.
  const run = compare(apiTree(), apiTree(`${API_INDEX}export type { GeordiScene } from "@flyingrobots/geordi-core";\n`));
  assert.equal(run.status, 1);
  const error = run.stderr.at(-1);
  assert.equal(error.code, 'GEORDI_E_CONTRACT_GATE_SNAPSHOT');
  assert.match(error.message, /@flyingrobots\/geordi-core resolves outside node_modules/u);
});

test('an exported type that maps to no source fails closed', () => {
  const run = compare(apiTree(), apiTree(API_INDEX, { 'packages/api/package.json': { ...apiTree()['packages/api/package.json'], exports: { '.': { types: './dist/missing.d.ts' } } } }));
  assert.equal(run.stderr.at(-1).code, 'GEORDI_E_CONTRACT_GATE_SNAPSHOT');
  assert.match(run.stderr.at(-1).message, /maps to no TypeScript source/u);
});

test('this repository\'s published packages are snapshotted from a git tree extracted blob by blob', () => {
  // --base HEAD and --head HEAD extract HEAD under target/contract-gate/trees/, where no package
  // has node_modules or dist/: the snapshot needs only the tree's sources and the installed deps.
  const run = runGate(['--base', 'HEAD', '--head', 'HEAD']);
  assert.equal(run.status, 0, run.raw.stdout + run.raw.stderr);
  assert.equal(run.differences.length, 0, stringifyJson(run.differences.slice(0, 5)));
  const packages = run.coverage.filter((line) => line.surfaces.includes('typescript-api')).map((line) => line.contract);
  assert.ok(packages.includes('@flyingrobots/geordi-core/0'), packages.join(', '));
  assert.ok(packages.includes('@flyingrobots/geordi-bijou-gpu/0'), packages.join(', '));
  assert.equal(packages.length, 10, packages.join(', '));
});

test('runtime export conditions survive independently of declarations', () => {
  const tree = (runtime) => apiTree(API_INDEX, {
    'packages/api/package.json': {
      ...apiTree()['packages/api/package.json'],
      exports: { '.': { types: './dist/index.d.ts', ...runtime } },
    },
  });
  const esm = { import: './dist/index.js' };
  for (const fallback of [{}, { require: './dist/index.cjs' }]) {
    const lost = compare(tree({ ...esm, ...fallback }), tree(fallback));
    assert.equal(differenceOf(lost, 'entry .')?.classification, 'breaking');
    assert.deepEqual(codes(lost), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  }
  assert.deepEqual(compare(tree(esm), tree({ default: esm.import })).differences.map((d) => d.classification), ['additive']);
  const fallbackArray = { import: [{ node: null, default: './dist/index.js' }, './dist/other.js'] };
  assert.deepEqual(compare(tree(esm), tree(fallbackArray)).differences, []);
});

test('reordering retained overloads is breaking', () => {
  const first = 'export declare function parse(x: string): 1;';
  const second = 'export declare function parse(x: string | number): 2;';
  const run = compare(apiTree([first, second].join('\n')), apiTree([second, first].join('\n')));
  assert.equal(differenceOf(run, 'signature parse')?.classification, 'breaking');
});

test('namespace members include values, types, and nested re-exports', () => {
  const index = 'export * as api from "./names.js";';
  const tree = (contents) => apiTree(index, {
    'packages/api/src/names.ts': contents + '\nexport * as nested from "./names.js";',
  });
  const run = compare(tree('export declare function run(): void; export interface Options {}'), tree('export {};'));
  assert.equal(differenceOf(run, 'export api.run')?.classification, 'breaking');
  assert.equal(differenceOf(run, 'export api.Options')?.classification, 'breaking');
  const nested = (qualifier) => apiTree(index, {
    'packages/api/src/names.ts': 'export * as nested from "./leaf.js";',
    'packages/api/src/leaf.ts': 'export ' + qualifier + '{ Renderer } from "./renderer.js";',
    'packages/api/src/renderer.ts': 'export class Renderer {}',
  });
  const typeOnly = compare(nested(''), nested('type '));
  assert.equal(differenceOf(typeOnly, 'export api.nested.Renderer')?.classification, 'breaking');
});

test('abstract class members introduce obligations for existing subclasses', () => {
  const tree = (body) => apiTree('export abstract class Renderer { ' + body + ' }');
  const added = compare(tree(''), tree('abstract render(): void;'));
  assert.equal(differenceOf(added, 'member Renderer.render')?.classification, 'breaking');
  const optional = compare(tree(''), tree('abstract render?(): void;'));
  assert.equal(differenceOf(optional, 'member Renderer.render')?.classification, 'breaking');
  const changed = compare(tree('render(): void {}'), tree('abstract render(): void;'));
  assert.equal(differenceOf(changed, 'member Renderer.render')?.classification, 'breaking');
});

test('condition-specific declarations compare CommonJS exports independently', () => {
  const tree = (source) => apiTree('export const shared = 1;', {
    'packages/api/src/common.cts': source,
    'packages/api/src/common.ts': 'export const decoy = 1;',
    'packages/api/package.json': {
      ...apiTree()['packages/api/package.json'],
      exports: { '.': {
        import: { types: './dist/index.d.ts', default: './dist/index.js' },
        require: { types: './dist/common.d.cts', default: './dist/common.cjs' },
      } },
    },
  });
  const run = compare(tree('export const commonOnly = 1;'), tree('export {};'));
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  assert.ok(run.differences.some((d) => d.item.includes('require') && d.item.includes('commonOnly') && d.classification === 'breaking'));
  const dual = tree('export const commonOnly = 1;');
  const esm = tree('export const commonOnly = 1;');
  delete esm['packages/api/package.json'].exports['.'].require;
  const added = compare(esm, dual);
  assert.ok(added.differences.length > 0);
  assert.ok(added.differences.every((d) => d.classification === 'additive'), stringifyJson(added.differences));
  const consumer = { ...dual, ...pkg('dep', '@demo/dep', { 'index.ts': 'export * from "@demo/api";' }) };
  const ambiguous = compare(consumer, consumer);
  assert.ok(ambiguous.stderr.some((line) => line.code === 'GEORDI_E_CONTRACT_GATE_SNAPSHOT'));
});

test('package-local named return types retain their reachable recursive shape', () => {
  const tree = (field) => apiTree(`interface Result { ${field}: number; next?: Result; } export declare function read(): Promise<Result>;`);
  const run = compare(tree('value'), tree('count'));
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  assert.ok(run.differences.some((d) => d.classification === 'breaking' && d.item.includes('read') && (d.item.includes('value') || d.before?.includes('value'))));
});

test('setter write types are compared separately from getter read types', () => {
  const tree = (type) => apiTree(`export declare class Box { get value(): string; set value(x: ${type}); }`);
  const run = compare(tree('string | number'), tree('string'));
  assert.equal(differenceOf(run, 'member Box.value')?.classification, 'breaking');
});

test('method overload additions, removals and relative order match free-function rules', () => {
  const tree = (overloads) => apiTree(`export interface Parser { ${overloads} }`);
  const str = 'parse(x: string): string;';
  const num = 'parse(x: number): number;';
  assert.equal(differenceOf(compare(tree(str), tree(str + num)), 'member Parser.parse')?.classification, 'additive');
  assert.equal(differenceOf(compare(tree(str + num), tree(str)), 'member Parser.parse')?.classification, 'breaking');
  assert.equal(differenceOf(compare(tree(str + num), tree(num + str)), 'member Parser.parse')?.classification, 'breaking');
});

test('an optional method keeps its call signatures under strictNullChecks', () => {
  const tree = (parameters) => apiTree(`export interface Canvas { getBoundingClientRect?(${parameters}): number; }`);
  const run = compare(tree(''), tree('scale: number'));
  assert.equal(differenceOf(run, 'member Canvas.getBoundingClientRect')?.classification, 'breaking');
});

test('constructor access controls construction and subclassing', () => {
  const tree = (access) => apiTree(`export declare class Renderer { ${access} constructor(width: number); }`);
  for (const [before, after] of [['public', 'protected'], ['protected', 'private']]) {
    const run = compare(tree(before), tree(after));
    assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
    assert.equal(differenceOf(run, 'constructor Renderer')?.classification, 'breaking');
  }
});

test('the first matching export condition selects the Node ESM declaration', () => {
  const node = { types: './dist/node.d.ts', default: './dist/node.js' };
  const esm = { types: './dist/esm.d.ts', default: './dist/esm.js' };
  const tree = (conditions, nodeSource = 'export const nodeOnly = 1;') => apiTree('', {
    'packages/api/src/node.ts': nodeSource,
    'packages/api/src/esm.ts': 'export const shared = 1;',
    'packages/api/package.json': { ...apiTree()['packages/api/package.json'], exports: { '.': conditions } },
  });
  const before = { node, import: esm };
  const after = { import: esm, node };
  const run = compare(tree(before), tree(after));
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  assert.ok(run.differences.some((d) => d.item.includes('nodeOnly') && d.item.includes('import') && d.item.includes('node') && d.classification === 'breaking'));
  assert.deepEqual(compare(tree(before, 'export const shared = 1;'), tree(after, 'export const shared = 1;')).differences, []);
});

test('a new index signature constrains variables with extra properties', () => {
  const base = apiTree('export interface Options { count: number; }');
  const head = apiTree('export interface Options { count: number; [key: string]: number; }');
  assert.equal(differenceOf(compare(base, head), 'member Options.[string]')?.classification, 'breaking');
  const recorded = compare(base, { ...head, 'contracts/changes/2026-11-23-demo.json': record(CONTRACT, 'additive') });
  assert.deepEqual(codes(recorded), ['GEORDI_E_CONTRACT_RECORD_UNDERSTATED']);
});

test('prototype is a public property on interfaces, aliases and class instances', () => {
  for (const [kind, declaration] of [['Options', 'interface Options'], ['Alias', 'type Alias ='], ['Instance', 'declare class Instance']]) {
    const tree = (fields) => apiTree(`export ${declaration} { size: number; ${fields} }`);
    const run = compare(tree('prototype: string;'), tree(''));
    assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
    assert.equal(differenceOf(run, `member ${kind}.prototype`)?.classification, 'breaking');
  }
});

test('exporting an already reachable type is additive while its shape remains checked', () => {
  const tree = (field, expose) => apiTree(`interface Result { ${field}: number; next?: Result } export declare function read(): Promise<Result>; ${expose ? 'export type {Result};' : ''}`);
  const recordPath = 'contracts/changes/2026-11-23-demo.json';
  const exposed = { ...tree('value', true), [recordPath]: record(CONTRACT, 'additive') };
  const run = compare(tree('value', false), exposed);
  assert.equal(run.status, 0, stringifyJson(run.differences));
  assert.equal(differenceOf(run, 'export Result')?.classification, 'additive');
  assert.deepEqual(codes(compare(tree('value', false), { ...tree('count', true), [recordPath]: record(CONTRACT, 'additive') })), ['GEORDI_E_CONTRACT_RECORD_UNDERSTATED']);
});

test('an overlapping overload can change existing calls while a disjoint overload is additive', () => {
  const broad = 'export declare function hashString(input: string): string;';
  const narrow = 'export declare function hashString(input: "version"): Uint8Array;';
  const disjoint = 'export declare function hashString(input: Uint8Array): Uint8Array;';
  const withRecord = (source) => ({ ...apiTree(source), 'contracts/changes/2026-11-23-demo.json': record(CONTRACT, 'additive') });
  const incompatible = compare(apiTree(broad), withRecord(narrow + broad));
  assert.deepEqual(codes(incompatible), ['GEORDI_E_CONTRACT_RECORD_UNDERSTATED']);
  const compatible = compare(apiTree(broad), withRecord(disjoint + broad));
  assert.equal(compatible.status, 0, stringifyJson(compatible.differences));
  assert.equal(differenceOf(compatible, 'signature hashString')?.classification, 'additive');
});

test('generic inference and variance modifiers are part of public declarations', () => {
  const capture = (modifier) => apiTree(`export declare function capture<${modifier}T extends readonly string[]>(xs: T): T;`);
  const run = compare(capture('const '), capture(''));
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  const change = differenceOf(run, 'signature capture');
  assert.equal(change?.classification, 'breaking');
  assert.match(change.before, /<const T/u);
  for (const [source, item] of [
    ['export declare class Box<MODT> { value: T }', 'type-parameters Box'],
    ['export interface Box { capture<MODT>(value: T): T }', 'member Box.capture'],
  ]) {
    const changed = differenceOf(compare(apiTree(source.replace('MOD', 'const ')), apiTree(source.replace('MOD', ''))), item);
    assert.equal(changed?.classification, 'breaking');
    assert.match(changed.before, /<const T/u);
  }
  for (const declaration of ['interface Box<MODT> { readonly value: T }', 'type Box<MODT> = { readonly value: T }']) {
    const tree = (modifiers) => apiTree('export ' + declaration.replace('MOD', modifiers));
    const changed = differenceOf(compare(tree('out '), tree('in out ')), 'type-parameters Box');
    assert.equal(changed?.classification, 'breaking');
    assert.equal(changed.before, '<out T>');
    assert.equal(changed.after, '<in out T>');
  }
});

test('conditional asset exports track the file selected for each environment', () => {
  const tree = (asset) => apiTree(API_INDEX, { 'packages/api/package.json': {
    ...apiTree()['packages/api/package.json'],
    exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' }, './assets/*': asset },
  } });
  const v1 = './v1/*';
  const v2 = './v2/*';
  const assertChanged = (before, after) => {
    const run = compare(tree(before), tree(after));
    assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
    const change = differenceOf(run, 'entry ./assets/*');
    assert.equal(change?.classification, 'unknown');
    assert.equal(change.treatedAs, 'breaking');
    return change;
  };
  const fallback = (target) => ({ node: './node/*', default: target });
  const changed = assertChanged(fallback(v1), fallback(v2));
  assert.equal(changed.before, v1);
  assert.equal(changed.after, v2);
  assertChanged({ node: v1, import: v2 }, { import: v2, node: v1 });
  assert.deepEqual(compare(tree([v1, v1]), tree([v1, v2])).differences, [], 'unreachable fallback retains the selected file');
});

test('typeof queries retain the constructor surface reachable through a factory', () => {
  const tree = (parameter) => apiTree(`declare class Scale { constructor(value: ${parameter}); } export declare function factory(): typeof Scale;`);
  const run = compare(tree('number'), tree('string'));
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  assert.ok(run.differences.some((d) => d.item.startsWith('constructor factory ->') && d.item.includes('Scale') && d.classification === 'breaking'));
  const moduleTree = (source) => apiTree('export declare function factory(): typeof import("./assets.js");', { 'packages/api/src/assets.ts': source });
  const contents = 'export declare function create(): number; export interface Internal {}';
  const removed = compare(moduleTree(contents), moduleTree('export interface Internal {}'));
  assert.ok(removed.differences.some((d) => d.item.includes('factory') && d.item.endsWith('.create') && d.classification === 'breaking'));
  assert.deepEqual(compare(moduleTree(contents), moduleTree('export declare function create(): number;')).differences, []);

});

test('mapped readonly and mutable modifiers govern inherited member writes', () => {
  const tree = (base, property = '') => apiTree(`interface Fields { ${property}width: number; } type Mutable<T> = {-readonly [K in keyof T]: T[K]}; export interface Canvas extends ${base} {}`);
  for (const [before, after] of [[tree('Fields'), tree('Readonly<Fields>')], [tree('Mutable<Fields>', 'readonly '), tree('Fields', 'readonly ')]]) {
    const run = compare(before, after);
    const changed = differenceOf(run, 'member Canvas.width');
    assert.equal(changed?.classification, 'breaking');
    assert.equal(changed.before, 'width: number');
    assert.equal(changed.after, 'readonly width: number');
  }
});

test('rest overload arity preserves required leading parameters and tuple bounds', () => {
  const signature = (parameters) => `export declare function deterministicId(${parameters}): string;\n`;
  const check = (retained, extra, expected) => {
    const before = signature(retained);
    const after = signature(extra) + before;
    const run = compare(apiTree(before), apiTree(after));
    assert.equal(differenceOf(run, 'signature deterministicId')?.classification, expected, stringifyJson(run.differences));
  };
  check('type: string, first: number, ...rest: number[]', '', 'additive');
  check('type: string, first: number, ...rest: number[]', 'type: string, first: number', 'unknown');
  check('...args: [type: string, first: number, last?: boolean]', '', 'additive');
  check('...args: [type: string, first?: number]', 'a: string, b: number, c: number', 'additive');
  check('...args: [] | [type: string]', '', 'unknown');
  check('...args: [] | [string, number]', 'only: string', 'additive');
  check('value: void, ...rest: number[]', '', 'unknown');
});

test('nested import-type queries compare the selected module members at any depth', () => {
  const tree = (returns, parameter) => apiTree(`export declare function factory(): ${returns};`, {
    'packages/api/src/assets.ts': `export declare function create(value: ${parameter}): string; export declare class Scale { constructor(value: ${parameter}); }`,
  });
  for (const returns of ['Promise<typeof import("./assets.js")>', 'Promise<{ modules: readonly [typeof import("./assets.js") | undefined] }>']) {
    const run = compare(tree(returns, 'number'), tree(returns, 'string'));
    assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
    assert.ok(run.differences.some((change) => change.item.startsWith('signature factory ->') && change.item.endsWith('.create') && change.classification === 'breaking'));
  }
  const qualified = 'Promise<typeof import("./assets.js").Scale>';
  const run = compare(tree(qualified, 'number'), tree(qualified, 'string'));
  assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
  assert.ok(run.differences.some((change) => change.item.startsWith('constructor factory ->') && change.item.includes('Scale') && change.classification === 'breaking'));
});

test('reachable inherited setters use the instantiated write type', () => {
  const tree = (arg, nested) => apiTree(`interface Sink<T> { get value(): string; set value(input: T); }
    interface Wrapped<U> extends Sink<{ values: U[] }> {}
    interface Options extends ${nested ? 'Wrapped' : 'Sink'}<${arg}> {}
    export declare function factory(): Options;`);
  for (const nested of [false, true]) {
    const run = compare(tree('number', nested), tree('string', nested));
    assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
    const change = run.differences.find((item) => item.item.includes('factory ->') && item.item.endsWith('.value'));
    assert.equal(change?.classification, 'breaking');
    assert.match(change.before, /set: .*number/u);
    assert.match(change.after, /set: .*string/u);
  }
});

test('inherited getter and setter visibility is independent of declaration order', () => {
  const tree = (read, write, reverse) => {
    const declarations = [read && `${read} get value(): string;`, write && `${write} set value(input: number);`].filter(Boolean);
    if (reverse) declarations.reverse();
    return apiTree(`declare class Base { ${declarations.join(' ')} } declare class Options extends Base {} export declare function factory(): Options;`);
  };
  for (const [before, after] of [
    [['public', 'public'], ['public', 'private']],
    [['public', 'protected'], ['public', 'private']],
    [['protected', 'private'], ['private', 'private']],
    [['public', 'protected'], ['protected', 'protected']],
    [['protected', null], ['private', null]],
    [[null, 'protected'], [null, 'private']],
  ]) {
    for (const reverse of [false, true]) {
      const run = compare(tree(...before, reverse), tree(...after, reverse));
      assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING'], stringifyJson({ before, after, reverse }));
      assert.ok(run.differences.some((change) => change.item.includes('factory ->') && change.item.endsWith('.value') && change.classification === 'breaking'));
    }
  }
  for (const pair of [['public', 'private'], ['protected', 'protected']]) {
    assert.deepEqual(compare(tree(...pair, false), tree(...pair, true)).differences, []);
  }
});

test('construct signatures preserve abstractness for exported and reachable aliases', () => {
  for (const exported of [true, false]) {
    const tree = (modifier) => apiTree(`${exported ? 'export ' : ''}type Ctor = ${modifier}new () => object;
      ${exported ? '' : 'export declare function factory(): Ctor;'}`);
    const run = compare(tree(''), tree('abstract '));
    assert.deepEqual(codes(run), ['GEORDI_E_CONTRACT_RECORD_MISSING']);
    const change = run.differences.find((entry) => entry.item.startsWith('constructor ') && entry.item.includes('Ctor'));
    assert.equal(change?.classification, 'breaking');
    assert.match(change.after, /abstract/u);
  }
});

const apiDecision = { package: '@demo/api', status: 'frozen', statusEvidence: 'Owner acceptance in the package ADR.' };

function versionedApi(version, { frozen = true, changed = false, records = {} } = {}) {
  const r = registry();
  if (frozen) r.typescriptPackages.overrides = [apiDecision];
  return {
    'contracts/registry.json': r,
    ...pkg('api', '@demo/api', { 'index.ts': changed ? 'export const replacement = 1;' : 'export const original = 1;' }, { version }),
    ...records,
  };
}

const breakingRecord = { 'contracts/changes/break.json': record(CONTRACT, 'breaking') };

test('a package freeze uses its own evidence and requires a draft-to-frozen status record', () => {
  const base = versionedApi('0.1.0', { frozen: false });
  const head = versionedApi('0.1.0');
  assert.ok(codes(compare(base, head)).includes('GEORDI_E_CONTRACT_RECORD_MISSING'));
  const run = compare(base, { ...head, 'contracts/changes/freeze.json': record(CONTRACT, 'additive', { status: { from: 'draft', to: 'frozen' } }) });
  assert.equal(run.status, 0, run.raw.stdout + run.raw.stderr);
  assert.equal(run.contracts.find((line) => line.contract === CONTRACT).headStatus, 'frozen');
});

test('a frozen 0.x package requires a higher minor for a breaking change', () => {
  const base = versionedApi('0.9.2');
  for (const version of ['0.9.2', '0.9.3', '0.8.9']) {
    const result = compare(base, versionedApi(version, { changed: true, records: breakingRecord }));
    assert.ok(codes(result).includes('GEORDI_E_CONTRACT_FROZEN_BREAKING'), result.raw.stdout + result.raw.stderr);
  }
  const raised = versionedApi('0.10.0', { changed: true });
  assert.ok(codes(compare(base, raised)).includes('GEORDI_E_CONTRACT_RECORD_MISSING'));
  const result = compare(base, { ...raised, ...breakingRecord });
  assert.equal(result.status, 0, result.raw.stdout + result.raw.stderr);
  assert.equal(result.differences.some((line) => line.surface === 'typescript-api' && line.treatedAs === 'breaking'), true);
});

test('a frozen stable package needs a higher major with records for both contract keys', () => {
  const base = versionedApi('1.2.3');
  const oldRecord = { 'contracts/changes/old.json': record('@demo/api/1', 'breaking') };
  const same = versionedApi('1.3.0', { changed: true, records: oldRecord });
  assert.ok(codes(compare(base, same)).includes('GEORDI_E_CONTRACT_FROZEN_BREAKING'));
  const next = versionedApi('2.0.0', { changed: true, records: oldRecord });
  assert.ok(codes(compare(base, next)).includes('GEORDI_E_CONTRACT_RECORD_MISSING'));
  const result = compare(base, { ...next, 'contracts/changes/new.json': record('@demo/api/2', 'additive') });
  assert.equal(result.status, 0, result.raw.stdout + result.raw.stderr);
});

test('invalid package freeze decisions fail registry validation', () => {
  for (const decisions of [
    [apiDecision, apiDecision], [{ ...apiDecision, package: '@demo/absent' }],
    [{ ...apiDecision, statusEvidence: '   ' }], [{ package: apiDecision.package, status: 'frozen' }],
  ]) {
    const head = versionedApi('0.1.0');
    head['contracts/registry.json'].typescriptPackages.overrides = decisions;
    const result = compare(versionedApi('0.1.0', { frozen: false }), head);
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.some((line) => line.code === 'GEORDI_E_CONTRACT_GATE_REGISTRY'), result.raw.stderr);
  }
});

test('a frozen package cannot disappear, lose its freeze or move backwards', () => {
  const base = versionedApi('1.0.0');
  const oldRecord = { 'contracts/changes/old.json': record('@demo/api/1', 'breaking') };
  for (const head of [
    { 'contracts/registry.json': registry(), ...oldRecord },
    versionedApi('2.0.0', { frozen: false, records: oldRecord }),
    versionedApi('0.9.0', { records: oldRecord }),
  ]) {
    assert.ok(codes(compare(base, head)).includes('GEORDI_E_CONTRACT_FROZEN_REMOVED'));
  }
  const privateHead = versionedApi('1.0.0', { frozen: false, records: oldRecord });
  privateHead['packages/api/package.json'].private = true;
  assert.ok(codes(compare(base, privateHead)).includes('GEORDI_E_CONTRACT_FROZEN_REMOVED'));
});

test('promotion to 1.0 retains the per-package freeze and unrelated packages stay draft', () => {
  const other = pkg('dep', '@demo/dep', { 'index.ts': 'export const thing = 1;' });
  const legacy = { 'contracts/changes/history.json': record(CONTRACT, 'additive') };
  const run = compare(
    { ...versionedApi('0.1.0'), ...other, ...legacy },
    { ...versionedApi('1.0.0', { changed: true }), ...other, ...legacy, ...breakingRecord,
      'contracts/changes/new.json': record('@demo/api/1', 'additive') },
  );
  assert.equal(run.status, 0, run.raw.stdout + run.raw.stderr);
  assert.equal(run.contracts.find((line) => line.contract === DEP_CONTRACT).headStatus, 'draft');
});

test('an additive record cannot match retirement of a frozen major alongside a breaking record', () => {
  const head = versionedApi('2.0.0', { records: {
    'contracts/changes/retired.json': record('@demo/api/1', 'breaking'),
    'contracts/changes/extra.json': record('@demo/api/1', 'additive'),
    'contracts/changes/new.json': record('@demo/api/2', 'additive'),
  } });
  const result = compare(versionedApi('1.0.0'), head);
  assert.ok(codes(result).includes('GEORDI_E_CONTRACT_RECORD_UNDERSTATED'), result.raw.stdout);
  assert.equal(result.stdout.find((line) => line.kind === 'record' && line.path === 'contracts/changes/extra.json').state, 'invalid');
});

test('rolling back a frozen pre-1 line names both lines even when the API is identical', () => {
  const result = compare(versionedApi('0.10.4'), versionedApi('0.9.9'));
  const rollback = result.violations.find((line) => line.code === 'GEORDI_E_CONTRACT_FROZEN_BREAKING');
  assert.match(rollback.message, /0\.10 to 0\.9/u);
  assert.equal(result.differences.length, 0);
});
