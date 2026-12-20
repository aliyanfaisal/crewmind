import { SCANNER_VERSION } from '@crewmind/core';
import { type NoteOptions, runNote } from '../src/commands/note.js';
import { type Prompter, runReview } from '../src/commands/review.js';

/** A reviewer that plays back the given answers and records what it was shown. */
export function scripted(
  answers: Array<string | boolean | { title: string; body: string } | null>,
) {
  const shown: string[] = [];
  const offered: string[][] = [];
  const next = () => {
    if (answers.length === 0) throw new Error('unexpected prompt');
    return answers.shift();
  };
  const prompter: Prompter = {
    show: (text) => shown.push(text),
    choose: async (actions) => {
      offered.push([...actions]);
      return next() as never;
    },
    confirm: async () => next() as boolean,
    edit: async () => next() as never,
  };
  return { prompter, shown, offered };
}

/** Writes a note and approves it, for tests about what happens after review. */
export async function queueNote(opts: NoteOptions & { now?: boolean }) {
  const { record, excluded } = await runNote(opts);
  const { prompter } = scripted(['approve']);
  const { sync } = await runReview({ ...opts, id: record.id, prompter });
  // Approval stamps the scanner version, so return the record as it was stored.
  return { record: { ...record, scanner: SCANNER_VERSION }, excluded, sync };
}
