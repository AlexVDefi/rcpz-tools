import type { LinkFile } from './contract';

/** A resent job's files over the last send's: new and changed ones win, ones it dropped stay so a step from before still plays. */
export function mergeJobFiles(prev: readonly LinkFile[], next: readonly LinkFile[]): LinkFile[] {
  const fresh = new Set(next.map((f) => f.path.toLowerCase()));
  return [...prev.filter((f) => !fresh.has(f.path.toLowerCase())), ...next];
}

/** The steps a resent job adds to a worklist that already holds some, by AnimationSet name. */
export function addedSteps<T extends { animName: string }>(have: readonly string[], clips: readonly T[]): T[] {
  const known = new Set(have.map((n) => n.toLowerCase()));
  return clips.filter((c) => !known.has(c.animName.toLowerCase()));
}
