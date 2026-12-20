import { ContextRecord, excludePaths, LIMITS, newId, type RecordType } from '@crewmind/core';
import { CrewmindError } from '../errors.js';
import { memberId, openWorkspace, workingHead } from '../workspace.js';
import { findingsIn } from './review.js';

export interface NoteOptions {
  cwd: string;
  dataDir: string;
  text: string;
  type?: RecordType;
  title?: string;
  files?: string[];
  tags?: string[];
  supersedes?: string;
}

const TITLE_DEFAULT_MAX = 80;

/** Creates a draft. It stays on this machine until `crewmind review` approves it. */
export async function runNote(
  opts: NoteOptions,
): Promise<{ record: ContextRecord; excluded: string[]; findings: string[] }> {
  const body = opts.text.trim();
  if (body.length < LIMITS.bodyMin) {
    throw new CrewmindError(
      `Notes need at least ${LIMITS.bodyMin} characters, so teammates get the "why", not just the "what".`,
    );
  }
  const ws = await openWorkspace(opts);
  let record: ContextRecord;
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
    ws.store.addDraft(parsed.data);
    record = parsed.data;
  } finally {
    ws.store.close();
  }
  const findings = [...new Set(findingsIn(record).map((f) => f.rule))];
  return { record, excluded, findings };
}

/** First line, cut at a word boundary. */
function defaultTitle(body: string): string {
  const line = (body.split('\n')[0] ?? body).trim();
  if (line.length <= TITLE_DEFAULT_MAX) return line;
  const cut = line.slice(0, TITLE_DEFAULT_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
