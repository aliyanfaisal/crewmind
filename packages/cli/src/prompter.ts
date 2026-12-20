import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { confirm, isCancel, select } from '@clack/prompts';
import type { Prompter, ReviewAction } from './commands/review.js';
import { CrewmindError } from './errors.js';

const LABELS: Record<ReviewAction, string> = {
  approve: 'Approve',
  redact: 'Redact the flagged text',
  override: 'Approve anyway, secrets included',
  edit: 'Edit title and text',
  discard: 'Discard',
  skip: 'Skip for now',
  quit: 'Quit',
};

/** Opens $VISUAL or $EDITOR on a private temporary file, without a shell. */
async function editInEditor(current: { title: string; body: string }) {
  const fallback = process.platform === 'win32' ? 'notepad' : 'vi';
  const [command = fallback, ...args] = (process.env.VISUAL || process.env.EDITOR || fallback)
    .trim()
    .split(/\s+/);
  const dir = await mkdtemp(join(tmpdir(), 'crewmind-edit-'));
  try {
    const file = join(dir, 'note.md');
    await writeFile(file, `${current.title}\n\n${current.body}\n`, { mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      spawn(command, [...args, file], { stdio: 'inherit' })
        .on('error', () => reject(new CrewmindError(`Couldn't start the editor "${command}".`)))
        .on('exit', (code) =>
          code === 0 ? resolve() : reject(new CrewmindError('The editor exited with an error.')),
        );
    });
    const [title = '', ...body] = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n').split('\n');
    return { title: title.trim(), body: body.join('\n').trim() };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function terminalPrompter(out: (text: string) => void): Prompter {
  return {
    show: (text) => out(`\n${text}\n`),
    async choose(actions) {
      const answer = await select({
        message: 'What should happen to this note?',
        options: actions.map((value) => ({ value, label: LABELS[value] })),
      });
      return isCancel(answer) ? 'quit' : answer;
    },
    async confirm(message) {
      return (await confirm({ message, initialValue: false })) === true;
    },
    edit: editInEditor,
  };
}
