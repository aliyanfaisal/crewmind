import type { ContextRecord } from '@crewmind/core';
import { localMemoryHead } from '../git/memory.js';
import { indexMemory } from '../store/index-memory.js';
import { openWorkspace } from '../workspace.js';
import { findNote } from './find.js';

export interface HistoryEntry {
  record: ContextRecord;
  status: 'current' | 'replaced' | 'retracted' | 'draft' | 'queued';
  /** Why it was retracted, if the author said. */
  reason?: string;
}

/** A note with everything it replaced and everything that replaced it, oldest first. */
export async function runHistory(opts: {
  cwd: string;
  dataDir: string;
  id: string;
}): Promise<{ entries: HistoryEntry[] }> {
  const ws = await openWorkspace(opts);
  const { store } = ws;
  try {
    await indexMemory(ws.cache, store, await localMemoryHead(ws.cache));
    const unsent = new Map<string, HistoryEntry['status']>([
      ...store.drafts().map((d) => [d.record.id, 'draft'] as const),
      ...store.outbox().map((e) => [e.record.id, 'queued'] as const),
    ]);
    const all = new Map(
      [
        ...store.listRecords(),
        ...store.outbox().map((e) => e.record),
        ...store.drafts().map((d) => d.record),
      ].map((r) => [r.id, r]),
    );

    // Walk links in both directions. The set also stops a cycle made by hostile records.
    const chain = new Set([findNote(store, opts.id).record.id]);
    for (const id of chain) {
      const previous = all.get(id)?.supersedes;
      if (previous && all.has(previous)) chain.add(previous);
      for (const r of all.values()) if (r.supersedes === id) chain.add(r.id);
    }

    const retracted = store.retractedIds();
    const replaced = store.supersededIds();
    const entries = [...chain]
      .map((id) => all.get(id) as ContextRecord)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((record): HistoryEntry => {
        if (retracted.has(record.id)) {
          const reason = store.retractionReason(record.id);
          return { record, status: 'retracted', ...(reason ? { reason } : {}) };
        }
        const status = unsent.get(record.id) ?? (replaced.has(record.id) ? 'replaced' : 'current');
        return { record, status };
      });
    return { entries };
  } finally {
    store.close();
  }
}
