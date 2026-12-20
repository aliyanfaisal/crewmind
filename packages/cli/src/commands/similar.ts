import { type ContextRecord, findSimilar } from '@crewmind/core';
import type { Store } from '../store/db.js';

/** Active or waiting notes that say nearly the same as `record`: candidates to supersede. */
export function similarNotes(store: Store, record: ContextRecord): ContextRecord[] {
  const gone = new Set([...store.supersededIds(), ...store.retractedIds()]);
  const others = [
    ...store.listRecords(),
    ...store.outbox().map((e) => e.record),
    ...store.drafts().map((d) => d.record),
  ].filter((r) => r.id !== record.id && r.id !== record.supersedes && !gone.has(r.id));
  return findSimilar(record, others);
}
