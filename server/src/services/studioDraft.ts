import { z } from 'zod';
import { AppError, BadRequestError } from '../utils/errors.js';

// The full payload and a reconstructed revision must meet the same contract.
export const studioProject = z.object({
  metadata: z.object({
    bpm: z.number().min(0.1).max(999).optional(),
    time_signature: z.string().max(10).nullish(),
    key_signature: z.string().max(10).nullish(),
  }).passthrough().optional(),
  patterns: z.array(z.record(z.unknown())),
  instruments: z.array(z.record(z.unknown())),
  arrangement: z.object({ tracks: z.array(z.unknown()), clips: z.array(z.unknown()) }).passthrough(),
  mixer: z.object({ tracks: z.array(z.unknown()) }).passthrough(),
}).passthrough().refine(data =>
  !!(data.patterns.length || data.instruments.length || data.mixer.tracks.length),
'The project has no instruments, patterns or mixer channels');

const invalid = () => new BadRequestError('Invalid draft change', 'INVALID_DRAFT_CHANGE');
const reserved = new Set(['__proto__', 'constructor', 'prototype']);
const personal = new Set(['workspace', 'active_pattern_id', 'collaborators']);
const index = z.number().int().nonnegative().safe();
const field = z.string().min(1).max(160).refine(name => !reserved.has(name) && !name.includes('\0'));
const path = z.array(z.union([field, index])).min(1).max(16)
  .refine(parts => typeof parts[0] === 'string' && !personal.has(parts[0]));
const change = z.discriminatedUnion('op', [
  z.object({ op: z.literal('set'), path, value: z.unknown().refine(v => v !== undefined) }).strict(),
  z.object({ op: z.literal('remove'), path }).strict(),
  z.object({ op: z.literal('splice'), path, start: index, deleteCount: index, items: z.array(z.unknown()).max(2048) }).strict(),
]);
type Change = z.infer<typeof change>;
export type StudioWrite = { projectData: Record<string, unknown> } | { changes: Change[] };

export function parseDraftChanges(input: unknown): Change[] {
  if (!Array.isArray(input) || !input.length || input.length > 128) throw invalid();
  let bytes: number;
  try { bytes = Buffer.byteLength(JSON.stringify(input)); }
  catch { throw invalid(); }
  if (bytes > 256 * 1024) throw new AppError(413, 'Draft changes too large', 'DRAFT_CHANGES_TOO_LARGE');
  const changes: Change[] = [];
  for (const item of input) {
    if (!Array.isArray(item?.path) || item.path.length > 16) throw invalid();
    const parsed = change.safeParse(item);
    if (!parsed.success) throw invalid();
    // Each path addresses the original revision. No operation may depend on
    // a prior splice or overwrite another operation's parent/descendant.
    const parts = parsed.data.path;
    if (changes.some(other => parts.slice(0, other.path.length).every((part, i) => part === other.path[i]))) throw invalid();
    changes.push(parsed.data);
  }
  return changes;
}

function container(value: unknown, key: string | number): Record<string | number, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) !== (typeof key === 'number')) throw invalid();
  if (Array.isArray(value) && !Object.hasOwn(value, key)) throw invalid();
  return value as Record<string | number, unknown>;
}

export function applyDraftChanges(previous: Record<string, unknown>, changes: Change[]) {
  // Keep the old revision intact for the guest contribution check.
  const draft = structuredClone(previous);
  for (const edit of changes) {
    const { path: parts } = edit;
    let node: unknown = draft;
    for (const part of parts.slice(0, -1)) {
      const parent = container(node, part);
      if (!Object.hasOwn(parent, part)) throw invalid();
      node = parent[part];
    }
    const key = parts[parts.length - 1];
    const parent = container(node, key);
    if (edit.op === 'set') {
      parent[key] = edit.value;
    } else if (edit.op === 'remove') {
      if (Array.isArray(parent) || !Object.hasOwn(parent, key)) throw invalid();
      delete parent[key];
    } else {
      const array = parent[key];
      if (!Object.hasOwn(parent, key) || !Array.isArray(array) || edit.start > array.length ||
        edit.deleteCount > array.length - edit.start) throw invalid();
      array.splice(edit.start, edit.deleteCount, ...edit.items);
    }
  }
  return studioProject.parse(draft);
}

export function encodeStudioDraft(draft: Record<string, unknown>) {
  const json = JSON.stringify(draft);
  // Repeated small writes must never grow the draft past Fastify's full body limit.
  if (Buffer.byteLength(json) > 10 * 1024 * 1024) throw new AppError(413, 'Draft too large', 'DRAFT_TOO_LARGE');
  return json;
}
