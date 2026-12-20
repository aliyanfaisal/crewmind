import {
  ContextRecord,
  excludePaths,
  hasReason,
  LIMITS,
  MAX_DRAFTS_PER_SESSION,
  newId,
  type RecordType,
} from '@crewmind/core';
import { CrewmindError } from '../errors.js';
import { localMemoryHead } from '../git/memory.js';
import { indexMemory } from '../store/index-memory.js';
import { memberId, openWorkspace, workingHead } from '../workspace.js';
import { findNote } from './find.js';
import { findingsIn } from './review.js';
import { similarNotes } from './similar.js';

export interface NoteOptions {
  cwd: string;
  dataDir: string;
  text: string;
  type?: RecordType;
  title?: string;
  files?: string[];
  tags?: string[];
  supersedes?: string;
  /** Agent session drafting this note. Manual notes have none, and no limit. */
  session?: string;
}

const TITLE_DEFAULT_MAX = 80;

/** Creates a draft. It stays on this machine until `crewmind review` approves it. */
export async function runNote(opts: NoteOptions): Promise<{
  record: ContextRecord;
  excluded: string[];
  findings: string[];
  similar: ContextRecord[];
}> {
  const body = opts.text.trim();
  if (body.length < LIMITS.bodyMin) {
    throw new CrewmindError(
      `Notes need at least ${LIMITS.bodyMin} characters, so teammates get the "why", not just the "what".`,
    );
  }
  if (opts.type === 'decision' && !hasReason(`${opts.title ?? ''} ${body}`)) {
    throw new CrewmindError('A decision needs its why: add "because …" or "so that …".');
  }
  const ws = await openWorkspace(opts);
  let record: ContextRecord;
  let similar: ContextRecord[];
  let excluded: string[];
  try {
    const { head } = await workingHead(ws.repoRoot);
    // Accept Windows-style input; records always store POSIX paths.
    const paths = excludePaths(
      (opts.files ?? []).map((f) => f.replaceAll('\\', '/')),
      ws.config.exclude,
    );
    excluded = paths.excluded;
    const parsed = ContextRecord.safeParse({
      id: newId(),
      type: opts.type ?? 'note',
      title: opts.title?.trim() || defaultTitle(body),
      body,
      tags: opts.tags ?? [],
      files: paths.kept,
      scope: 'project',
      ...(head ? { commit: head } : {}),
      ...(opts.supersedes ? { supersedes: opts.supersedes } : {}),
      source: 'cli',
      author: await memberId(opts.dataDir),
      createdAt: new Date().toISOString(),
      // Set to the scanner's version when the draft is approved.
      scanner: 'none',
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new CrewmindError(
        `Invalid note: ${issue?.path.join('.') || 'note'}: ${issue?.message ?? 'invalid'}`,
      );
    }
    const { session } = opts;
    record = parsed.data;
    ws.store.transaction(() => {
      if (session !== undefined && ws.store.countSessionDrafts(session) >= MAX_DRAFTS_PER_SESSION) {
        throw new CrewmindError(
          `This session already made ${MAX_DRAFTS_PER_SESSION} drafts. Keep only what matters.`,
        );
      }
      ws.store.addDraft(record, { session });
    });
    await indexMemory(ws.cache, ws.store, await localMemoryHead(ws.cache));
    similar = similarNotes(ws.store, record);
  } finally {
    ws.store.close();
  }
  const findings = [...new Set(findingsIn(record).map((f) => f.rule))];
  return { record, excluded, findings, similar };
}

/** Drafts a replacement for a note, keeping its type, files and tags unless told otherwise. */
export async function runSupersede(opts: NoteOptions & { id: string }) {
  const { id, ...note } = opts;
  const ws = await openWorkspace(opts);
  let target: ContextRecord;
  try {
    await indexMemory(ws.cache, ws.store, await localMemoryHead(ws.cache));
    const found = findNote(ws.store, id);
    if (found.where === 'draft') {
      throw new CrewmindError('That note is still a draft. Edit it in: crewmind review');
    }
    if (ws.store.retractedIds().has(found.record.id)) {
      throw new CrewmindError('That note is retracted, so there is nothing to replace.');
    }
    target = found.record;
  } finally {
    ws.store.close();
  }
  return runNote({
    ...note,
    type: note.type ?? target.type,
    files: note.files ?? target.files,
    tags: note.tags ?? target.tags,
    supersedes: target.id,
  });
}

/** First line, cut at a word boundary. */
function defaultTitle(body: string): string {
  const line = (body.split('\n')[0] ?? body).trim();
  if (line.length <= TITLE_DEFAULT_MAX) return line;
  const cut = line.slice(0, TITLE_DEFAULT_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
