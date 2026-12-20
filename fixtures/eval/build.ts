import { CASES, EVAL_NOW, type EvalCase, type EvalRecord, RECORDS } from './corpus.js';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A valid, deterministic ULID: the time in the first 10 characters, the index in the rest. */
function ulid(timeMs: number, index: number): string {
  let time = '';
  let t = timeMs;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let rest = '';
  let n = index + 1;
  for (let i = 0; i < 16; i++) {
    rest = CROCKFORD[n % 32] + rest;
    n = Math.floor(n / 32);
  }
  return time + rest;
}

const DAY = 24 * 60 * 60 * 1000;

/** A record as the store would hold it, plus the corpus key it came from. */
export interface BuiltRecord {
  key: string;
  retracted: boolean;
  record: {
    id: string;
    type: EvalRecord['type'];
    title: string;
    body: string;
    tags: string[];
    files: string[];
    scope: 'project' | 'branch';
    branch?: string;
    commit?: string;
    supersedes?: string;
    source: 'cli';
    author: string;
    createdAt: string;
    scanner: string;
  };
}

export interface BuiltCorpus {
  now: string;
  records: BuiltRecord[];
  cases: EvalCase[];
  idOf: (key: string) => string;
  keyOf: (id: string) => string;
}

export function buildCorpus(): BuiltCorpus {
  const now = Date.parse(EVAL_NOW);
  const ids = new Map<string, string>();
  RECORDS.forEach((r, i) => {
    ids.set(r.key, ulid(now - r.ageDays * DAY, i));
  });
  const idOf = (key: string): string => {
    const id = ids.get(key);
    if (!id) throw new Error(`unknown corpus key: ${key}`);
    return id;
  };
  const keys = new Map([...ids].map(([key, id]) => [id, key]));
  const keyOf = (id: string): string => {
    const key = keys.get(id);
    if (!key) throw new Error(`unknown record id: ${id}`);
    return key;
  };

  const records = RECORDS.map((r, i): BuiltRecord => {
    const record: BuiltRecord['record'] = {
      id: idOf(r.key),
      type: r.type,
      title: r.title,
      body: r.body,
      tags: r.tags ?? [],
      files: r.files ?? [],
      scope: r.branch ? 'branch' : 'project',
      source: 'cli',
      author: r.author ?? `m_member${(i % 3) + 1}`,
      createdAt: new Date(now - r.ageDays * DAY).toISOString(),
      scanner: '2',
    };
    if (r.branch) {
      record.branch = r.branch;
      record.commit = (i + 1).toString(16).padStart(40, 'a');
    }
    if (r.supersedes) record.supersedes = idOf(r.supersedes);
    return { key: r.key, retracted: r.retracted === true, record };
  });
  return { now: EVAL_NOW, records, cases: CASES, idOf, keyOf };
}
