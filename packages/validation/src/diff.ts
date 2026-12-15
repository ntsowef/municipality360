import { canonicalJson } from './canonical.js';

export interface ConfigDiffChange {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before: unknown;
  after: unknown;
}

export interface ConfigDiffSummary {
  hasChanges: boolean;
  addedCount: number;
  removedCount: number;
  changedCount: number;
  changes: ConfigDiffChange[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectDiffs(before: unknown, after: unknown, prefix: string, out: ConfigDiffChange[]): void {
  if (canonicalJson(before) === canonicalJson(after)) {
    return;
  }

  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of [...keys].sort()) {
      const nextPath = prefix ? `${prefix}.${key}` : key;
      const inBefore = Object.prototype.hasOwnProperty.call(before, key) && before[key] !== undefined;
      const inAfter = Object.prototype.hasOwnProperty.call(after, key) && after[key] !== undefined;
      if (!inBefore && inAfter) {
        out.push({ path: nextPath, kind: 'added', before: null, after: after[key] });
      } else if (inBefore && !inAfter) {
        out.push({ path: nextPath, kind: 'removed', before: before[key], after: null });
      } else {
        collectDiffs(before[key], after[key], nextPath, out);
      }
    }
    return;
  }

  out.push({
    path: prefix || '$',
    kind:
      before === undefined || before === null
        ? 'added'
        : after === undefined || after === null
          ? 'removed'
          : 'changed',
    before: before ?? null,
    after: after ?? null,
  });
}

/**
 * Computes a deterministic structural diff between two configuration JSON bodies.
 * Used by dry-run impact previews (E5-7) and the Control Tower configuration diff UI (E5-5).
 */
export function computeConfigDiff(before: unknown, after: unknown): ConfigDiffSummary {
  const changes: ConfigDiffChange[] = [];
  collectDiffs(before, after, '', changes);
  let addedCount = 0;
  let removedCount = 0;
  let changedCount = 0;
  for (const c of changes) {
    if (c.kind === 'added') addedCount += 1;
    else if (c.kind === 'removed') removedCount += 1;
    else changedCount += 1;
  }
  return {
    hasChanges: changes.length > 0,
    addedCount,
    removedCount,
    changedCount,
    changes,
  };
}
