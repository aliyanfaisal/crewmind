import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { ContextRecord, type RecordType, Tombstone } from '@crewmind/core';

// Local index (PLAN §5.2). Everything here can be rebuilt from the memory ref with
// `crewmind reindex`, except the outbox, which holds records not yet pushed.

export function dbPath(dataDir: string, projectId: string): string {
  return join(dataDir, 'db', `${projectId}.sqlite`);
}

/** Each entry upgrades the schema by one version (tracked in PRAGMA user_version). */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE records (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    tags TEXT NOT NULL,
    scope TEXT NOT NULL,
    branch TEXT,
    supersedes TEXT,
    author TEXT NOT NULL,
    created_at TEXT NOT NULL,
    json TEXT NOT NULL
  ) STRICT;
  CREATE INDEX records_type ON records(type, created_at);
  CREATE INDEX records_supersedes ON records(supersedes);

  CREATE VIRTUAL TABLE records_fts USING fts5(
    title, body, tags, content='records', content_rowid='rowid'
  );
  CREATE TRIGGER records_ai AFTER INSERT ON records BEGIN
    INSERT INTO records_fts(rowid, title, body, tags) VALUES (new.rowid, new.title, new.body, new.tags);
  END;
  CREATE TRIGGER records_ad AFTER DELETE ON records BEGIN
    INSERT INTO records_fts(records_fts, rowid, title, body, tags)
      VALUES ('delete', old.rowid, old.title, old.body, old.tags);
  END;
  CREATE TRIGGER records_au AFTER UPDATE ON records BEGIN
    INSERT INTO records_fts(records_fts, rowid, title, body, tags)
      VALUES ('delete', old.rowid, old.title, old.body, old.tags);
    INSERT INTO records_fts(rowid, title, body, tags) VALUES (new.rowid, new.title, new.body, new.tags);
  END;

  CREATE TABLE outbox (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    branch TEXT,
    head TEXT,
    queued_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE sync_state (
    ref TEXT PRIMARY KEY,
    commit_sha TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;
  `,
  // v2 (M3): drafts wait here for review. They never leave this machine unapproved.
  `
  CREATE TABLE drafts (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    session TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX drafts_session ON drafts(session);
  `,
  // v3 (M3): retractions. "pending" ones were made here and are not pushed yet.
  `
  CREATE TABLE tombstones (
    id TEXT PRIMARY KEY,
    retracts TEXT NOT NULL,
    author TEXT NOT NULL,
    pending INTEGER NOT NULL,
    json TEXT NOT NULL
  ) STRICT;
  CREATE INDEX tombstones_retracts ON tombstones(retracts);
  `,
  // v4 (M3): what this machine published (`log --sent`). Not rebuildable, so never cleared.
  `
  CREATE TABLE sent (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    sent_at TEXT NOT NULL
  ) STRICT;
  `,
  // v5 (M3): drafts made per agent session, counted even after they leave the drafts table.
  `
  CREATE TABLE sessions (session TEXT PRIMARY KEY, drafts INTEGER NOT NULL) STRICT;
  INSERT INTO sessions SELECT session, COUNT(*) FROM drafts
    WHERE session IS NOT NULL GROUP BY session;
  `,
];

export interface OutboxEntry {
  record: ContextRecord;
  /** Branch and local HEAD when the record was approved: the publish-gate anchor (D29). */
  branch: string | null;
  head: string | null;
  queuedAt: string;
}

export interface SentEntry {
  id: string;
  kind: 'note' | 'retraction';
  title: string;
  /** The free text that was published: a note's body, or a retraction's reason. */
  text: string;
  sentAt: string;
}

export interface DraftEntry {
  record: ContextRecord;
  /** Agent session that drafted it, for the per-session limit (PLAN §4.6). Null for manual notes. */
  session: string | null;
  createdAt: string;
  updatedAt: string;
}

// Only the author may retract (PLAN §5.1); anyone else's tombstone is ignored. The founding
// member joins that rule with signatures in M6.
const RETRACTED = `SELECT r.id FROM records r
  JOIN tombstones t ON t.retracts = r.id AND t.author = r.author`;

export interface ListOptions {
  type?: RecordType;
  limit?: number;
}

export class Store {
  private constructor(private readonly db: DatabaseSync) {}

  /** Opens (creating if needed) the index at `path`. Use ':memory:' in tests. */
  static open(path: string): Store {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    try {
      // Hooks and the CLI may open the same file at once; wait rather than fail.
      db.exec('PRAGMA busy_timeout = 5000;');
      if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
      const store = new Store(db);
      store.migrate();
      return store;
    } catch (e) {
      // Don't leave the file open (and locked, on Windows) when we refuse it.
      db.close();
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }

  get schemaVersion(): number {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    return row.user_version;
  }

  private migrate(): void {
    const from = this.schemaVersion;
    if (from > MIGRATIONS.length) {
      throw new Error(`index schema v${from} is newer than this crewmind; please upgrade`);
    }
    for (let v = from; v < MIGRATIONS.length; v++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[v] as string);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  }

  private txDepth = 0;

  /** Runs `fn` atomically. Nested calls join the outer transaction. `fn` must be synchronous. */
  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      this.txDepth++;
      try {
        return fn();
      } finally {
        this.txDepth--;
      }
    }
    this.txDepth = 1;
    try {
      return this.runTransaction(fn);
    } finally {
      this.txDepth = 0;
    }
  }

  private runTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // --- records -------------------------------------------------------------------------

  /** Inserts or replaces a record. Input is re-validated: the index must only hold valid data. */
  putRecord(input: ContextRecord): void {
    const r = ContextRecord.parse(input);
    this.db
      .prepare(
        `INSERT INTO records (id, type, title, body, tags, scope, branch, supersedes, author, created_at, json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           type = excluded.type, title = excluded.title, body = excluded.body,
           tags = excluded.tags, scope = excluded.scope, branch = excluded.branch,
           supersedes = excluded.supersedes, author = excluded.author,
           created_at = excluded.created_at, json = excluded.json`,
      )
      .run(
        r.id,
        r.type,
        r.title,
        r.body,
        r.tags.join(' '),
        r.scope,
        r.branch ?? null,
        r.supersedes ?? null,
        r.author,
        r.createdAt,
        JSON.stringify(r),
      );
  }

  getRecord(id: string): ContextRecord | null {
    const row = this.db.prepare('SELECT json FROM records WHERE id = ?').get(id);
    return row ? parseRow(row) : null;
  }

  /** Newest first. */
  listRecords(opts: ListOptions = {}): ContextRecord[] {
    const where = opts.type ? 'WHERE type = ?' : '';
    const params: SQLInputValue[] = opts.type ? [opts.type] : [];
    params.push(opts.limit ?? -1);
    return this.db
      .prepare(`SELECT json FROM records ${where} ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(...params)
      .map(parseRow);
  }

  /** Records whose id starts with `prefix` (case-insensitive), at most `limit`. */
  findByPrefix(prefix: string, limit = 2): ContextRecord[] {
    // ULIDs are Crockford base32, so a valid prefix has no LIKE wildcards to escape.
    if (!/^[0-9A-Za-z]+$/.test(prefix)) return [];
    return this.db
      .prepare('SELECT json FROM records WHERE id LIKE ? ORDER BY id LIMIT ?')
      .all(`${prefix.toUpperCase()}%`, limit)
      .map(parseRow);
  }

  /** Ids of indexed records that replace `id`, oldest first. */
  supersededBy(id: string): string[] {
    return (
      this.db
        // A retracted replacement replaces nothing.
        .prepare(
          `SELECT id FROM records WHERE supersedes = ? AND id NOT IN (${RETRACTED})
         ORDER BY created_at, id`,
        )
        .all(id)
        .map((row) => row.id as string)
    );
  }

  /** Ids that some indexed record supersedes. */
  supersededIds(): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT supersedes FROM records
         WHERE supersedes IS NOT NULL AND id NOT IN (${RETRACTED})`,
      )
      .all();
    return new Set(rows.map((row) => row.supersedes as string));
  }

  deleteRecord(id: string): void {
    this.db.prepare('DELETE FROM records WHERE id = ?').run(id);
  }

  /** Empties the rebuildable part of the index (records and sync state). Keeps drafts and the outbox. */
  clearIndex(): void {
    this.transaction(() => {
      this.db.exec(
        'DELETE FROM records; DELETE FROM sync_state; DELETE FROM tombstones WHERE pending = 0;',
      );
    });
  }

  // --- tombstones ----------------------------------------------------------------------

  putTombstone(input: Tombstone, opts: { pending?: boolean } = {}): void {
    const t = Tombstone.parse(input);
    this.db
      .prepare(
        `INSERT INTO tombstones (id, retracts, author, pending, json) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET retracts = excluded.retracts, author = excluded.author,
           pending = excluded.pending, json = excluded.json`,
      )
      .run(t.id, t.retracts, t.author, opts.pending ? 1 : 0, JSON.stringify(t));
  }

  /** Retractions made here that still need pushing. */
  pendingTombstones(): Tombstone[] {
    return this.db
      .prepare('SELECT json FROM tombstones WHERE pending = 1 ORDER BY id')
      .all()
      .map((row) => Tombstone.parse(JSON.parse(row.json as string)));
  }

  deleteTombstone(id: string): void {
    this.db.prepare('DELETE FROM tombstones WHERE id = ?').run(id);
  }

  markTombstonesSent(ids: readonly string[]): void {
    const mark = this.db.prepare('UPDATE tombstones SET pending = 0 WHERE id = ?');
    this.transaction(() => {
      for (const id of ids) mark.run(id);
    });
  }

  retractionReason(recordId: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT t.json FROM tombstones t JOIN records r ON r.id = t.retracts AND r.author = t.author
         WHERE r.id = ? ORDER BY t.id LIMIT 1`,
      )
      .get(recordId);
    return row ? Tombstone.parse(JSON.parse(row.json as string)).reason : undefined;
  }

  // --- sent log ------------------------------------------------------------------------

  logSent(entry: Omit<SentEntry, 'sentAt'>): void {
    this.db
      .prepare('INSERT OR IGNORE INTO sent (id, kind, title, text, sent_at) VALUES (?, ?, ?, ?, ?)')
      .run(entry.id, entry.kind, entry.title, entry.text, new Date().toISOString());
  }

  sentLog(): SentEntry[] {
    return this.db
      .prepare('SELECT id, kind, title, text, sent_at FROM sent ORDER BY sent_at, rowid')
      .all()
      .map((row) => ({
        id: row.id as string,
        kind: row.kind as SentEntry['kind'],
        title: row.title as string,
        text: row.text as string,
        sentAt: row.sent_at as string,
      }));
  }

  /** Records taken back by their author. */
  retractedIds(): Set<string> {
    return new Set(
      this.db
        .prepare(RETRACTED)
        .all()
        .map((row) => row.id as string),
    );
  }

  // --- drafts --------------------------------------------------------------------------

  addDraft(input: ContextRecord, opts: { session?: string } = {}): void {
    const r = ContextRecord.parse(input);
    const now = new Date().toISOString();
    this.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO drafts (id, json, session, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(r.id, JSON.stringify(r), opts.session ?? null, now, now);
      if (opts.session === undefined) return;
      this.db
        .prepare(
          `INSERT INTO sessions (session, drafts) VALUES (?, 1)
           ON CONFLICT(session) DO UPDATE SET drafts = drafts + 1`,
        )
        .run(opts.session);
    });
  }

  /** Oldest first, so review follows the order they were drafted. */
  drafts(): DraftEntry[] {
    return this.db
      .prepare(
        'SELECT json, session, created_at, updated_at FROM drafts ORDER BY created_at, rowid',
      )
      .all()
      .map(parseDraftRow);
  }

  getDraft(id: string): DraftEntry | null {
    const row = this.db
      .prepare('SELECT json, session, created_at, updated_at FROM drafts WHERE id = ?')
      .get(id);
    return row ? parseDraftRow(row) : null;
  }

  /** Replaces a draft's content (edit or redaction). The id picks the draft. */
  updateDraft(input: ContextRecord): void {
    const r = ContextRecord.parse(input);
    const result = this.db
      .prepare('UPDATE drafts SET json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(r), new Date().toISOString(), r.id);
    if (result.changes === 0) throw new Error(`no draft ${r.id}`);
  }

  discardDraft(id: string): void {
    this.db.prepare('DELETE FROM drafts WHERE id = ?').run(id);
  }

  countSessionDrafts(session: string): number {
    const row = this.db
      .prepare('SELECT drafts AS n FROM sessions WHERE session = ?')
      .get(session) as { n: number } | undefined;
    return row?.n ?? 0;
  }

  /**
   * Moves a draft to the outbox in one step. The anchor is the branch and HEAD at
   * approval time, which the publish gate waits on (D29).
   */
  approveDraft(id: string, anchor: { branch?: string; head?: string } = {}): ContextRecord {
    return this.transaction(() => {
      const draft = this.getDraft(id);
      if (!draft) throw new Error(`no draft ${id}`);
      this.enqueue(draft.record, anchor);
      this.discardDraft(id);
      return draft.record;
    });
  }

  // --- outbox --------------------------------------------------------------------------

  enqueue(input: ContextRecord, anchor: { branch?: string; head?: string } = {}): void {
    const r = ContextRecord.parse(input);
    this.db
      .prepare('INSERT INTO outbox (id, json, branch, head, queued_at) VALUES (?, ?, ?, ?, ?)')
      .run(
        r.id,
        JSON.stringify(r),
        anchor.branch ?? null,
        anchor.head ?? null,
        new Date().toISOString(),
      );
  }

  /** Oldest first, so records push in the order they were approved. */
  outbox(): OutboxEntry[] {
    return this.db
      .prepare('SELECT json, branch, head, queued_at FROM outbox ORDER BY queued_at, id')
      .all()
      .map((row) => ({
        record: parseRow(row),
        branch: row.branch as string | null,
        head: row.head as string | null,
        queuedAt: row.queued_at as string,
      }));
  }

  dequeue(ids: readonly string[]): void {
    const del = this.db.prepare('DELETE FROM outbox WHERE id = ?');
    this.transaction(() => {
      for (const id of ids) del.run(id);
    });
  }

  // --- sync state ----------------------------------------------------------------------

  /** Last commit of `ref` that has been indexed, or null if never. */
  getSyncState(ref: string): string | null {
    const row = this.db.prepare('SELECT commit_sha FROM sync_state WHERE ref = ?').get(ref);
    return row ? (row.commit_sha as string) : null;
  }

  setSyncState(ref: string, commit: string): void {
    this.db
      .prepare(
        `INSERT INTO sync_state (ref, commit_sha, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(ref) DO UPDATE SET commit_sha = excluded.commit_sha, updated_at = excluded.updated_at`,
      )
      .run(ref, commit, new Date().toISOString());
  }
}

function parseRow(row: Record<string, unknown>): ContextRecord {
  return ContextRecord.parse(JSON.parse(row.json as string));
}

function parseDraftRow(row: Record<string, unknown>): DraftEntry {
  return {
    record: parseRow(row),
    session: row.session as string | null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}
