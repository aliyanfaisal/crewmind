import type { ContextRecord } from '@crewmind/core';
import { CrewmindError } from '../errors.js';
import { localMemoryHead } from '../git/memory.js';
import { type DroppedFile, indexMemory } from '../store/index-memory.js';
import { openWorkspace, type Workspace } from '../workspace.js';

// Browsing never touches the network: it indexes what the cache already has (from init
// or the last sync) and reads the local index. `crewmind sync` fetches new notes.

export interface ListedRecord {
  record: ContextRecord;
  superseded: boolean;
  retracted: boolean;
}

export interface DecisionsResult {
  records: ListedRecord[];
  /** Indexed records hidden by the default view (other types, superseded). */
  hidden: number;
  dropped: DroppedFile[];
}

export async function runDecisions(opts: {
  cwd: string;
  dataDir: string;
  /** Every type, superseded ones included. */
  all?: boolean;
}): Promise<DecisionsResult> {
  return withIndex(opts, (ws, dropped) => {
    const superseded = ws.store.supersededIds();
    const retracted = ws.store.retractedIds();
    const everything = ws.store.listRecords().map((record) => ({
      record,
      superseded: superseded.has(record.id),
      retracted: retracted.has(record.id),
    }));
    const records = opts.all
      ? everything
      : everything.filter((r) => r.record.type === 'decision' && !r.superseded && !r.retracted);
    return { records, hidden: everything.length - records.length, dropped };
  });
}

export interface ShowResult {
  record: ContextRecord;
  /** Still in this machine's outbox: not shared yet. */
  queued: boolean;
  supersededBy: string[];
  retracted: boolean;
  dropped: DroppedFile[];
}

/** Finds one record by id or unique id prefix, in the index or this machine's outbox. */
export async function runShow(opts: {
  cwd: string;
  dataDir: string;
  id: string;
}): Promise<ShowResult> {
  const prefix = opts.id.trim().toUpperCase();
  if (prefix.length < 4) throw new CrewmindError('Give at least 4 characters of the note id.');
  return withIndex(opts, (ws, dropped) => {
    const queued = ws.store
      .outbox()
      .map((e) => e.record)
      .filter((r) => r.id.startsWith(prefix));
    const matches = [...ws.store.findByPrefix(prefix), ...queued];
    const record = matches[0];
    if (!record)
      throw new CrewmindError(`No note with id ${opts.id}. List them: crewmind decisions --all`);
    if (matches.length > 1) {
      throw new CrewmindError(`More than one note starts with ${opts.id}. Give more of the id.`);
    }
    return {
      record,
      queued: queued.includes(record),
      supersededBy: ws.store.supersededBy(record.id),
      retracted: ws.store.retractedIds().has(record.id),
      dropped,
    };
  });
}

async function withIndex<T>(
  opts: { cwd: string; dataDir: string },
  fn: (ws: Workspace, dropped: DroppedFile[]) => T,
): Promise<T> {
  const ws = await openWorkspace(opts);
  try {
    const { dropped } = await indexMemory(ws.cache, ws.store, await localMemoryHead(ws.cache));
    return fn(ws, dropped);
  } finally {
    ws.store.close();
  }
}
