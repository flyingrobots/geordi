// The public TypeScript API of a tree's published packages (flyingrobots/geordi#219).
//
// A published package is a `packages/*/package.json` without `"private": true`. Its public entry
// points are its `exports` subpaths (or `types`/`main` when it has no `exports`). Each entry
// point that names a declaration file is mapped back to the TypeScript source it is built from
// (`outDir` -> `rootDir` of the package's own tsconfig), and the TypeScript compiler's type
// checker reads the exports of that source: every exported name, whether it can be used as a
// value or only as a type, its kind, the signatures of functions and constructors, and the
// members of interfaces, classes and object types, with inferred types written out.
//
// The base and the head are read by this same code. Module resolution is what makes the base
// honest: an import of a workspace package (`@flyingrobots/geordi-core`, or a subpath of one)
// resolves to that package's source in the SAME tree, through that tree's own package.json
// `exports`, never to the head's sources or to a built `dist/`. Every other bare import (a
// third-party package, `@types/*`, `vitest/globals`) resolves from the dependencies installed for
// the repository that runs the gate, as if imported from the same package directory there. A
// third-party resolution that leaves `node_modules` is refused, so a workspace symlink cannot
// smuggle the head's sources into the base. No network, no install, no build.
//
// Output is a Map: package directory -> { name, version, entries, exports }. Every string in it
// is free of absolute paths, and every collection is sorted, so the snapshot does not depend on
// where the tree lives, on file-system order, or on line endings.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';

import { ContractGateError } from './errors.mjs';
import { ContractGateJsonError, parseJson, stringifyJson } from './json.mjs';

export const PACKAGES_DIR = 'packages';

const PROBE_NAME = '__contract_gate_probe__.ts';

function snapshotError(message, paths = []) {
  return new ContractGateError('GEORDI_E_CONTRACT_GATE_SNAPSHOT', message, paths);
}

let loaded = null;

