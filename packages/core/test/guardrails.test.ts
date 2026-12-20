import { describe, expect, it } from 'vitest';
import { findSimilar, hasReason } from '../src/index.js';

describe('hasReason', () => {
  it.each([
    'Use advisory locks because the table is tiny.',
    'Keep payments synchronous, since the provider rejects parallel calls.',
    'Offset pagination, so that page numbers stay linkable.',
    'No Node 24 yet due to the CI images.',
    'Pin React to 18 to avoid the plugin crash.',
    'Bearer tokens only. Reason: the mobile app has no cookie jar.',
    'The table never passes 500 rows, so offset pagination is enough.',
    'Vendored the parser; otherwise the build needs network access.',
  ])('accepts %s', (text) => {
    expect(hasReason(text)).toBe(true);
  });

  it.each([
    'Use advisory locks for the job queue from now on.',
    'All new endpoints use cursor pagination in this service.',
    'Also move the sonic reasonably sized module into core.',
  ])('rejects %s', (text) => {
    expect(hasReason(text)).toBe(false);
  });
});

describe('findSimilar', () => {
  const note = (title: string, body = title) => ({ title, body });
  const locks = note('Use advisory locks for the job queue because the table is tiny.');
  const others = [
    note('Payments stay synchronous since the provider rejects parallel calls.'),
    note('use advisory locks for the job queue, because the jobs table is tiny'),
    note('Use bearer tokens for the job API because mobile has no cookie jar.'),
  ];

  it('returns only near-duplicates, closest first', () => {
    expect(findSimilar(locks, [...others, locks])).toEqual([locks, others[1]]);
  });

  it('returns nothing for unrelated or empty text', () => {
    expect(findSimilar(note('Deploys happen on Fridays now.'), others)).toEqual([]);
    expect(findSimilar(note('a'), [note('a')])).toEqual([]);
  });
});
