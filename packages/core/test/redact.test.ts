import { describe, expect, it } from 'vitest';
import { NEGATIVES, POSITIVES } from '../../../fixtures/scanner/corpus.js';
import { redact, scan } from '../src/index.js';

const one = (text: string) => redact([text])[0];
const token = `ghp_${'aB3dE5fG7hJ9'.repeat(3)}`;

describe('redact', () => {
  it('replaces each match with a label naming the rule', () => {
    expect(one(`Use ${token}, ask jane@acme.io.`)).toBe(
      'Use [redacted:github-token], ask [redacted:email].',
    );
  });

  it('leaves clean text untouched', () => {
    expect(redact(NEGATIVES)).toEqual(NEGATIVES);
  });

  // Property: over many random mixes, no match survives and the result scans clean.
  it('never contains a match, whatever surrounds it', () => {
    let seed = 1;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const pick = <T>(list: readonly T[]) => list[random(list.length)] as T;
    const separators = [' ', '\n', ', ', '"', '=', ':', '/', '@', '', '.'];

    for (let run = 0; run < 2000; run++) {
      const parts = Array.from({ length: 1 + random(5) }, () =>
        random(3) === 0 ? pick(NEGATIVES) : pick(POSITIVES).text,
      );
      const text = parts.reduce((all, part) => all + pick(separators) + part);
      const result = one(text) as string;
      expect(scan(result), text).toEqual([]);
      for (const f of scan(text)) expect(result).not.toContain(text.slice(f.start, f.end));
    }
  });

  it('removes repeats of a match that would not be flagged on their own', () => {
    const [body] = redact(['postgres://app:s3cretPw9@db/x and the password s3cretPw9 again']);
    expect(body).not.toContain('s3cretPw9');
  });

  it('removes a match found in one field from the others, including a cut-off title', () => {
    const [title, body] = redact([
      `Deploy key is ${token.slice(0, 20)}…`,
      `Deploy key is ${token} until Friday.`,
    ]);
    expect(title).toBe('Deploy key is [redacted:github-token]…');
    expect(body).toBe('Deploy key is [redacted:github-token] until Friday.');
  });

  it('gives the same result when applied twice', () => {
    const texts = POSITIVES.map((p) => p.text);
    expect(redact(redact(texts))).toEqual(redact(texts));
  });
});
