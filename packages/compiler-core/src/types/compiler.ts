import type { CanonicalSceneAst } from './ast.js';
import type { ArtifactMap } from './artifacts.js';
import type { Diagnostic } from './diagnostics.js';

export type InputFormat = 'graphql-sdl' | 'canonical-ast-json';

export interface CompileOptions {
  target: 'geordi-ir';
  emit: {
    /**
     * Emit `scene.geordi.json`, its source map `scene.geordi.map.json`, and
     * the receipt `scene.geordi.json.receipt` together. TypeScript-only
     * emission produces no IR receipt.
     *
     * @see [Artifact contract tests](https://github.com/flyingrobots/geordi/blob/abbe19a3c3adc989bcfcce34eb1b7856ba71c6be/packages/compiler-core/test/artifactBuilder.test.ts#L35-L73)
     */
    irJson?: boolean;
    tsTypes?: boolean;
    jsonSchema?: boolean;
    binaryPack?: boolean;
  };
  strict?: boolean;
  failOnWarnings?: boolean;
  canonicalize?: boolean;
}

export interface CompilerInput {
  format: InputFormat;
  source: string;
  filename?: string;
  options?: CompileOptions;
}

export interface CompileMetadata {
  compilerVersion: string;
  irVersion?: string;
  inputFormat: InputFormat;
  hashAlgorithm?: 'sha256';
}

export interface CompileResult {
  ok: boolean;
  ast?: CanonicalSceneAst;
  artifacts: ArtifactMap;
  diagnostics: Diagnostic[];
  metadata: CompileMetadata;
}
