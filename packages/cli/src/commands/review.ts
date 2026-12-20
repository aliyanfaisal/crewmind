import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ContextRecord, hasReason, LIMITS, redact, SCANNER_VERSION, scan } from '@crewmind/core';
import { clean, cleanBlock } from '../display.js';
import { CrewmindError } from '../errors.js';
import { openWorkspace, workingHead } from '../workspace.js';
import { similarNotes } from './similar.js';
import { runSync, type SyncResult } from './sync.js';

export type ReviewAction = 'approve' | 'override' | 'redact' | 'edit' | 'discard' | 'skip' | 'quit';

/** How review talks to the person. Injected, so tests can answer for them. */
export interface Prompter {
  show: (text: string) => void;
  choose: (actions: readonly ReviewAction[]) => Promise<ReviewAction>;
  confirm: (message: string) => Promise<boolean>;
  /** Null when the person gave up on the edit. */
  edit: (current: {
    title: string;
    body: string;
  }) => Promise<{ title: string; body: string } | null>;
}

export interface ReviewOptions {
  cwd: string;
  dataDir: string;
  /** Absent when there is no interactive terminal. */
  prompter?: Prompter;
  /** Review only this draft. */
  id?: string;
  /** Send what gets approved right away, skipping the publish gate. */
  now?: boolean;
}

export interface ReviewResult {
  approved: string[];
  discarded: number;
  remaining: number;
  sync?: SyncResult;
}

/** Everything in a record that the person or their agent wrote. */
function textFields(r: ContextRecord): Array<[string, string]> {
  return [
    ['title', r.title],
    ['body', r.body],
    ...r.files.map((f): [string, string] => ['files', f]),
    ...r.tags.map((t): [string, string] => ['tags', t]),
  ];
}

export function findingsIn(r: ContextRecord) {
  return textFields(r).flatMap(([field, text]) =>
    scan(text).map((f) => ({ field, rule: f.rule, match: text.slice(f.start, f.end) })),
  );
}

/** Every field that would be shared, then anything the scanner flagged. */
function render(r: ContextRecord, similar: readonly ContextRecord[]): string {
  const { id, type, title, body, scanner: _, ...rest } = r;
  const details = Object.entries(rest)
    .filter(([, v]) => !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${k}: ${clean(Array.isArray(v) ? v.join(', ') : String(v))}`);
  const warnings = findingsIn(r).map(
    (f) => `⚠ ${f.rule} in ${f.field}: ${clean(f.match).slice(0, 80)}`,
  );
  for (const s of similar) warnings.push(`⚠ Similar to ${s.id}: ${clean(s.title)}`);
  return [`${type} ${id}`, clean(title), ...details, '', cleanBlock(body), '', ...warnings].join(
    '\n',
  );
}

/** Redacted copy. Files and tags with a match are dropped: a label isn't a valid path or tag. */
function redacted(r: ContextRecord) {
  const [title = '', body = ''] = redact([r.title, r.body]);
  return ContextRecord.safeParse({
    ...r,
    title: title.slice(0, LIMITS.titleMax),
    body,
    files: r.files.filter((f) => scan(f).length === 0),
    tags: r.tags.filter((t) => scan(t).length === 0),
  });
}

const problem = (error: { issues: Array<{ path: PropertyKey[]; message: string }> }) =>
  `⚠ Not changed: ${error.issues[0]?.path.join('.')}: ${error.issues[0]?.message}`;

/** Walks through the drafts. Nothing reaches the outbox without an answer here (PLAN §4.7). */
export async function runReview(opts: ReviewOptions): Promise<ReviewResult> {
  const ws = await openWorkspace(opts);
  const { store } = ws;
  const result: ReviewResult = { approved: [], discarded: 0, remaining: 0 };
  try {
    const all = store.drafts().map((d) => d.record);
    const drafts = opts.id ? all.filter((r) => r.id === opts.id) : all;
    const { prompter } = opts;
    if (drafts.length > 0 && !prompter) {
      throw new CrewmindError(
        'Review needs an interactive terminal. Your drafts are saved: run crewmind review.',
      );
    }

    drafting: for (let record of drafts) {
      if (!prompter) break;
      for (;;) {
        const findings = findingsIn(record);
        prompter.show(render(record, similarNotes(store, record)));
        const offered: ReviewAction[] = [
          ...(findings.length > 0 ? (['redact', 'override'] as const) : (['approve'] as const)),
          'edit',
          'discard',
          'skip',
          'quit',
        ];
        const action = await prompter.choose(offered);
        // Never trust the answer to be one that was offered.
        if (!offered.includes(action)) continue;
        if (action === 'quit') break drafting;
        if (action === 'skip') break;
        if (action === 'discard') {
          store.discardDraft(record.id);
          result.discarded++;
          break;
        }
        if (action === 'edit' || action === 'redact') {
          const change = action === 'edit' ? await prompter.edit(record) : null;
          if (action === 'edit' && !change) continue;
          const next = change
            ? ContextRecord.safeParse({ ...record, ...change })
            : redacted(record);
          if (!next.success) {
            prompter.show(problem(next.error));
            continue;
          }
          const { type, title, body } = next.data;
          if (type === 'decision' && !hasReason(`${title} ${body}`)) {
            prompter.show('⚠ Not changed: a decision needs its why ("because …").');
            continue;
          }
          record = next.data;
          store.updateDraft(record);
          continue;
        }
        if (action === 'override') {
          const rules = [...new Set(findings.map((f) => f.rule))];
          if (
            !(await prompter.confirm(`Share this even though it contains ${rules.join(', ')}?`))
          ) {
            continue;
          }
          await logOverride(opts.dataDir, record.id, rules);
        }
        store.updateDraft({ ...record, scanner: SCANNER_VERSION });
        const { branch, head } = await workingHead(ws.repoRoot);
        store.approveDraft(record.id, { branch, head });
        result.approved.push(record.id);
        break;
      }
    }
    result.remaining = store.drafts().length;
  } finally {
    store.close();
  }
  if (opts.now && result.approved.length > 0) {
    result.sync = await runSync({ ...opts, sendIds: result.approved });
  }
  return result;
}

/** Rule names and the record id only: the log never holds the secret. */
async function logOverride(dataDir: string, record: string, rules: string[]): Promise<void> {
  const dir = join(dataDir, 'logs');
  await mkdir(dir, { recursive: true });
  const entry = JSON.stringify({ at: new Date().toISOString(), record, rules });
  await appendFile(join(dir, 'overrides.log'), `${entry}\n`, { mode: 0o600 });
}
