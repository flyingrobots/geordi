export const NODE_KINDS = ['Rect', 'Text', 'Image', 'Group', 'Line', 'Ellipse', 'Path'] as const;

export type NodeKind = (typeof NODE_KINDS)[number];