/** The TypeScript compiler installed for the repository that runs the gate. */
function typescript(installRoot) {
  if (loaded?.root === installRoot) {
    return loaded.ts;
  }
  let ts;
  try {
    ts = createRequire(join(installRoot, 'package.json'))('typescript');
  } catch (error) {
    throw snapshotError(
      `cannot load the TypeScript compiler from ${installRoot}/node_modules for the TypeScript API snapshot; run pnpm install --frozen-lockfile first: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  loaded = { root: installRoot, ts };
  return ts;
}

function readManifest(tree, path) {
  const text = tree.text(path);
  if (text === null) {
    return null;
  }
  try {
    return parseJson(text);
  } catch (error) {
    if (error instanceof ContractGateJsonError) {
      throw snapshotError(`${tree.description}: ${path} is not JSON: ${error.message}`, [path]);
    }
    throw error;
  }
}

/** Every workspace package of a tree in a directory (default packages/), sorted by directory. */
export function workspacePackages(tree, directory = PACKAGES_DIR) {
  const root = tree.absolute(directory);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return [];
  }
  const packages = [];
  for (const name of readdirSync(root).sort()) {
    const dir = `${directory}/${name}`;
    const manifest = readManifest(tree, `${dir}/package.json`);
    if (manifest === null) {
      continue;
    }
    if (typeof manifest.name !== 'string' || manifest.name.length === 0) {
      throw snapshotError(`${tree.description}: ${dir}/package.json has no name`, [`${dir}/package.json`]);
    }
    packages.push({ dir, name: manifest.name, version: typeof manifest.version === 'string' ? manifest.version : null, private: manifest.private === true, manifest });
  }
  return packages;
}

/** The workspace packages a tree publishes: those not marked `"private": true`. */
export function publishedPackages(tree, directory = PACKAGES_DIR) {
  return workspacePackages(tree, directory).filter((pkg) => !pkg.private);
}

// ---------------------------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------------------------

/** Ordered first-match rules for Node runtime or TypeScript declaration resolution. */
function exportBranches(value, types, conditions = [], explicit = false) {
  if (Array.isArray(value)) {
    // A null selected by a conditional object blocks its later sibling keys. Inside
    // an array that same null instead tries the next fallback target.
    if (value.length === 0) return [{ conditions, target: null, explicit }];
    return value.reduceRight((fallback, target) => {
      const branches = [];
      // Drop unreachable rules as we compose fallbacks (for example [null, null, ...]).
      function append(branch) {
        if (!branches.some((prior) => prior.conditions.every((condition) => branch.conditions.includes(condition)))) {
          branches.push(branch);
        }
      }
      for (const branch of exportBranches(target, types, conditions, explicit)) {
        if (branch.target === null) {
          for (const next of fallback) {
            append({ ...next, conditions: [...branch.conditions, ...next.conditions.filter((condition) => !branch.conditions.includes(condition))] });
          }
        }
        append(branch);
      }
      fallback.forEach(append);
      return branches;
    }, []);
  }
  if (value === null || typeof value === 'string') {
    return [{ conditions, target: value, explicit }];
  }
  return Object.entries(value)
    .filter(([condition]) => types || condition !== 'types')
    .flatMap(([condition, target]) => {
      const unconditional = condition === 'default' || condition === 'types';
      return exportBranches(target, types, unconditional ? conditions : [...conditions, condition], explicit || condition === 'types');
    });
}

function runtimeBranches(value) {
  return exportBranches(value, false).map(({ conditions, target }) => ({ conditions, target, available: target !== null }));
}

/** A JS entry with declarations is compared by its TypeScript API. Other runtime files
 * are compared by the file actually selected under the same active conditions. */
function assetBranches(runtime, declarations) {
  const choices = [...declarations, { conditions: [], typescript: false }];
  return runtime.flatMap((branch) => {
    if (!branch.available || !/\.[cm]?js$/u.test(branch.target)) {
      return [{ ...branch, asset: branch.available }];
    }
    return choices.map((declaration) => ({
      ...branch,
      conditions: [...branch.conditions, ...declaration.conditions],
      asset: !declaration.typescript,
    }));
  });
}

function exportTargets(value) {
  const branches = exportBranches(value, true);
  // A later rule whose conditions already match an earlier rule can never select a declaration.
  const variants = branches.filter((branch, index) => !branches.slice(0, index).some((prior) => prior.conditions.every((condition) => branch.conditions.includes(condition))));
  return { ...conditionTargets(value), branches: runtimeBranches(value), variants };
}

/** The `types` target of an export condition object, or its import/default target. */
function conditionTargets(value) {
  if (typeof value === 'string') {
    return { types: null, runtime: value };
  }
  if (Array.isArray(value)) {
    return conditionTargets(value[0] ?? null);
  }
  if (typeof value !== 'object' || value === null) {
    return { types: null, runtime: null };
  }
  let types = typeof value.types === 'string' ? value.types : null;
  let runtime = null;
  for (const [condition, target] of Object.entries(value)) {
    if (condition === 'types') {
      continue;
    }
    const inner = conditionTargets(target);
    types ??= inner.types;
    runtime ??= inner.runtime;
  }
  return { types, runtime };
}

/**
 * The entry points of a package manifest: subpath -> { types, runtime } with the targets as
 * written. A package with no `exports` has one entry, `.`, from `types` (or `typings`) and `main`.
 */
function entryPoints(manifest) {
  const entries = new Map();
  const { exports } = manifest;
  if (exports === undefined) {
    const types = typeof manifest.types === 'string' ? manifest.types : typeof manifest.typings === 'string' ? manifest.typings : null;
    const runtime = typeof manifest.main === 'string' ? manifest.main : null;
    if (types !== null || runtime !== null) {
      entries.set('.', { types, runtime, branches: runtimeBranches(runtime), variants: [] });
    }
    return entries;
  }
  const isSubpathMap = typeof exports === 'object' && exports !== null && !Array.isArray(exports) && Object.keys(exports).some((key) => key.startsWith('.'));
  if (!isSubpathMap) {
    entries.set('.', exportTargets(exports));
    return entries;
  }
  for (const subpath of Object.keys(exports).sort()) {
    entries.set(subpath, exportTargets(exports[subpath]));
  }
  return entries;
}

function stripDotSlash(path) {
  return path.replace(/^\.\//u, '');
}

/** A declaration-file target (`./dist/x.d.ts`) mapped to its source under the config's rootDir. */
function declarationSource(tree, pkg, target, layout) {
  if (target === null || target.includes('*')) {
    return null;
  }
  const declaration = /^(.*)\.d\.(ts|mts|cts)$/u.exec(stripDotSlash(target));
  const javascript = /^(.*)\.(js|mjs|cjs)$/u.exec(stripDotSlash(target));
  const stem = declaration?.[1] ?? javascript?.[1] ?? null;
  if (stem === null) {
    return null;
  }
  const outDir = stripDotSlash(layout.outDir).replace(/\/$/u, '');
  const rootDir = stripDotSlash(layout.rootDir).replace(/\/$/u, '');
  const inside = outDir === '' ? stem : stem.startsWith(`${outDir}/`) ? stem.slice(outDir.length + 1) : null;
  if (inside === null) {
    return null;
  }
  const base = rootDir === '' ? inside : `${rootDir}/${inside}`;
  const format = declaration?.[2] ?? javascript?.[2];
  const extensions = format === 'cts' || format === 'cjs' ? ['.cts'] : format === 'mts' || format === 'mjs' ? ['.mts'] : ['.ts', '.tsx'];
  for (const extension of extensions) {
    const path = `${pkg.dir}/${base}${extension}`;
    if (tree.bytes(path) !== null) {
      return path;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Compiler configuration, read from the tree
// ---------------------------------------------------------------------------------------------

/** The tsconfig files a package builds its declarations with: tsconfig.json, then `tsc -p` ones. */
function buildConfigs(tree, pkg) {
  const configs = [];
  if (tree.bytes(`${pkg.dir}/tsconfig.json`) !== null) {
    configs.push(`${pkg.dir}/tsconfig.json`);
  }
  const build = typeof pkg.manifest.scripts?.build === 'string' ? pkg.manifest.scripts.build : '';
  for (const match of build.matchAll(/\btsc\b[^&|;]*?(?:-p|--project)\s+(\S+)/gu)) {
    const path = `${pkg.dir}/${stripDotSlash(match[1])}`;
    if (!configs.includes(path) && tree.bytes(path) !== null) {
      configs.push(path);
    }
  }
  return configs;
}

function parseConfig(ts, tree, path) {
  const absolute = tree.absolute(path);
  const read = ts.readConfigFile(absolute, (file) => readFileSync(file, 'utf8'));
  if (read.error !== undefined) {
    throw snapshotError(`${tree.description}: cannot read ${path}: ${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}`, [path]);
  }
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(absolute), undefined, absolute);
  const errors = parsed.errors.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error && diagnostic.code !== 18003);
  if (errors.length > 0) {
    throw snapshotError(`${tree.description}: ${path} is invalid: ${errors.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')).join('; ')}`, [path]);
  }
  return { path, options: parsed.options, fileNames: new Set(parsed.fileNames.map((file) => file.split(sep).join('/'))) };
}

function layoutOf(tree, pkg, config) {
  const toRelative = (option, fallback) => (option === undefined ? fallback : relative(tree.absolute(pkg.dir), option).split(sep).join('/'));
  return { outDir: toRelative(config?.options.outDir, '.'), rootDir: toRelative(config?.options.rootDir, '.') };
}

// ---------------------------------------------------------------------------------------------
// Module resolution: workspace packages to this tree's sources, the rest to the installed deps
// ---------------------------------------------------------------------------------------------

function packageNameOf(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

class Resolver {
  constructor(ts, tree, installRoot, packages) {
    this.ts = ts;
    this.tree = tree;
    this.treeRoot = tree.dir;
    this.installRoot = installRoot;
    this.byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
    this.packages = packages;
    this.problems = [];
    this.layouts = new Map();
  }

  /** Whether a path is one of the tree's own files (not an installed dependency). */
  inTree(file) {
    const inside = relative(this.treeRoot, file);
    return inside !== '' && !inside.startsWith('..') && !inside.split(sep).includes('node_modules');
  }

  /** The directory in the installed repository that a tree file's bare imports resolve from. */
  installDirFor(file) {
    const inside = relative(this.treeRoot, file).split(sep).join('/');
    const pkg = this.packages.find((candidate) => inside.startsWith(`${candidate.dir}/`));
    if (pkg !== undefined) {
      const dir = join(this.installRoot, ...pkg.dir.split('/'));
      if (existsSync(join(dir, 'package.json'))) {
        return dir;
      }
    }
    return this.installRoot;
  }

  layout(pkg) {
    if (!this.layouts.has(pkg.dir)) {
      const path = `${pkg.dir}/tsconfig.json`;
      const config = this.tree.bytes(path) === null ? null : parseConfig(this.ts, this.tree, path);
      this.layouts.set(pkg.dir, layoutOf(this.tree, pkg, config));
    }
    return this.layouts.get(pkg.dir);
  }

  workspaceSource(specifier) {
    const pkg = this.byName.get(packageNameOf(specifier));
    if (pkg === undefined) {
      return undefined;
    }
    const subpath = specifier === pkg.name ? '.' : `.${specifier.slice(pkg.name.length)}`;
    const entry = entryPoints(pkg.manifest).get(subpath);
    if (entry && new Set(entry.variants.map((variant) => variant.target)).size > 1) {
      this.problems.push(`${specifier} has distinct conditional declarations; its workspace import cannot be resolved unambiguously to one source`);
      return null;
    }
    const source = entry === undefined ? null : declarationSource(this.tree, pkg, entry.variants[0]?.target ?? entry.types ?? entry.runtime, this.layout(pkg));
    if (source === null) {
      this.problems.push(`${specifier} is a workspace package of this tree, but ${pkg.dir}/package.json exports no TypeScript source for ${subpath}`);
      return null;
    }
    return this.tree.absolute(source);
  }

  resolveModule(specifier, containingFile, options, host, mode) {
    const { ts } = this;
    const fromTree = this.inTree(containingFile);
    if (fromTree && !specifier.startsWith('.') && !specifier.startsWith('/')) {
      const workspace = this.workspaceSource(specifier);
      if (workspace === null) {
        return { resolvedModule: undefined };
      }
      if (workspace !== undefined) {
        return { resolvedModule: { resolvedFileName: workspace, extension: ts.extensionFromPath(workspace), isExternalLibraryImport: false } };
      }
      const linked = this.linkedOutsideNodeModules(specifier, containingFile);
      if (linked !== null) {
        this.problems.push(`${specifier} resolves outside node_modules (${linked}), so it is not an installed dependency: the installed repository links that name to workspace sources, which are not this tree's`);
        return { resolvedModule: undefined };
      }
      const from = join(this.installDirFor(containingFile), PROBE_NAME);
      const resolved = ts.resolveModuleName(specifier, from, options, host, undefined, undefined, mode);
      const file = resolved.resolvedModule?.resolvedFileName;
      if (file !== undefined) {
        const real = realpathSync(file);
        if (!real.split(sep).includes('node_modules')) {
          this.problems.push(`${specifier} resolves outside node_modules (${relative(this.installRoot, real).split(sep).join('/')}), so it is not an installed dependency; a workspace package must be imported by its package name`);
          return { resolvedModule: undefined };
        }
      }
      return resolved;
    }
    return ts.resolveModuleName(specifier, containingFile, options, host, undefined, undefined, mode);
  }

  /**
   * Where the installed node_modules directory of a bare specifier's package links outside any
   * node_modules (a workspace symlink), as a path relative to the install root; otherwise null.
   */
  linkedOutsideNodeModules(specifier, containingFile) {
    const name = packageNameOf(specifier);
    let dir = this.installDirFor(containingFile);
    for (;;) {
      const candidate = join(dir, 'node_modules', ...name.split('/'));
      if (existsSync(candidate)) {
        const real = realpathSync(candidate);
        return real.split(sep).includes('node_modules') ? null : relative(this.installRoot, real).split(sep).join('/');
      }
      if (dir === this.installRoot || dirname(dir) === dir) {
        return null;
      }
      dir = dirname(dir);
    }
  }

  resolveTypeReference(name, containingFile, options, host, mode) {
    const from = this.inTree(containingFile) || !existsSync(dirname(containingFile)) ? join(this.installDirFor(containingFile), PROBE_NAME) : containingFile;
    return this.ts.resolveTypeReferenceDirective(name, from, { ...options, typeRoots: this.typeRoots(containingFile) }, host, undefined, undefined, mode);
  }

  typeRoots(containingFile) {
    const roots = [];
    for (const dir of [this.installDirFor(containingFile), this.installRoot]) {
      const types = join(dir, 'node_modules', '@types');
      if (existsSync(types) && !roots.includes(types)) {
        roots.push(types);
      }
    }
    return roots;
  }
}

// ---------------------------------------------------------------------------------------------
// The program for one package and one tsconfig
// ---------------------------------------------------------------------------------------------

const sourceFileCache = new Map();

function createHost(ts, options, resolver, probes) {
  const host = ts.createCompilerHost(options, true);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreate) => {
    if (probes.has(fileName)) {
      return ts.createSourceFile(fileName, probes.get(fileName), languageVersionOrOptions, true);
    }
    const version = typeof languageVersionOrOptions === 'object' ? `${String(languageVersionOrOptions.languageVersion)}:${String(languageVersionOrOptions.impliedNodeFormat)}` : String(languageVersionOrOptions);
    const key = `${fileName}\0${version}`;
    // Files outside the tree (the TypeScript lib files, installed declarations) are the same for
    // every program of a run; parse them once.
    if (!resolver.inTree(fileName) && sourceFileCache.has(key)) {
      return sourceFileCache.get(key);
    }
    const file = getSourceFile(fileName, languageVersionOrOptions, onError, shouldCreate);
    if (!resolver.inTree(fileName) && file !== undefined) {
      sourceFileCache.set(key, file);
    }
    return file;
  };
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (fileName) => probes.has(fileName) || fileExists(fileName);
  const readFile = host.readFile.bind(host);
  host.readFile = (fileName) => probes.get(fileName) ?? readFile(fileName);
  host.resolveModuleNameLiterals = (literals, containingFile, _redirected, compilerOptions, containingSourceFile) =>
    literals.map((literal) => resolver.resolveModule(literal.text, containingFile, compilerOptions, host, ts.getModeForUsageLocation(containingSourceFile, literal, compilerOptions)));
  host.resolveTypeReferenceDirectiveReferences = (references, containingFile, _redirected, compilerOptions, containingSourceFile) =>
    references.map((reference) => {
      const name = typeof reference === 'string' ? reference : reference.fileName.toLowerCase();
      const mode = typeof reference === 'string' || containingSourceFile === undefined ? undefined : ts.getModeForFileReference(reference, containingSourceFile.impliedNodeFormat);
      return resolver.resolveTypeReference(name, containingFile, compilerOptions, host, mode);
    });
  return host;
}

/**
 * Options that only steer emit or project builds, or that would redirect module resolution away
 * from this tree's own workspace sources (`paths`, `baseUrl`, `rootDirs`).
 */
const DROPPED_OPTIONS = new Set(['rootDir', 'outDir', 'declarationDir', 'tsBuildInfoFile', 'paths', 'baseUrl', 'rootDirs', 'composite', 'incremental', 'declaration', 'declarationMap', 'sourceMap', 'inlineSourceMap', 'emitDeclarationOnly', 'build']);

function programOptions(ts, config, resolver, pkgDir) {
  const options = Object.fromEntries(Object.entries(config.options).filter(([key]) => !DROPPED_OPTIONS.has(key)));
  options.noEmit = true;
  options.skipLibCheck = true;
  options.typeRoots = resolver.typeRoots(join(pkgDir, PROBE_NAME));
  // A probe file sits beside each entry source; it must not trip the package's own lint flags.
  options.noUnusedLocals = false;
  options.noUnusedParameters = false;
  if (options.moduleResolution === undefined) {
    options.moduleResolution = ts.ModuleResolutionKind.Bundler;
  }
  return options;
}

function diagnosticText(ts, diagnostic, treeRoot, installRoot) {
  const where =
    diagnostic.file === undefined
      ? ''
      : `${normalisePath(diagnostic.file.fileName, treeRoot, installRoot)}:${String(diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1)}: `;
  const message = typeof diagnostic.messageText === 'string' ? diagnostic.messageText : diagnostic.messageText.messageText;
  return `${where}TS${String(diagnostic.code)} ${normaliseText(message, treeRoot, installRoot).replaceAll(treeRoot, '<tree>').replaceAll(installRoot, '<install>')}`;
}

// ---------------------------------------------------------------------------------------------
// Normalised text
// ---------------------------------------------------------------------------------------------

function normalisePath(file, treeRoot, installRoot) {
  const posix = file.split(sep).join('/');
  const modules = posix.lastIndexOf('/node_modules/');
  if (modules !== -1) {
    return posix.slice(modules + '/node_modules/'.length);
  }
  for (const root of [treeRoot, installRoot]) {
    const inside = relative(root, file);
    if (!inside.startsWith('..') && inside !== file) {
      return inside.split(sep).join('/');
    }
  }
  return posix;
}

function normaliseText(text, treeRoot, installRoot) {
  return text.replace(/import\("([^"]+)"\)/gu, (_match, path) => `import("${path.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(path) ? normalisePath(path, treeRoot, installRoot) : path}")`);
}

// ---------------------------------------------------------------------------------------------
// Reading the exports of an entry point
// ---------------------------------------------------------------------------------------------

class Reader {
  constructor(ts, program, treeRoot, installRoot) {
    this.ts = ts;
    this.program = program;
    this.checker = program.getTypeChecker();
    this.treeRoot = treeRoot;
    this.installRoot = installRoot;
    this.rootSymbol = null;
    this.references = new Map();
    // The pinned compiler's type-node builder reports the resolved symbols it emits,
    // including module queries nested inside generics, tuples and object types.
    this.symbolTracker = { trackSymbol: (symbol) => {
      this.recordReference(symbol);
      return false; // No serialization diagnostic.
    } };
    const flags = ts.NodeBuilderFlags;
    this.nodeFlags = flags.NoTruncation | flags.UseAliasDefinedOutsideCurrentScope | flags.WriteTypeArgumentsOfSignature | flags.IgnoreErrors;
    this.printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
    this.scratch = ts.createSourceFile('contract-gate-print.ts', '', ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
    // The pinned checker uses a literal element-access assignment as a write location
    // for the supplied symbol, applying its mapper to inherited generic setters.
    const writeProbe = ts.createSourceFile('write.ts', 'obj["key"] = 0;', ts.ScriptTarget.Latest, true);
    this.writeLocation = writeProbe.statements[0].expression.left.argumentExpression;
  }

  print(node) {
    return this.printer.printNode(this.ts.EmitHint.Unspecified, node, this.scratch).replace(/\s*\n\s*/gu, ' ');
  }

  /**
   * A type as text, with the members of every union sorted. The checker orders a union by the
   * order its member types were created, which depends on what else the program contains; two
   * trees with the same declaration could otherwise print `1 | 2` and `2 | 1`.
   */
  typeText(type, extraFlags = 0) {
    const { ts } = this;
    const node = this.checker.typeToTypeNode(type, undefined, this.nodeFlags | extraFlags, undefined, this.symbolTracker);
    if (node === undefined) {
      return this.text(this.checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation));
    }
    const sortUnions = (context) => {
      const visit = (child) => {
        const visited = ts.visitEachChild(child, visit, context);
        if (ts.isUnionTypeNode(visited)) {
          const members = visited.types.map((member) => ({ member, text: this.print(member) })).sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
          return ts.factory.updateUnionTypeNode(visited, ts.factory.createNodeArray(members.map((entry) => entry.member)));
        }
        return visited;
      };
      return (root) => ts.visitNode(root, visit);
    };
    const result = ts.transform(node, [sortUnions]);
    const text = this.print(result.transformed[0]);
    result.dispose();
    return this.text(text);
  }

  recordReference(symbol) {
    if (!symbol) return;
    const { ts, checker } = this;
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if (target === this.rootSymbol || this.references.has(target)) return;
    if (!(target.flags & (ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Enum | ts.SymbolFlags.Function | ts.SymbolFlags.Variable | ts.SymbolFlags.Module))) return;
    const declaration = target.declarations?.[0];
    if (declaration === undefined) return;
    const file = relative(this.treeRoot, declaration.getSourceFile().fileName).split(sep).join('/');
    if (file.startsWith('../') || file.split('/').includes('node_modules')) return;
    const qualified = checker.getFullyQualifiedName(target).replace(/^"[^"]+"(?:\.|$)/u, '');
    this.references.set(target, `${file}:${qualified || '<module>'}`);
  }

  text(value) {
    return normaliseText(value, this.treeRoot, this.installRoot);
  }

  type(type) {
    return this.typeText(type);
  }

  typeParameters(parameters) {
    if (parameters === undefined || parameters.length === 0) {
      return '';
    }
    const each = parameters.map((parameter) => {
      const constraint = parameter.getConstraint();
      const fallback = parameter.getDefault();
      const declarations = parameter.symbol.declarations ?? [];
      const modifiers = declarations.flatMap((node) => this.ts.isTypeParameterDeclaration(node)
        ? (this.ts.getModifiers(node) ?? []).map((modifier) => this.ts.tokenToString(modifier.kind))
        : []);
      const prefix = [...new Set(modifiers)].sort().map((modifier) => `${modifier} `).join('');
      return `${prefix}${parameter.symbol.name}${constraint === undefined ? '' : ` extends ${this.type(constraint)}`}${fallback === undefined ? '' : ` = ${this.type(fallback)}`}`;
    });
    return `<${each.join(', ')}>`;
  }

  /** A signature with parameter names left out: they are not part of the API. */
  signature(signature) {
    const { ts, checker } = this;
    const parameters = [];
    if (signature.thisParameter !== undefined) {
      parameters.push(`this: ${this.type(checker.getTypeOfSymbol(signature.thisParameter))}`);
    }
    for (const parameter of signature.getParameters()) {
      const declaration = parameter.valueDeclaration;
      const rest = declaration !== undefined && ts.isParameter(declaration) && declaration.dotDotDotToken !== undefined;
      const optional = declaration !== undefined && ts.isParameter(declaration) && checker.isOptionalParameter(declaration);
      parameters.push(`${rest ? '...' : ''}${optional ? '?' : ''}${this.type(checker.getTypeOfSymbol(parameter))}`);
    }
    const predicate = checker.getTypePredicateOfSignature(signature);
    let returns;
    if (predicate !== undefined) {
      const subject = predicate.parameterIndex === undefined ? 'this' : `$${String(predicate.parameterIndex)}`;
      const asserts = predicate.kind === ts.TypePredicateKind.AssertsThis || predicate.kind === ts.TypePredicateKind.AssertsIdentifier ? 'asserts ' : '';
      returns = `${asserts}${subject}${predicate.type === undefined ? '' : ` is ${this.type(predicate.type)}`}`;
    } else {
      returns = this.type(checker.getReturnTypeOfSignature(signature));
    }
    const abstract = (signature.flags & ts.SignatureFlags.Abstract) !== 0 ? 'abstract ' : '';
    return `${abstract}${this.typeParameters(signature.getTypeParameters())}(${parameters.join(', ')}) => ${returns}`;
  }

  /** Broad, disjoint argument domains. Structural and generic types are left unknown. */
  argumentDomains(type) {
    const { ts, checker } = this;
    const options = this.program.getCompilerOptions();
    // With loose null checks, null and undefined are accepted across primitive domains.
    if (!(options.strictNullChecks ?? options.strict)) return null;
    if (type.isUnion()) {
      const parts = type.types.map((part) => this.argumentDomains(part));
      return parts.includes(null) ? null : parts.flat();
    }
    const domains = [
      [ts.TypeFlags.StringLike, 'string'], [ts.TypeFlags.NumberLike, 'number'],
      [ts.TypeFlags.BooleanLike, 'boolean'], [ts.TypeFlags.BigIntLike, 'bigint'],
      [ts.TypeFlags.ESSymbolLike, 'symbol'], [ts.TypeFlags.Null, 'null'],
      [ts.TypeFlags.Undefined | ts.TypeFlags.Void, 'undefined'], [ts.TypeFlags.NonPrimitive, 'object'],
    ];
    for (const [flag, domain] of domains) {
      if (type.flags & flag) return [domain];
    }
    // Library arrays and typed arrays exclude primitives. Arbitrary interfaces can also
    // describe primitives (e.g. { length: number } describes a string).
    if (checker.isArrayType(type) || checker.isTupleType(type)) return ['object'];
    if (type.symbol?.declarations?.some((d) => this.program.isSourceFileDefaultLibrary(d.getSourceFile())) &&
        /^(?:Uint(?:8|8Clamped|16|32)|Int(?:8|16|32)|Float(?:16|32|64)|BigInt64|BigUint64)Array$/u.test(type.symbol.name)) return ['object'];
    return null;
  }

  /** One argument shape per tuple alternative. Unknown rest lengths remain unbounded. */
  argumentShapes(signature) {
    const { ts, checker } = this;
    const parameters = signature.getParameters();
    const rest = ts.signatureHasRestParameter(signature);
    const leading = (rest ? parameters.slice(0, -1) : parameters).map((p) => checker.getTypeOfSymbol(p));
    const domains = leading.map((type) => this.argumentDomains(type));
    const acceptsVoid = (type) => (type.flags & ts.TypeFlags.Void) !== 0 || (type.isUnion() && type.types.some(acceptsVoid));
    let minimum = Math.min(signature.minArgumentCount, leading.length);
    while (minimum > 0 && acceptsVoid(leading[minimum - 1])) minimum--;
    if (!rest) return [{ min: minimum, max: leading.length, domains }];

    const tail = checker.getTypeOfSymbol(parameters.at(-1));
    return (tail.isUnion() ? tail.types : [tail]).map((alternative) => {
      if (!checker.isTupleType(alternative)) return { min: minimum, max: Infinity, domains };
      const flags = alternative.target.elementFlags;
      const elements = checker.getTypeArguments(alternative);
      const required = elements.filter((type, index) => (flags[index] & ts.ElementFlags.Required) !== 0 && !acceptsVoid(type)).length;
      const variable = flags.findIndex((flag) => (flag & ts.ElementFlags.Variable) !== 0);
      const fixed = variable < 0 ? elements : elements.slice(0, variable);
      return {
        min: required > 0 ? leading.length + required : minimum,
        max: variable < 0 ? leading.length + elements.length : Infinity,
        domains: [...domains, ...fixed.map((type) => this.argumentDomains(type))],
      };
    });
  }

  signatures(type, kind) {
    const signatures = this.checker.getSignaturesOfType(type, kind);
    return signatures.map((signature) => ({
      text: this.signature(signature),
      shapes: signatures.length > 1 ? this.argumentShapes(signature) : [],
    }));
  }

  /** Public members of an object type: name -> { optional, readonly, method, text }. */
  members(type, owner) {
    const { ts, checker } = this;
    const members = new Map();
    for (const property of checker.getPropertiesOfType(type)) {
      const name = property.name;
      if (name.startsWith('__#') || (property.flags & ts.SymbolFlags.Prototype) !== 0) {
        continue;
      }
      const declaration = property.valueDeclaration ?? property.declarations?.[0];
      const modifiers = ts.getDeclarationModifierFlagsFromSymbol(property);
      const writeModifiers = ts.getDeclarationModifierFlagsFromSymbol(property, true);
      const privateRead = (modifiers & ts.ModifierFlags.Private) !== 0;
      const privateWrite = (writeModifiers & ts.ModifierFlags.Private) !== 0;
      if ((privateRead && privateWrite) || (declaration !== undefined && declaration.name !== undefined && ts.isPrivateIdentifier(declaration.name))) {
        continue;
      }
      const flags = property.flags;
      const optional = (flags & ts.SymbolFlags.Optional) !== 0;
      const accessorOnly = (flags & ts.SymbolFlags.GetAccessor) !== 0 && (flags & ts.SymbolFlags.SetAccessor) === 0;
      // Mapped symbols keep the original declaration, even when a mapping removes readonly.
      const readonly = (ts.getCheckFlags(property) & ts.CheckFlags.Readonly) !== 0 ||
        (ts.getDeclarationModifierFlagsFromSymbol(property) & ts.ModifierFlags.Readonly) !== 0 || accessorOnly;
      const method = (flags & ts.SymbolFlags.Method) !== 0;
      const protectedMember = (modifiers & ts.ModifierFlags.Protected) !== 0;
      const abstract = (modifiers & ts.ModifierFlags.Abstract) !== 0;
      const memberType = checker.getTypeOfSymbol(property);
      const calls = method ? this.signatures(checker.getNonNullableType(memberType), ts.SignatureKind.Call) : [];
      const setter = property.declarations?.find((node) => ts.isSetAccessorDeclaration(node));
      let writeType = '';
      if (setter !== undefined) {
        const visibility = (writeModifiers & ts.ModifierFlags.Protected) !== 0 ? 'protected ' : '';
        writeType = privateWrite ? '; private set' : `; ${visibility}set: ${this.type(checker.getTypeOfSymbolAtLocation(property, this.writeLocation))}`;
      }
      const body = method ? calls.map((call) => call.text).join('; ') : (privateRead ? 'private get' : this.type(memberType)) + writeType;
      const header = `${protectedMember ? 'protected ' : ''}${abstract ? 'abstract ' : ''}${readonly ? 'readonly ' : ''}${method ? 'method ' : ''}${name}${optional ? '?' : ''}`;
      const text = `${header}: ${body}`;
      members.set(name, { optional, readonly, method, abstract, owner, text, header, calls });
    }
    for (const info of checker.getIndexInfosOfType(type)) {
      const key = `[${this.type(info.keyType)}]`;
      members.set(key, { indexSignature: true, readonly: info.isReadonly, method: false, owner, text: `${info.isReadonly ? 'readonly ' : ''}${key}: ${this.type(info.type)}` });
    }
    return members;
  }

  /** Whether an alias type is an object type whose members can be compared one by one. */
  decomposable(type) {
    const { ts } = this;
    if ((type.flags & ts.TypeFlags.Object) === 0) {
      return false;
    }
    const objectFlags = type.objectFlags ?? 0;
    return (objectFlags & ts.ObjectFlags.Mapped) === 0 && (objectFlags & (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Interface | ts.ObjectFlags.Reference)) !== 0;
  }

  variableKind(symbol) {
    const { ts } = this;
    const declaration = symbol.valueDeclaration;
    if (declaration !== undefined && ts.isVariableDeclaration(declaration) && ts.isVariableDeclarationList(declaration.parent)) {
      const flags = declaration.parent.flags;
      return (flags & ts.NodeFlags.Const) !== 0 ? 'const' : (flags & ts.NodeFlags.Let) !== 0 ? 'let' : 'var';
    }
    return 'variable';
  }

  /**
   * One export: its kind, whether it is exported type-only (a value that the entry point lets
   * consumers use only as a type), signatures, members, and the text of the rest.
   */
  describe(symbol, typeOnly) {
    const { ts, checker } = this;
    const flags = symbol.flags;
    const kinds = [];
    const item = { kind: '', typeOnly, typeParameters: '', text: null, calls: [], constructs: [], members: new Map(), statics: new Map() };
    if ((flags & ts.SymbolFlags.Class) !== 0) {
      const declaration = symbol.declarations?.find((node) => ts.isClassDeclaration(node) || ts.isClassExpression(node));
      kinds.push(declaration !== undefined && (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Abstract) !== 0 ? 'abstract class' : 'class');
      const instance = checker.getDeclaredTypeOfSymbol(symbol);
      item.typeParameters = this.typeParameters(instance.typeParameters);
      const statics = checker.getTypeOfSymbol(symbol);
      item.constructs = this.signatures(statics, ts.SignatureKind.Construct);
      const constructor = checker.getSignaturesOfType(statics, ts.SignatureKind.Construct)[0]?.getDeclaration();
      const access = constructor === undefined ? 0 : ts.getCombinedModifierFlags(constructor);
      item.constructorAccess = access & ts.ModifierFlags.Private ? 'private' : access & ts.ModifierFlags.Protected ? 'protected' : 'public';
      item.members = this.members(instance, 'class');
      item.statics = this.members(statics, 'class');
    } else if ((flags & ts.SymbolFlags.Interface) !== 0) {
      kinds.push('interface');
      const declared = checker.getDeclaredTypeOfSymbol(symbol);
      item.typeParameters = this.typeParameters(declared.typeParameters);
      item.calls = this.signatures(declared, ts.SignatureKind.Call);
      item.constructs = this.signatures(declared, ts.SignatureKind.Construct);
      item.members = this.members(declared, 'interface');
    } else if ((flags & ts.SymbolFlags.TypeAlias) !== 0) {
      kinds.push('type');
      const declared = checker.getDeclaredTypeOfSymbol(symbol);
      const parameters = checker.getTypeAliasTypeParameters?.(symbol) ?? symbol.declarations?.find((node) => ts.isTypeAliasDeclaration(node))?.typeParameters?.map((node) => checker.getTypeAtLocation(node));
      item.typeParameters = this.typeParameters(parameters);
      if (this.decomposable(declared) && checker.getSignaturesOfType(declared, ts.SignatureKind.Call).length === 0) {
        item.constructs = this.signatures(declared, ts.SignatureKind.Construct);
        item.members = this.members(declared, 'type');
      } else {
        item.text = this.typeText(declared, ts.NodeBuilderFlags.InTypeAlias);
      }
    }
    if ((flags & ts.SymbolFlags.Enum) !== 0) {
      kinds.push((flags & ts.SymbolFlags.ConstEnum) !== 0 ? 'const enum' : 'enum');
      for (const member of checker.getExportsOfModule(symbol)) {
        const declaration = member.valueDeclaration;
        const constant = declaration !== undefined && ts.isEnumMember(declaration) ? checker.getConstantValue(declaration) : undefined;
        item.members.set(member.name, { optional: false, readonly: true, method: false, owner: 'enum', text: `${member.name} = ${constant === undefined ? 'computed' : stringifyJson(constant)}` });
      }
    }
    if ((flags & ts.SymbolFlags.Function) !== 0) {
      kinds.push('function');
      item.calls = this.signatures(checker.getTypeOfSymbol(symbol), ts.SignatureKind.Call);
    }
    if ((flags & ts.SymbolFlags.Variable) !== 0) {
      kinds.push(this.variableKind(symbol));
      const text = this.type(checker.getTypeOfSymbol(symbol));
      // A type alias merged with a const keeps both: the alias's text, then the value's type.
      item.text = item.text === null ? text : `${item.text}; value: ${text}`;
    }
    if ((flags & (ts.SymbolFlags.ValueModule | ts.SymbolFlags.NamespaceModule)) !== 0 && kinds.length === 0) {
      kinds.push('namespace');
    }
    if (kinds.length === 0) {
      kinds.push('unknown');
      item.text = this.type(checker.getTypeOfSymbol(symbol));
    }
    item.kind = kinds.join(' + ');
    return item;
  }
}

/** Walk named exports, keeping namespace aliases distinct and stopping recursive module links. */
function* moduleExports(ts, checker, moduleSymbol, valuesOnly = false, path = [], ancestors = new Set()) {
  const parents = new Set(ancestors).add(moduleSymbol);
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    const target = (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
    if (valuesOnly && (!(target.flags & ts.SymbolFlags.Value) || checker.getTypeOnlyAliasDeclaration(symbol))) continue;
    const segments = [...path, symbol.name];
    // Quote non-identifiers so a literal export named "a.b" differs from namespace a's b.
    const name = segments.map((segment) => ts.isIdentifierText(segment, ts.ScriptTarget.Latest) ? segment : stringifyJson(segment)).join('.');
    yield { name, target, segments };
    if ((target.flags & ts.SymbolFlags.Module) !== 0 && !parents.has(target)) {
      yield* moduleExports(ts, checker, target, valuesOnly, segments, parents);
    }
  }
}

/** The export names of a module that cannot be used as values: decided by the checker itself. */
function probeSource(entryFile, probeFile, names) {
  // The probe sits beside the entry source; `./x.js` names `./x.ts` under every resolution mode.
  let from = relative(dirname(probeFile), entryFile).split(sep).join('/').replace(/\.(m|c)?tsx?$/u, (extension) => extension.replace('ts', 'js').replace('x', ''));
  if (!from.startsWith('.')) {
    from = `./${from}`;
  }
  return [`import * as entry from ${stringifyJson(from)};`, ...names.map(({ segments }) => `void entry${segments.map((segment) => `[${stringifyJson(segment)}]`).join('')};`), ''].join('\n');
}

function readEntry(ts, program, reader, entryFile, probeFile, names, entryLabel, problems) {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entryFile);
  const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  if (moduleSymbol === undefined) {
    problems.push(`${entryLabel} is not a module`);
    return new Map();
  }
  const typeOnly = new Set();
  const probe = program.getSourceFile(probeFile);
  for (const diagnostic of program.getSemanticDiagnostics(probe)) {
    const line = probe.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line;
    if (line === 0) {
      problems.push(`the probe cannot import ${entryLabel}: TS${String(diagnostic.code)} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
    } else {
      typeOnly.add(names[line - 1].name);
    }
  }
  const exports = new Map();
  const namesAndTargets = [...moduleExports(ts, checker, moduleSymbol)];
  for (const { name, target } of namesAndTargets) {
    reader.rootSymbol = target;
    reader.references.clear();
    exports.set(name, reader.describe(target, typeOnly.has(name)));
    // Map iteration also visits references discovered by describe(), once per symbol.
    for (const [referenced, identity] of reader.references) {
      const key = `${name} -> ${identity}`;
      if (exports.has(key)) {
        problems.push(`${entryLabel} contains two reachable types with identity ${key}`);
        continue;
      }
      exports.set(key, reader.describe(referenced, true));
      if (referenced.flags & ts.SymbolFlags.Module) {
        for (const child of moduleExports(ts, checker, referenced, true)) {
          exports.set(`${key}.${child.name}`, reader.describe(child.target, false));
        }
      }
    }
  }
  return exports;
}

function valueCandidates(ts, program, entryFile) {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entryFile);
  const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  if (moduleSymbol === undefined) {
    return [];
  }
  return [...moduleExports(ts, checker, moduleSymbol)]
    .filter(({ target }) => (target.flags & ts.SymbolFlags.Value) !== 0)
    .map(({ name, segments }) => ({ name, segments }));
}

// ---------------------------------------------------------------------------------------------
// The snapshot of a tree
// ---------------------------------------------------------------------------------------------

/**
 * The public TypeScript API of each of `dirs` (package directories) in a tree, computed from
 * the tree's own sources. Fails closed with GEORDI_E_CONTRACT_GATE_SNAPSHOT when a package's
 * API cannot be read exactly: a module that does not resolve, an entry with no source, or a
 * compiler error in the program.
 */
export function typescriptApis(tree, dirs, installRoot) {
  const result = new Map();
  if (dirs.length === 0) {
    return result;
  }
  const ts = typescript(installRoot);
  const packages = workspacePackages(tree);
  for (const dir of [...dirs].sort()) {
    const pkg = packages.find((candidate) => candidate.dir === dir);
    if (pkg === undefined) {
      throw snapshotError(`${tree.description}: ${dir}/package.json does not exist`, [`${dir}/package.json`]);
    }
    result.set(dir, packageApi(ts, tree, pkg, packages, installRoot));
  }
  return result;
}

function packageApi(ts, tree, pkg, packages, installRoot) {
  const resolver = new Resolver(ts, tree, installRoot, packages);
  const configs = buildConfigs(tree, pkg).map((path) => parseConfig(ts, tree, path));
  const layout = layoutOf(tree, pkg, configs[0] ?? null);
  const entries = new Map();
  const jobs = new Map();
  for (const [subpath, targets] of entryPoints(pkg.manifest)) {
    const declarations = [];
    const variants = targets.variants.length > 0 ? targets.variants : [{ conditions: [], target: targets.types ?? targets.runtime, explicit: targets.types !== null }];
    const entry = { typescript: false, target: targets.runtime ?? 'null', branches: [], declarations };
    entries.set(subpath, entry);
    for (const { conditions, target, explicit } of variants) {
      const label = conditions.length === 0 ? subpath : `${subpath} [${conditions.join(', ')}]`;
      const choice = { conditions, label, exports: null };
      declarations.push(choice);
      if (target === null) continue;
      const source = declarationSource(tree, pkg, target, layout);
      if (source === null) {
        if (explicit) {
          throw snapshotError(
            `${tree.description}: ${pkg.dir}/package.json exports ${label} with types ${target}, which maps to no TypeScript source under the package's rootDir`,
            [`${pkg.dir}/package.json`],
          );
        }
        continue;
      }
      const absolute = tree.absolute(source);
      const config = configs.find((candidate) => candidate.fileNames.has(absolute.split(sep).join('/')));
      if (config === undefined) {
        throw snapshotError(
          `${tree.description}: ${source}, the source of ${pkg.name} ${label}, is in none of the tsconfig files the package builds with (${configs.map((candidate) => candidate.path).join(', ') || 'none'})`,
          [pkg.dir],
        );
      }
      choice.typescript = true;
      entry.typescript = true;
      entry.target = 'typescript';
      const list = jobs.get(config.path) ?? { config, entries: [] };
      list.entries.push({ subpath: label, source, absolute, choice });
      jobs.set(config.path, list);
    }
    entry.branches = assetBranches(targets.branches, declarations);
  }
  const exports = new Map();
  for (const { config, entries: jobEntries } of [...jobs.values()].sort((a, b) => (a.config.path < b.config.path ? -1 : 1))) {
    readProgram(ts, tree, pkg, resolver, installRoot, config, jobEntries, exports);
  }
  return { name: pkg.name, version: pkg.version, entries, exports: new Map([...exports].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) };
}

