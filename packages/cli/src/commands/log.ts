import type { SentEntry } from '../store/db.js';
import { openWorkspace } from '../workspace.js';

/** Everything this machine has published, oldest first (PLAN §4.7). Works offline. */
export async function runSentLog(opts: { cwd: string; dataDir: string }): Promise<SentEntry[]> {
  const ws = await openWorkspace(opts);
  try {
    return ws.store.sentLog();
  } finally {
    ws.store.close();
  }
}
