export function buildSopOutline<T extends { kind: string; text?: string }>(
  blocks: T[],
): Array<{ id: string; number: string; title: string; level: 1 | 2 }>;
