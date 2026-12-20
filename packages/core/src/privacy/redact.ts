import { scan } from './scanner.js';

// Redaction (PLAN §4.7). Takes a record's text fields together, because a secret found in
// one (the body) may be repeated, or cut short, in another (the title).

/** Removing one match can expose another that overlapped it, so scan again, a few times. */
const MAX_PASSES = 5;
/** Shorter leftovers of a cut-off secret are too likely to be ordinary words. */
const MIN_CUT = 4;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function replaceCutOff(text: string, labels: ReadonlyMap<string, string>): string {
  if (!text.endsWith('…')) return text;
  const stem = text.slice(0, -1);
  for (const [value, label] of labels) {
    for (let n = Math.min(value.length, stem.length); n >= MIN_CUT; n--) {
      if (stem.endsWith(value.slice(0, n))) return `${stem.slice(0, -n)}${label}…`;
    }
  }
  return text;
}

export function redact(texts: readonly string[]): string[] {
  let result = [...texts];
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const labels = new Map<string, string>();
    for (const text of result) {
      for (const f of scan(text)) labels.set(text.slice(f.start, f.end), `[redacted:${f.rule}]`);
    }
    if (labels.size === 0) break;
    // Longest first, in one go, so a short match never splits a longer one or a label.
    const values = [...labels.keys()].sort((a, b) => b.length - a.length);
    const any = new RegExp(values.map(escapeRegExp).join('|'), 'g');
    result = result.map((t) =>
      replaceCutOff(
        t.replace(any, (value) => labels.get(value) as string),
        labels,
      ),
    );
  }
  return result;
}
