// Capture guardrails (PLAN §4.6). Deterministic and local: they keep memory useful, they
// are not a security boundary, so records from teammates are never rejected by them.

/** Drafts one agent session may create. */
export const MAX_DRAFTS_PER_SESSION = 5;

// English only. It errs towards accepting: a missed "why" is cheaper than a blocked note.
const REASON =
  /\b(because|since|due to|so that|so\b(?= \w+)|in order to|to (?:avoid|keep|prevent|allow|stop)|otherwise|why|reason:|rationale)/i;

/** Whether a decision says why it was made. */
export function hasReason(text: string): boolean {
  return REASON.test(text);
}

/** Share of words two notes have in common (Jaccard) from which they count as duplicates. */
const SIMILAR = 0.6;
/** Below this many distinct words, overlap says nothing. */
const MIN_WORDS = 4;

interface Text {
  title: string;
  body: string;
}

function words({ title, body }: Text): Set<string> {
  // Words of one or two letters are mostly grammar.
  return new Set(`${title} ${body}`.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu));
}

/** Notes that say nearly the same thing as `note`, closest first. */
export function findSimilar<T extends Text>(note: Text, others: readonly T[]): T[] {
  const mine = words(note);
  if (mine.size < MIN_WORDS) return [];
  return others
    .map((other) => {
      const theirs = words(other);
      const shared = [...mine].filter((w) => theirs.has(w)).length;
      return { other, score: shared / (mine.size + theirs.size - shared) };
    })
    .filter((m) => m.score >= SIMILAR)
    .sort((a, b) => b.score - a.score)
    .map((m) => m.other);
}
