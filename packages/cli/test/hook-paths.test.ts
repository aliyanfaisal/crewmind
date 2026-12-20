import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInit } from '../src/commands/init.js';
import { runSync } from '../src/commands/sync.js';
import { runGit } from '../src/git/exec.js';
import { dbPath, Store } from '../src/store/db.js';
import { queueNote as runNote } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

// Hooks run with GIT_DIR, GIT_INDEX_FILE etc. pointing at the developer's repo, and on
// Windows paths carry spaces, non-ASCII names and drive letters. Crewmind must still work
// only in its own cache and leave the working repo alone.

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crewmind hooks é 名 '));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const WHY = 'Keep webhook retries idempotent because the provider redelivers on any timeout.';

async function makeRemote() {
  const remote = join(dir, 'remote ü.git');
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
  const cwd = join(dir, name, 'My Project');
  await runGit(['clone', '-q', remote, cwd]);
  const pc = { cwd, dataDir: join(dir, name, 'App Data', '.crewmind') };
  const { projectId } = await runInit(pc);
  return { ...pc, projectId };
}

function recordIds(pc: { dataDir: string; projectId: string }) {
  const store = Store.open(dbPath(pc.dataDir, pc.projectId));
  try {
    return store.listRecords().map((r) => r.id);
  } finally {
    store.close();
  }
}

async function snapshot(cwd: string) {
  return {
    refs: await runGit(['for-each-ref'], { cwd }),
    status: await runGit(['status', '--porcelain', '--ignored'], { cwd }),
  };
}

describe('hook context', () => {
  it('ignores GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE inherited from a hook', async () => {
    const remote = await makeRemote();
    const pc1 = await machine('pc1', remote);
    const pc2 = await machine('pc2', remote);
    const before = await snapshot(pc1.cwd);

    // What git exports to a post-commit hook in pc1's repo.
    vi.stubEnv('GIT_DIR', join(pc1.cwd, '.git'));
    vi.stubEnv('GIT_WORK_TREE', pc1.cwd);
    vi.stubEnv('GIT_INDEX_FILE', join(pc1.cwd, '.git', 'index'));
    vi.stubEnv('GIT_PREFIX', '');
    const { record } = await runNote({ ...pc1, text: WHY });
    expect(await runSync({ ...pc1, now: true })).toMatchObject({ sent: 1 });
    vi.unstubAllEnvs();

    expect(await snapshot(pc1.cwd)).toEqual(before);
    await runSync(pc2);
    expect(recordIds(pc2)).toEqual([record.id]);
  });

  it('never waits for a credential prompt', async () => {
    const pc1 = await machine('pc1', await makeRemote());
    // An askpass that would hang forever if git ever asked it anything.
    vi.stubEnv('GIT_ASKPASS', 'false');
    vi.stubEnv('SSH_ASKPASS', 'false');
    await runGit(['remote', 'set-url', 'origin', 'https://127.0.0.1:9/none.git'], {
      cwd: pc1.cwd,
    });
    await runNote({ ...pc1, text: WHY });
    const started = Date.now();
    await expect(runSync({ ...pc1, now: true })).rejects.toThrow(/queued/);
    expect(Date.now() - started).toBeLessThan(30_000);
  });
});

describe('paths', () => {
  it('works from a subdirectory of the repo', async () => {
    const remote = await makeRemote();
    const pc1 = await machine('pc1', remote);
    const sub = join(pc1.cwd, 'src', 'deep dir');
    await mkdir(sub, { recursive: true });
    const { record } = await runNote({ ...pc1, cwd: sub, text: WHY });
    expect(await runSync({ ...pc1, cwd: sub, now: true })).toMatchObject({ sent: 1 });
    expect(recordIds(pc1)).toEqual([record.id]);
  });

  it('works from a linked worktree and shares the project with the main checkout', async () => {
    const remote = await makeRemote();
    const pc1 = await machine('pc1', remote);
    const wt = join(dir, 'pc1', 'wt ñ');
    await runGit(['worktree', 'add', '-q', '-b', 'feat/x', wt], { cwd: pc1.cwd });
    const before = await snapshot(pc1.cwd);

    expect(await runInit({ ...pc1, cwd: wt })).toMatchObject({
      status: 'already',
      projectId: pc1.projectId,
    });
    expect(existsSync(join(wt, '.crewmind'))).toBe(false);
    const { record } = await runNote({ ...pc1, cwd: wt, text: WHY });
    const store = Store.open(dbPath(pc1.dataDir, pc1.projectId));
    expect(store.outbox().map((e) => e.branch)).toEqual(['feat/x']);
    store.close();
    expect(await runSync({ ...pc1, cwd: wt, now: true })).toMatchObject({ sent: 1 });
    expect(recordIds(pc1)).toEqual([record.id]);
    expect(await snapshot(pc1.cwd)).toEqual(before);
  });
});