/** Read the entries of one package that build with one tsconfig into `exports`. */
function readProgram(ts, tree, pkg, resolver, installRoot, config, jobEntries, exports) {
  const options = programOptions(ts, config, resolver, tree.absolute(pkg.dir));
  // First pass: which exports have a value meaning. Second pass: probe each, then read.
  const plain = ts.createProgram({ rootNames: jobEntries.map((entry) => entry.absolute), options, host: createHost(ts, options, resolver, new Map()) });
  failOnErrors(ts, tree, pkg, plain, resolver, installRoot, config.path);
  const probes = new Map();
  const names = new Map();
  jobEntries.forEach((entry, index) => {
    const probeFile = join(dirname(entry.absolute), `__contract_gate_probe_${String(index)}__.ts`);
    const candidates = valueCandidates(ts, plain, entry.absolute);
    names.set(entry.subpath, { probeFile, candidates });
    probes.set(probeFile, probeSource(entry.absolute, probeFile, candidates));
  });
  const program = ts.createProgram({ rootNames: [...jobEntries.map((entry) => entry.absolute), ...probes.keys()], options, host: createHost(ts, options, resolver, probes), oldProgram: plain });
  const reader = new Reader(ts, program, tree.dir, installRoot);
  const problems = [];
  for (const entry of jobEntries) {
    const { probeFile, candidates } = names.get(entry.subpath);
    entry.choice.exports = readEntry(ts, program, reader, entry.absolute, probeFile, candidates, `${pkg.name} ${entry.subpath}`, problems);
    for (const [name, item] of entry.choice.exports) {
      exports.set(exportKey(entry.subpath, name), item);
    }
  }
  if (problems.length > 0) {
    throw snapshotError(`${tree.description}: cannot read the TypeScript API of ${pkg.name}: ${problems.join('; ')}`, [pkg.dir]);
  }
}

/** `name` for the root entry point, `./sub:name` for a subpath export. */
export function exportKey(subpath, name) {
  return subpath === '.' ? name : `${subpath}:${name}`;
}

function failOnErrors(ts, tree, pkg, program, resolver, installRoot, configPath) {
  const diagnostics = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()].filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  const problems = [...resolver.problems, ...diagnostics.slice(0, 8).map((diagnostic) => diagnosticText(ts, diagnostic, tree.dir, installRoot))];
  if (problems.length > 0) {
    const more = diagnostics.length > 8 ? ` (and ${String(diagnostics.length - 8)} more)` : '';
    throw snapshotError(
      `${tree.description}: the TypeScript API of ${pkg.name} cannot be computed exactly, because its program (${configPath}, workspace packages resolved to this tree's sources) has errors: ${problems.join('; ')}${more}`,
      [pkg.dir],
    );
  }
}
