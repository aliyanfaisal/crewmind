import { newId, scan, Tombstone } from '@crewmind/core';
import { CrewmindError } from '../errors.js';
import { localMemoryHead } from '../git/memory.js';
import { indexMemory } from '../store/index-memory.js';
import { memberId, openWorkspace } from '../workspace.js';
import { findNote } from './find.js';
import { runSync, type SyncResult } from './sync.js';

export interface RetractResult {
  id: string;
  title: string;
  /** `discarded`: it was never shared. `retracted`: teammates lose it after a sync. */
  outcome: 'discarded' | 'retracted';
  sync?: SyncResult;
}

/**
 * Takes a note back. A shared note gets a tombstone: it disappears from everyone's index,
 * but its file stays in the ref's history.
 */
export async function runRetract(opts: {
  cwd: string;
  dataDir: string;
  id: string;
  reason?: string;
  now?: boolean;
}): Promise<RetractResult> {
  const ws = await openWorkspace(opts);
  const { store } = ws;
  let result: RetractResult;
  try {
    await indexMemory(ws.cache, store, await localMemoryHead(ws.cache));
    const { record, where } = findNote(store, opts.id);
    const found = { id: record.id, title: record.title };
    if (where === 'draft' || where === 'outbox') {
      if (where === 'draft') store.discardDraft(record.id);
      else store.dequeue([record.id]);
      return { ...found, outcome: 'discarded' };
    }
    const author = await memberId(opts.dataDir);
    if (record.author !== author) {
      throw new CrewmindError('That is a teammate’s note: only its author can retract it.');
    }
    if (store.retractedIds().has(record.id)) {
      throw new CrewmindError('That note is already retracted.');
    }
    const reason = opts.reason?.trim();
    const findings = reason ? scan(reason) : [];
    if (findings.length > 0) {
      const rules = [...new Set(findings.map((f) => f.rule))].join(', ');
      throw new CrewmindError(`The reason looks like it contains ${rules}. Leave that out.`);
    }
    const tombstone = Tombstone.safeParse({
      id: newId(),
      retracts: record.id,
      author,
      createdAt: new Date().toISOString(),
      ...(reason ? { reason } : {}),
    });
    if (!tombstone.success) throw new CrewmindError('The reason is too long.');
    store.putTombstone(tombstone.data, { pending: true });
    result = { ...found, outcome: 'retracted' };
  } finally {
    store.close();
  }
  if (opts.now) result.sync = await runSync(opts);
  return result;
}
