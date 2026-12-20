import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDecisions, runShow } from '../src/commands/browse.js';
import { runInit } from '../src/commands/init.js';
import { runSync } from '../src/commands/sync.js';
import { clean, cleanBlock } from '../src/display.js';
import { runGit } from '../src/git/exec.js';
import { createProgram } from '../src/program.js';
import { queueNote as runNote } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crewmind browse '));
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

async function clone(name: string, remote: string) {
  const cwd = join(dir, name, 'project');
  await runGit(['clone', '-q', remote, cwd]);
  return { cwd, dataDir: join(dir, name, '.crewmind') };
}

async function cli(pc: { cwd: string; dataDir: string }, ...args: string[]) {
  let out = '';
  let err = '';
  const program = createProgram({
    out: (t) => (out += t),
    err: (t) => (err += t),
    ...pc,
  }).exitOverride();
  await program.parseAsync(['node', 'crewmind', ...args]);
  return { out, err };
}

describe('crewmind decisions', () => {
  it('PC 2 sees PC 1 decisions right after init, without a sync', async () => {
    const remote = await makeRemote();
    const pc1 = await clone('pc1', remote);
    await runInit(pc1);
    const { record } = await runNote({ ...pc1, text: WHY, type: 'decision', now: true });

    const pc2 = await clone('pc2', remote);
    expect((await runInit(pc2)).status).toBe('joined');
    const r = await runDecisions(pc2);
    expect(r.records.map((x) => x.record)).toEqual([record]);

    const { out } = await cli(pc2, 'decisions');
    expect(out).toContain(record.id);
    expect(out).toContain(record.title);
  });

  it('hides superseded decisions and other types unless --all', async () => {
    const pc1 = await clone('pc1', await makeRemote());
    await runInit(pc1);
    const old = await runNote({ ...pc1, text: WHY, type: 'decision', title: 'old' });
    const note = await runNote({ ...pc1, text: WHY, type: 'note', title: 'plain note' });
    const next = await runNote({
      ...pc1,
      text: `${WHY} Revised.`,
      type: 'decision',
      title: 'new',
      supersedes: old.record.id,
    });
    await runSync({ ...pc1, now: true });

    const active = await runDecisions(pc1);
    expect(active.records.map((x) => x.record.id)).toEqual([next.record.id]);
    expect(active.hidden).toBe(2);

    const all = await runDecisions({ ...pc1, all: true });
    expect(all.records.map((x) => [x.record.id, x.superseded])).toEqual([
      [next.record.id, false],
      [note.record.id, false],
      [old.record.id, true],
    ]);
    expect((await cli(pc1, 'decisions', '--all')).out).toContain('(superseded)');
  });

  it('points to --all when there are only other notes', async () => {
    const pc1 = await clone('pc1', await makeRemote());
    await runInit(pc1);
    await runNote({ ...pc1, text: WHY, now: true });
    expect((await cli(pc1, 'decisions')).out).toMatch(/No active decisions\. 1 other note/);
  });
});

describe('crewmind show', () => {
  it('finds a note by id prefix, with what supersedes it', async () => {
    const pc1 = await clone('pc1', await makeRemote());
    await runInit(pc1);
    const old = await runNote({ ...pc1, text: WHY, type: 'decision', files: ['src/jobs/'] });
    const next = await runNote({
      ...pc1,
      text: `${WHY} Revised.`,
      type: 'decision',
      supersedes: old.record.id,
    });
    await runSync({ ...pc1, now: true });

    const r = await runShow({ ...pc1, id: old.record.id.slice(0, 20).toLowerCase() });
    expect(r).toMatchObject({ queued: false, supersededBy: [next.record.id] });
    expect(r.record.id).toBe(old.record.id);

    const { out } = await cli(pc1, 'show', old.record.id);
    expect(out).toContain(`decision ${old.record.id}`);
    expect(out).toContain('files: src/jobs/');
    expect(out).toContain(`superseded by: ${next.record.id}`);
    expect(out).toContain(WHY);
  });

  it('shows a note still in the outbox, marked as not shared', async () => {
    const pc1 = await clone('pc1', await makeRemote());
    await runInit(pc1);
    const { record } = await runNote({ ...pc1, text: WHY });
    expect(await runShow({ ...pc1, id: record.id })).toMatchObject({ queued: true });
    expect((await cli(pc1, 'show', record.id)).out).toContain('not shared yet');
  });

  it('rejects short, unknown and ambiguous ids', async () => {
    const pc1 = await clone('pc1', await makeRemote());
    await runInit(pc1);
    const a = await runNote({ ...pc1, text: WHY });
    await runNote({ ...pc1, text: WHY });
    await expect(runShow({ ...pc1, id: 'abc' })).rejects.toThrow(/at least 4/);
    await expect(runShow({ ...pc1, id: 'ZZZZZZZZ' })).rejects.toThrow(/No note/);
    await expect(runShow({ ...pc1, id: 'a%_b' })).rejects.toThrow(/No note/);
    // Both ULIDs share their timestamp prefix.
    await expect(runShow({ ...pc1, id: a.record.id.slice(0, 6) })).rejects.toThrow(/More than one/);
  });
});

describe('display', () => {
  it('strips terminal escape sequences from untrusted text', () => {
    const evil = 'ok\u001b]0;pwned\u0007 \u001b[2Jdone‮';
    for (const ch of ['\u001b', '\u0007', '\u202e']) expect(clean(evil)).not.toContain(ch);
    expect(clean('a\nb\tc')).toBe('a b c');
    expect(cleanBlock('line1\r\nline2\u001b[31m')).toBe('line1\nline2[31m');
  });
});
