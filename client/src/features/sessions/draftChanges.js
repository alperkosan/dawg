const privateKeys = new Set(['workspace', 'active_pattern_id', 'collaborators']);
const blockedKeys = new Set(['constructor', 'prototype', '__proto__']);
const maxBytes = 256 * 1024;
const object = value => value !== null && typeof value === 'object';
const index = value => Number.isSafeInteger(value) && value >= 0;
const field = key => typeof key === 'string' && key && key.length <= 160 && !key.includes('\0') && !blockedKeys.has(key);
const validPath = path => Array.isArray(path) && path.length && path.length <= 16 &&
  field(path[0]) && !privateKeys.has(path[0]) && path.every(k => field(k) || index(k));

// A PostgreSQL jsonb object need not arrive in the serializer's key order.
function equal(a, b) {
  if (a === b) return true;
  if (!object(a) || !object(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && equal(a[k], b[k]));
}

function diff(previous, next) {
  const changes = [];
  const path = [];
  function add(operation) {
    if (changes.length >= 128 || !validPath(path)) return false;
    changes.push({ ...operation, path: [...path] });
    return true;
  }

  function visit(a, b) {
    if (a === b) return true;
    if (!object(a) || !object(b) || Array.isArray(a) !== Array.isArray(b) || path.length === 16) {
      return add({ op: 'set', value: b });
    }
    if (Array.isArray(a)) {
      if (a.length !== b.length) {
        // One disjoint replacement per resized array. An inserted note must
        // never shift the index of a subsequent change in the same revision.
        const limit = Math.min(a.length, b.length);
        let start = 0, tail = 0;
        while (start < limit && equal(a[start], b[start])) start++;
        while (tail < limit - start && equal(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail++;
        if (b.length - tail - start > 2048) return false;
        return add({ op: 'splice', start, deleteCount: a.length - tail - start, items: b.slice(start, b.length - tail) });
      }
      for (let i = 0; i < b.length; i++) {
        path.push(i);
        if (!visit(a[i], b[i])) return false;
        path.pop();
      }
      return true;
    }
    for (const key of Object.keys(a)) {
      if (Object.hasOwn(b, key) || (!path.length && privateKeys.has(key))) continue;
      path.push(key);
      if (!add({ op: 'remove' })) return false;
      path.pop();
    }
    for (const key of Object.keys(b)) {
      if (!path.length && privateKeys.has(key)) continue;
      path.push(key);
      if (!visit(Object.hasOwn(a, key) ? a[key] : undefined, b[key])) return false;
      path.pop();
    }
    return true;
  }
  return visit(previous, next) && changes.length ? changes : null;
}

export function prepareStudioWrite(source, serialized, supportsDelta) {
  // The serializer can return mutable store references and undefined fields.
  // Keep a detached copy of the wire value for the next acknowledged base.
  const full = JSON.stringify(serialized);
  const projectData = JSON.parse(full);
  if (supportsDelta && source) {
    const changes = diff(source, projectData);
    if (changes) {
      const encoded = JSON.stringify(changes);
      if (encoded.length < full.length && encoded.length <= maxBytes && new TextEncoder().encode(encoded).length <= maxBytes) {
        return { projectData, payload: { changes } };
      }
    }
  }
  return { projectData, payload: { projectData } };
}

// Apply only server-confirmed changes to a detached revision. The original
// remains usable if we need to fall back to a complete download.
export function applyStudioChanges(source, changes) {
  if (!source || !Array.isArray(changes) || !changes.length || changes.length > 128) return null;
  const draft = structuredClone(source);
  const seen = [];
  for (const edit of changes) {
    const path = edit?.path;
    if (!validPath(path) || seen.some(p => path.slice(0, p.length).every((k, i) => p[i] === k))) return null;
    seen.push(path);
    let parent = draft;
    for (let i = 0; i < path.length; i++) {
      const key = path[i];
      if (!object(parent) || Array.isArray(parent) !== index(key)) return null;
      if (!Object.hasOwn(parent, key) && (i < path.length - 1 || edit.op !== 'set' || Array.isArray(parent))) return null;
      if (i < path.length - 1) parent = parent[key];
    }
    const key = path[path.length - 1];
    if (edit.op === 'set' && Object.hasOwn(edit, 'value')) {
      parent[key] = edit.value;
    } else if (edit.op === 'remove' && !Array.isArray(parent)) {
      delete parent[key];
    } else if (edit.op === 'splice') {
      const array = parent[key];
      const { start, deleteCount, items } = edit;
      if (!Array.isArray(array) || !index(start) || !index(deleteCount) || start + deleteCount > array.length ||
        !Array.isArray(items) || items.length > 2048) return null;
      array.splice(start, deleteCount, ...items);
    } else return null;
  }
  if (!Array.isArray(draft.patterns) || !draft.patterns.every(object) ||
    !Array.isArray(draft.instruments) || !draft.instruments.every(object) ||
    !Array.isArray(draft.mixer?.tracks) || !Array.isArray(draft.arrangement?.tracks) ||
    !Array.isArray(draft.arrangement?.clips)) return null;
  return draft;
}

export async function readStudioDraft(request, current, source, epoch, seq, supportsDelta) {
  const target = current();
  if (!source || !supportsDelta || target?.seq !== seq + 1 || target.epoch !== epoch) return request('');
  const reply = await request('?fromSeq=' + seq + '&fromEpoch=' + epoch);
  if (reply?.projectData) return reply;
  const latest = current();
  if (reply?.snapshotDelta === 1 && reply.session?.id === target.id && reply.session.epoch === epoch &&
      reply.session.seq === seq + 1 && latest?.id === target.id && latest.epoch === epoch && latest.seq === seq + 1) {
    const projectData = applyStudioChanges(source, reply.changes);
    if (projectData) return { ...reply, projectData };
  }
  // Missing, malformed, or superseded patch. Do not advance the local cursor.
  return request('');
}
