import { CrewmindError } from '../errors.js';
import { fetchMemory, localMemoryHead } from '../git/memory.js';
import { reach } from '../git/reach.js';
import { type DroppedFile, indexMemory } from '../store/index-memory.js';
import { openWorkspace } from '../workspace.js';

export interface ReindexResult {
  records: number;
  dropped: DroppedFile[];
  /** The remote couldn't be reached, so the index was rebuilt from the local cache. */
  offline: boolean;
}

/**
 * Rebuilds the local index from scratch: every record file is read and validated again.
 * The outbox (notes not yet sent) is kept. Fetches first when the remote is reachable.
 */
export async function runReindex(opts: { cwd: string; dataDir: string }): Promise<ReindexResult> {
  const ws = await openWorkspace(opts);
  try {
    let head: string | null;
    let offline = false;
    try {
      head = await reach(() => fetchMemory(ws.cache), ws.config.remote, ws.remoteUrl);
    } catch (e) {
      if (!(e instanceof CrewmindError)) throw e;
      offline = true;
      head = await localMemoryHead(ws.cache);
    }
    // With no memory to read, indexMemory returns early: clear stale records here.
    if (!head) ws.store.clearIndex();
    const { dropped } = await indexMemory(ws.cache, ws.store, head, { full: true });
    return { records: ws.store.listRecords().length, dropped, offline };
  } finally {
    ws.store.close();
  }
}
