import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInit } from '../src/commands/init.js';
import { runReindex } from '../src/commands/reindex.js';
import { runGit } from '../src/git/exec.js';
import { createProgram } from '../src/program.js';
import { dbPath, Store } from '../src/store/db.js';
import { queueNote as runNote } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crewmind reindex '));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const WHY =
  'Use advisory locks for the job queue because the table is tiny and SKIP LOCKED adds noise.';

async function makeRemote() {
  const remote = join(dir, 'remote.git');
  const seed = join(dir, 'seed');
  await runGit(['init', '-q', '--bare', '-b', 'main', remote]);
  await runGit(['init', '-q', '-b', 'main', seed]);
  await writeFile(join(seed, 'README.md'), 'hi\n');
  await runGit(['add', '.'], { cwd: seed });
  await runGit(['-c', 'user.name=d', '-c', 'user.email=d@invalid', 'commit', '-qm', 'init'], {
    cwd: seed,
  });
  await runGit(['push', '-q', remote, 'main'], { cwd: seed });
  return remote;
}

async function machine(name: string, remote: string) {
  const cwd = join(dir, name, 'project');
  await runGit(['clone', '-q', remote, cwd]);
  const pc = { cwd, dataDir: join(dir, name, '.crewmind') };
  const { projectId } = await runInit(pc);
  return { ...pc, projectId };
}

function withStore<T>(pc: { dataDir: string; projectId: string }, fn: (s: Store) => T): T {
  const store = Store.open(dbPath(pc.dataDir, pc.projectId));
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

describe('crewmind reindex', () => {
  it('rebuilds a damaged index and keeps unsent notes', async () => {
    const pc1 = await machine('pc1', await makeRemote());
    const sent = await runNote({ ...pc1, text: WHY, type: 'decision', now: true });
    const queued = await runNote({ ...pc1, text: `${WHY} (queued)` });
    withStore(pc1, (s) => s.deleteRecord(sent.record.id));

    expect(await runReindex(pc1)).toEqual({ records: 1, dropped: [], offline: false });
    withStore(pc1, (s) => {
      expect(s.getRecord(sent.record.id)).toEqual(sent.record);
      expect(s.outbox().map((e) => e.record.id)).toEqual([queued.record.id]);
    });
  });

  it('rebuilds from scratch after the index file is deleted', async () => {
    const remote = await makeRemote();
    const pc1 = await machine('pc1', remote);
    const { record } = await runNote({ ...pc1, text: WHY, type: 'decision', now: true });
    const pc2 = await machine('pc2', remote);
    await runReindex(pc2);
    const db = dbPath(pc2.dataDir, pc2.projectId);
    for (const f of [db, `${db}-wal`, `${db}-shm`]) await rm(f, { force: true });

    expect(await runReindex(pc2)).toMatchObject({ records: 1 });
    withStore(pc2, (s) => expect(s.listRecords()).toEqual([record]));
  });

  it('falls back to the local copy when offline', async () => {
    const remote = await makeRemote();
    const pc1 = await machine('pc1', remote);
    await runNote({ ...pc1, text: WHY, now: true });
    await rename(remote, `${remote}.offline`);

    expect(await runReindex(pc1)).toMatchObject({ records: 1, offline: true });
    let err = '';
    let out = '';
    await createProgram({ out: (t) => (out += t), err: (t) => (err += t), ...pc1 })
      .exitOverride()
      .parseAsync(['node', 'crewmind', 'reindex']);
    expect(err).toMatch(/Couldn't reach/);
    expect(out).toBe('✓ Reindexed 1 note.\n');
  });

  it('clears stale records when the team memory has none', async () => {
    const pc1 = await machine('pc1', await makeRemote());
    const { record } = await runNote({ ...pc1, text: WHY });
    // A record in the index that the remote doesn't have.
    withStore(pc1, (s) => s.putRecord(record));

    expect(await runReindex(pc1)).toMatchObject({ records: 0 });
    withStore(pc1, (s) => expect(s.outbox()).toHaveLength(1));
  });
});
