import { describe, expect, it } from 'vitest';
import { NEGATIVES, POSITIVES } from '../../../fixtures/scanner/corpus.js';
import { SCANNER_VERSION, scan } from '../src/index.js';

const rules = (text: string) => scan(text).map((f) => f.rule);

describe('scan', () => {
  it('has a corpus of about 100 positives and 100 negatives', () => {
    expect(POSITIVES.length).toBeGreaterThanOrEqual(100);
    expect(NEGATIVES.length).toBeGreaterThanOrEqual(100);
  });

  it.each(POSITIVES)('finds $rule', ({ rule, secret, text }) => {
    const found = scan(text).map((f) => ({ rule: f.rule, match: text.slice(f.start, f.end) }));
    expect(found).toEqual([{ rule, match: secret }]);
  });

  it('keeps the false-positive rate at or below 2%', () => {
    const flagged = NEGATIVES.filter((t) => scan(t).length > 0);
    expect(flagged.length / NEGATIVES.length, flagged.join('\n')).toBeLessThanOrEqual(0.02);
  });

  it('labels personal data apart from secrets', () => {
    const found = scan('Ask jane.doe@acme.io about AKIAQ7W3E9R2T5Y8P4K6 today.');
    expect(found.map((f) => f.kind)).toEqual(['pii', 'secret']);
  });

  it('reports positions only, never the matched text', () => {
    const [finding] = scan('mail jane.doe@acme.io');
    expect(Object.keys(finding ?? {}).sort()).toEqual(['end', 'kind', 'rule', 'start']);
  });

  it('returns ordered, non-overlapping findings, preferring the specific rule', () => {
    const token = `ghp_${'aB3dE5fG7hJ9'.repeat(3)}`;
    const text = `b@acme.io then https://bot:${token}@github.com/a/b and c@acme.io`;
    expect(rules(text)).toEqual(['email', 'github-token', 'email']);
  });

  it('flags a private key that has no END line, to the end of the text', () => {
    const text = `-----BEGIN ${'PRIVATE'} KEY-----\nMIIEvQIBADANBgkqh`;
    expect(scan(text)).toEqual([
      { rule: 'private-key', kind: 'secret', start: 0, end: text.length },
    ]);
  });

  it('gives the same result when called again', () => {
    const { text } = POSITIVES[0] as (typeof POSITIVES)[number];
    expect(scan(text)).toEqual(scan(text));
  });

  it('stays fast on hostile input', () => {
    const inputs = [
      'a'.repeat(5000),
      'a.'.repeat(2500),
      '1 '.repeat(2500),
      'a@'.repeat(2500),
      '://a:'.repeat(1000),
      'eyJ.'.repeat(1200),
      '-----BEGIN '.repeat(450),
    ];
    const started = performance.now();
    for (const input of inputs) scan(input);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('has a version that fits the record field', () => {
    expect(SCANNER_VERSION).toMatch(/^.{1,40}$/);
  });
});
