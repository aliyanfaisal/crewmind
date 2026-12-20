import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId, tombstonePath } from '@crewmind/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDecisions, runShow } from '../src/commands/browse.js';
import { runInit } from '../src/commands/init.js';
import { runNote as draft } from '../src/commands/note.js';
import { runReindex } from '../src/commands/reindex.js';
import { runRetract } from '../src/commands/retract.js';
import { runStatus } from '../src/commands/status.js';
import { runSync } from '../src/commands/sync.js';
import { cacheArgs } from '../src/git/cache.js';
import { runGit } from '../src/git/exec.js';
import { publish } from '../src/git/memory.js';
import { cachePath } from '../src/project.js';
import { dbPath, Store } from '../src/store/db.js';
import { queueNote } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const WHY = 'Use advisory locks for the job queue because the table is tiny and simple.';

let dir: string;
let remote: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crewmind retract '));
  remote = join(dir, 'remote.git');
  const seed = join(dir, 'seed');
  await runGit(['init', '-q', '--bare', '-b', 'main', remote]);
  await runGit(['init', '-q', '-b', 'main', seed]);
  await writeFile(join(seed, 'a.txt'), 'hi\n');
  await runGit(['add', '.'], { cwd: seed });
  await runGit(['-c', 'user.name=d', '-c', 'user.email=d@invalid', 'commit', '-qm', 'i'], {
    cwd: seed,
  });
  await runGit(['push', '-q', remote, 'main'], { cwd: seed });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function machine(name: string) {
  const cwd = join(dir, name, 'project');
  await runGit(['clone', '-q', remote, cwd]);
  const pc = { cwd, dataDir: join(dir, name, '.crewmind') };
  const { projectId } = await runInit(pc);
  return { ...pc, projectId };
}

const decision = (pc: Awaited<ReturnType<typeof machine>>, extra = {}) =>
  queueNote({ ...pc, text: WHY, type: 'decision', now: true, ...extra });

const listed = async (pc: { cwd: string; dataDir: string }) =>
  (await runDecisions(pc)).records.map((r) => r.record.id);

describe('crewmind retract', () => {
  it('hides a shared note for the whole team, also after reindex', async () => {
    const pc1 = await machine('pc1');
    const { record } = await decision(pc1);
    const pc2 = await machine('pc2');
    await runSync(pc2);
    expect(await listed(pc2)).toEqual([record.id]);

    expect(await runRetract({ ...pc1, id: record.id.slice(0, 12) })).toMatchObject({
      outcome: 'retracted',
    });
    expect(await listed(pc1)).toEqual([]);
    expect((await runStatus(pc1)).retractions).toEqual([record.id]);

    // Retractions don't wait for a code push.
    expect(await runSync(pc1)).toMatchObject({ retracted: 1 });
    await runSync(pc2);
    expect(await listed(pc2)).toEqual([]);
    await runReindex(pc2);
    expect(await listed(pc2)).toEqual([]);
    expect((await runShow({ ...pc2, id: record.id })).retracted).toBe(true);
  });

  it('brings the older note back when its replacement is retracted', async () => {
    const pc1 = await machine('pc1');
    const old = await decision(pc1);
    const next = await decision(pc1, { supersedes: old.record.id });
    expect(await listed(pc1)).toEqual([next.record.id]);

    await runRetract({ ...pc1, id: next.record.id });
    expect(await listed(pc1)).toEqual([old.record.id]);
  });

  it("refuses a teammate's note, and ignores a tombstone forged for it", async () => {
    const pc1 = await machine('pc1');
    const { record } = await decision(pc1);
    const pc2 = await machine('pc2');
    await runSync(pc2);
    await expect(runRetract({ ...pc2, id: record.id })).rejects.toThrow(/only its author/i);

    const forged = {
      id: newId(),
      retracts: record.id,
      author: 'm_intruder',
      createdAt: new Date().toISOString(),
    };
    await publish(cachePath(pc2.dataDir, pc2.projectId), [
      { path: tombstonePath(forged.id), content: JSON.stringify({ v: 1, tombstone: forged }) },
    ]);
    await runSync(pc1);
    expect(await listed(pc1)).toEqual([record.id]);
  });

  it('takes back a draft or a queued note without ever sharing it', async () => {
    const pc1 = await machine('pc1');
    const drafted = await draft({ ...pc1, text: WHY });
    const queued = await queueNote({ ...pc1, text: `${WHY} (queued)` });
    for (const { record } of [drafted, queued]) {
      expect(await runRetract({ ...pc1, id: record.id })).toMatchObject({ outcome: 'discarded' });
    }
    expect(await runSync({ ...pc1, now: true })).toMatchObject({ sent: 0, retracted: 0 });
    const files = await runGit([
      ...cacheArgs(cachePath(pc1.dataDir, pc1.projectId)),
      'ls-tree',
      '-r',
      '--name-only',
      'refs/crewmind/memory',
    ]);
    expect(files.trim()).toBe('crewmind.json');
  });

  it('will not put a secret in the reason, and retracts only once', async () => {
    const pc1 = await machine('pc1');
    const { record } = await decision(pc1);
    const reason = `It leaked AKIA${'Q7W3E9R2T5Y8P4K6'}`;
    await expect(runRetract({ ...pc1, id: record.id, reason })).rejects.toThrow(/aws-access-key/);

    await runRetract({ ...pc1, id: record.id, reason: 'Wrong' });
    await expect(runRetract({ ...pc1, id: record.id })).rejects.toThrow(/already retracted/);
    const store = Store.open(dbPath(pc1.dataDir, pc1.projectId));
    expect(store.pendingTombstones()).toHaveLength(1);
    store.close();
  });
});
