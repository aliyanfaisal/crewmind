import type { ContextRecord } from '@crewmind/core';
import { CrewmindError } from '../errors.js';
import type { Store } from '../store/db.js';

export interface FoundNote {
  record: ContextRecord;
  /** `draft` and `outbox` notes have not left this machine. */
  where: 'draft' | 'outbox' | 'shared';
}

/** Finds one note by id or unique id prefix, wherever it is on this machine. */
export function findNote(store: Store, id: string): FoundNote {
  const prefix = id.trim().toUpperCase();
  if (prefix.length < 4) throw new CrewmindError('Give at least 4 characters of the note id.');
  const local = (records: ContextRecord[], where: FoundNote['where']) =>
    records.filter((r) => r.id.startsWith(prefix)).map((record) => ({ record, where }));
  const matches: FoundNote[] = [
    ...store.findByPrefix(prefix).map((record) => ({ record, where: 'shared' as const })),
    ...local(
      store.outbox().map((e) => e.record),
      'outbox',
    ),
    ...local(
      store.drafts().map((d) => d.record),
      'draft',
    ),
  ];
  const [first] = matches;
  if (!first) throw new CrewmindError(`No note with id ${id}. List them: crewmind decisions --all`);
  if (matches.length > 1) {
    throw new CrewmindError(`More than one note starts with ${id}. Give more of the id.`);
  }
  return first;
}
