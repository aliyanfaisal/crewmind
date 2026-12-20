import { ContextRecord, ID_PATTERN } from '@crewmind/core';
import { describe, expect, it } from 'vitest';
import { buildCorpus } from '../../../fixtures/eval/build.js';
import { CASES, type EvalCase, RECORDS } from '../../../fixtures/eval/corpus.js';
import { meetsTargets, runEval } from '../../../fixtures/eval/metrics.js';

// The eval set is the contract for M4 ranking (PLAN §8). These tests keep the set itself honest.
describe('retrieval eval set', () => {
  const corpus = buildCorpus();
  const keys = new Set(RECORDS.map((r) => r.key));

  it('meets the size the plan asks for', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(30);
    expect(CASES.filter((c) => c.expect.length === 0).length).toBeGreaterThanOrEqual(8);
  });

  it('has unique record keys, case ids and ULIDs', () => {
    expect(keys.size).toBe(RECORDS.length);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    const ids = corpus.records.map((r) => r.record.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(ID_PATTERN);
  });

  it('builds records the real schema accepts', () => {
    for (const { record } of corpus.records) {
      expect(() => ContextRecord.parse(record), record.id).not.toThrow();
    }
  });

  it('only refers to notes that exist', () => {
    for (const r of RECORDS) if (r.supersedes) expect(keys.has(r.supersedes), r.key).toBe(true);
    for (const c of CASES) {
      for (const k of [...c.expect, ...(c.forbid ?? []), ...(c.mergedIntoHead ?? [])]) {
        expect(keys.has(k), `${c.id} -> ${k}`).toBe(true);
      }
    }
  });

  it('never expects a note that must not come back', () => {
    const hidden = new Set<string>(RECORDS.filter((r) => r.retracted).map((r) => r.key));
    for (const r of RECORDS) if (r.supersedes) hidden.add(r.supersedes);
    for (const c of CASES) {
      for (const k of c.expect) expect(hidden.has(k), `${c.id} expects hidden ${k}`).toBe(false);
    }
  });

  it('covers superseded and retracted notes as traps', () => {
    const forbidden = new Set(CASES.flatMap((c) => c.forbid ?? []));
    for (const r of RECORDS) {
      if (r.retracted) expect(forbidden.has(r.key), r.key).toBe(true);
    }
    const superseded = RECORDS.filter((r) => r.supersedes).map((r) => r.supersedes as string);
    for (const k of superseded) expect(forbidden.has(k), k).toBe(true);
  });

  it('keeps every note body within the record limits', () => {
    for (const { record } of corpus.records) {
      expect(record.body.length).toBeGreaterThanOrEqual(40);
      expect(record.body.length).toBeLessThanOrEqual(4000);
    }
  });
});

const BASE: EvalCase = { id: 'x', task: 'a task', expect: [], why: 'test' };

describe('eval metrics', () => {
  const perfect = (c: { expect: string[] }) => c.expect;

  it('scores a perfect retriever at 100%', async () => {
    const report = await runEval(CASES, perfect);
    expect(report.recallAt3).toBe(1);
    expect(report.correctSilence).toBe(1);
    expect(report.forbiddenReturned).toBe(0);
    expect(meetsTargets(report)).toBe(true);
  });

  it('a retriever that always stays silent has full silence but no recall', async () => {
    const report = await runEval(CASES, () => []);
    expect(report.correctSilence).toBe(1);
    expect(report.recallAt3).toBe(0);
    expect(meetsTargets(report)).toBe(false);
  });

  it('a retriever that always answers has recall but no silence', async () => {
    const everything = RECORDS.map((r) => r.key);
    const report = await runEval(CASES, () => everything);
    expect(report.correctSilence).toBe(0);
    expect(report.forbiddenReturned).toBeGreaterThan(0);
    expect(meetsTargets(report)).toBe(false);
  });

  it('only looks at the top 3 for recall', async () => {
    const c = { ...BASE, expect: ['pay-idempotency'] };
    const late = await runEval([c], () => ['a', 'b', 'c', 'pay-idempotency']);
    expect(late.recallAt3).toBe(0);
    const inTime = await runEval([c], () => ['a', 'b', 'pay-idempotency']);
    expect(inTime.recallAt3).toBe(1);
  });

  it('gives partial credit when only some expected notes are found', async () => {
    const c = { ...BASE, expect: ['pay-idempotency', 'webhook-retries'] };
    const report = await runEval([c], () => ['pay-idempotency']);
    expect(report.recallAt3).toBe(0.5);
  });

  it('fails a retriever that returns a forbidden note, even if recall is perfect', async () => {
    const report = await runEval(CASES, (c) => [...c.expect, ...(c.forbid ?? []).slice(0, 1)]);
    expect(report.recallAt3).toBe(1);
    expect(report.forbiddenReturned).toBeGreaterThan(0);
    expect(meetsTargets(report)).toBe(false);
  });
});
