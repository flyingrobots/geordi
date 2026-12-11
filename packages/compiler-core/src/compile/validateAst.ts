import type { CanonicalSceneAst, NodeKind } from '../types/ast.js';
import type { CompileOptions } from '../types/compiler.js';
import type { Diagnostic } from '../types/diagnostics.js';
import { GeordiErrorCode } from '../errors/codes.js';

const VALID_NODE_KINDS = new Set<string>([
  'Rect',
  'Text',
  'Image',
  'Group',
  'Line',
  'Ellipse',
  'Path',
] satisfies NodeKind[]);

const REQUIRED_PROPS: Partial<Record<NodeKind, string[]>> = {
  Rect: ['width', 'height'],
  Text: ['content'],
  Image: ['src'],
  Ellipse: ['rx', 'ry'],
  Line: ['x2', 'y2'],
  Path: ['d'],
};

// Exported for use in receipt fingerprint
export const VALIDATION_RULE_IDS: readonly string[] = [
  'sceneDimensions',
  'nodeKindValid',
  'duplicateId',
  'danglingRef',
  'cycleDetection',
  'requiredProps',
] as const;

export function validateCanonicalAst(
  ast: CanonicalSceneAst | undefined,
  _options?: CompileOptions,
): Diagnostic[] {
  if (!ast) return [];

  const diagnostics: Diagnostic[] = [];

  // ── Tier 1: Structural ────────────────────────────────────────────────────

  // 1. sceneDimensions
  if (!Number.isFinite(ast.scene.width) || ast.scene.width <= 0 ||
      !Number.isFinite(ast.scene.height) || ast.scene.height <= 0) {
    diagnostics.push({
      code: GeordiErrorCode.E_SCENE_DIMENSIONS_INVALID,
      severity: 'error',
      message: `Scene width/height must be > 0 (got width=${ast.scene.width}, height=${ast.scene.height})`,
    });
  }

  // 2. nodeKindValid
  for (const node of ast.nodes) {
    if (!VALID_NODE_KINDS.has(node.kind)) {
      diagnostics.push({
        code: GeordiErrorCode.E_NODE_KIND_INVALID,
        severity: 'error',
        message: `Unknown node kind "${node.kind}" on node "${node.id}"`,
        details: { nodeId: node.id, kind: node.kind },
      });
    }
  }

  // 3. duplicateId
  const idSet = new Set<string>();
  for (const node of ast.nodes) {
    if (idSet.has(node.id)) {
      diagnostics.push({
        code: GeordiErrorCode.E_NODE_DUPLICATE_ID,
        severity: 'error',
        message: `Duplicate node id "${node.id}"`,
        details: { nodeId: node.id },
      });
    }
    idSet.add(node.id);
  }

  // Build id set for reference checks (use deduplicated set from above)
  const nodeIds = idSet;

  // 4. danglingRef — parentId, binding.targetNodeId, animation.targetNodeId
  for (const node of ast.nodes) {
    if (node.parentId !== undefined && !nodeIds.has(node.parentId)) {
      diagnostics.push({
        code: GeordiErrorCode.E_PARENT_NOT_FOUND,
        severity: 'error',
        message: `Node "${node.id}" has parentId "${node.parentId}" which does not exist`,
        details: { nodeId: node.id, parentId: node.parentId },
      });
    }
  }
  for (const binding of ast.bindings ?? []) {
    if (!nodeIds.has(binding.targetNodeId)) {
      diagnostics.push({
        code: GeordiErrorCode.E_BIND_TARGET_NOT_FOUND,
        severity: 'error',
        message: `Binding "${binding.id}" references non-existent node "${binding.targetNodeId}"`,
        details: { bindingId: binding.id, targetNodeId: binding.targetNodeId },
      });
    }
  }
  for (const anim of ast.animations ?? []) {
    if (!nodeIds.has(anim.targetNodeId)) {
      diagnostics.push({
        code: GeordiErrorCode.E_REF_TARGET_NOT_FOUND,
        severity: 'error',
        message: `Animation "${anim.id}" references non-existent node "${anim.targetNodeId}"`,
        details: { refKind: 'animation', animationId: anim.id, targetNodeId: anim.targetNodeId },
      });
    }
  }

  // 5. Report cycle members in input order.
  const cycleIds = detectCycles(ast);
  for (const nodeId of cycleIds) {
    diagnostics.push({
      code: GeordiErrorCode.E_CYCLE_DETECTED,
      severity: 'error',
      message: `Cycle detected involving node "${nodeId}"`,
      details: { nodeId },
    });
  }

  // ── Tier 2: Semantic (only if Tier 1 clean) ───────────────────────────────
  const tier1HasErrors = diagnostics.some((d) => d.severity === 'error');
  if (tier1HasErrors) {
    return diagnostics;
  }

  // 6. requiredProps
  for (const node of ast.nodes) {
    const required = REQUIRED_PROPS[node.kind as NodeKind];
    if (!required) continue;
    for (const prop of required) {
      if (!(prop in node.props) || node.props[prop] === undefined || node.props[prop] === null) {
        diagnostics.push({
          code: GeordiErrorCode.E_PROP_REQUIRED_MISSING,
          severity: 'error',
          message: `Node "${node.id}" (kind=${node.kind}) is missing required prop "${prop}"`,
          details: { nodeId: node.id, kind: node.kind, prop },
        });
      }
    }
  }

  return diagnostics;
}

/**
 * Find strongly connected components in two iterative passes. Duplicate declarations
 * can give one ID multiple parents, even though a valid scene has at most one.
 */
function detectCycles(ast: CanonicalSceneAst): string[] {
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const { id } of ast.nodes) {
    parents.set(id, []);
    children.set(id, []);
  }
  for (const { id, parentId } of ast.nodes) {
    if (parentId === undefined || !parents.has(parentId)) continue;
    parents.get(id)?.push(parentId);
    children.get(parentId)?.push(id);
  }

  const seen = new Set<string>();
  const finished: string[] = [];
  for (const root of parents.keys()) {
    if (seen.has(root)) continue;
    const stack = [{ id: root, exiting: false }];
    for (let visit = stack.pop(); visit !== undefined; visit = stack.pop()) {
      if (visit.exiting) {
        finished.push(visit.id);
      } else if (!seen.has(visit.id)) {
        seen.add(visit.id);
        stack.push({ id: visit.id, exiting: true });
        for (const parent of parents.get(visit.id) ?? []) {
          stack.push({ id: parent, exiting: false });
        }
      }
    }
  }

  const cyclic = new Set<string>();
  seen.clear();
  for (const root of finished.reverse()) {
    if (seen.has(root)) continue;
    const component: string[] = [];
    const stack = [root];
    seen.add(root);
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      component.push(id);
      for (const child of children.get(id) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        stack.push(child);
      }
    }
    if (component.length > 1 || parents.get(root)?.includes(root)) {
      for (const id of component) cyclic.add(id);
    }
  }
  return [...parents.keys()].filter(id => cyclic.has(id));
}
