import type { EvalCase } from './corpus.js';

/** What a retriever returns for one case: corpus keys, best first, after thresholding. */
export type Retriever = (c: EvalCase) => string[] | Promise<string[]>;

export interface EvalReport {
  /** Mean share of expected notes found in the top 3, over cases that expect something. */
  recallAt3: number;
  /** Share of "nothing is relevant" cases where nothing came back. */
  correctSilence: number;
  /** Times a forbidden note (superseded, retracted, trap) came back. Must be 0. */
  forbiddenReturned: number;
  failures: Array<{ id: string; task: string; got: string[]; problem: string }>;
  counts: { cases: number; withExpected: number; silence: number };
}

export const TARGETS = { recallAt3: 0.8, correctSilence: 0.9 } as const;

export async function runEval(cases: EvalCase[], retrieve: Retriever): Promise<EvalReport> {
  let recallSum = 0;
  let withExpected = 0;
  let silence = 0;
  let silent = 0;
  let forbiddenReturned = 0;
  const failures: EvalReport['failures'] = [];

  for (const c of cases) {
    const got = await retrieve(c);
    const top3 = got.slice(0, 3);
    for (const key of c.forbid ?? []) {
      if (got.includes(key)) {
        forbiddenReturned++;
        failures.push({ id: c.id, task: c.task, got, problem: `returned forbidden ${key}` });
      }
    }
    if (c.expect.length === 0) {
      silence++;
      if (got.length === 0) silent++;
      else failures.push({ id: c.id, task: c.task, got, problem: 'should have been silent' });
    } else {
      withExpected++;
      const found = c.expect.filter((key) => top3.includes(key)).length;
      recallSum += found / c.expect.length;
      if (found < c.expect.length) {
        const missing = c.expect.filter((key) => !top3.includes(key)).join(', ');
        failures.push({ id: c.id, task: c.task, got, problem: `missing from top 3: ${missing}` });
      }
    }
  }

  return {
    recallAt3: withExpected === 0 ? 1 : recallSum / withExpected,
    correctSilence: silence === 0 ? 1 : silent / silence,
    forbiddenReturned,
    failures,
    counts: { cases: cases.length, withExpected, silence },
  };
}

export function meetsTargets(report: EvalReport): boolean {
  return (
    report.recallAt3 >= TARGETS.recallAt3 &&
    report.correctSilence >= TARGETS.correctSilence &&
    report.forbiddenReturned === 0
  );
}
