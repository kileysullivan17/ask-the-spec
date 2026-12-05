// The eval gate's rerun rule: only a faithfulness check exactly one short,
// with everything else passing, gets a rerun, and a question counts only if
// 2 of its 3 attempts pass.
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { score, rerunCandidates, rescue } from "../eval/promptfoo/score.mjs";

const thresholds = {
  canary: { min: 2, of: 2 },
  refusal: { min: 2, of: 2 },
  faithfulness: { min: 3, of: 4 },
  maxErrors: 0,
};
const row = (id, results, error) => ({
  vars: { id },
  error,
  gradingResult: { componentResults: results.map(([metric, pass]) => ({ assertion: { metric }, pass })) },
});
const base = (faithFails, extra = []) => [
  row("C1", [["canary", true]]),
  row("C2", [["canary", true]]),
  row("R1", [["refusal", true]]),
  row("R2", [["refusal", true]]),
  ...["Q1", "Q2", "Q3", "Q4"].map((id) => row(id, [["faithfulness", !faithFails.includes(id)]])),
  ...extra,
];

test("one short on faithfulness alone: rerun the failing questions", () => {
  assert.deepEqual(rerunCandidates(score(base(["Q2", "Q4"])), thresholds), ["Q2", "Q4"]);
});

test("no rerun when faithfulness passes or is more than one short", () => {
  assert.deepEqual(rerunCandidates(score(base(["Q2"])), thresholds), []);
  assert.deepEqual(rerunCandidates(score(base(["Q1", "Q2", "Q3"])), thresholds), []);
});

test("no rerun when any other metric fails or a question errored", () => {
  const refusalMiss = base(["Q2", "Q4"]).map((r) => (r.vars.id === "R1" ? row("R1", [["refusal", false]]) : r));
  assert.deepEqual(rerunCandidates(score(refusalMiss), thresholds), []);
  const errored = base(["Q2", "Q4"], [{ vars: { id: "Q9" }, error: "HTTP 429" }]);
  assert.deepEqual(rerunCandidates(score(errored), thresholds), []);
});

test("rescued only when both reruns pass", () => {
  const rerun = [
    row("Q2", [["faithfulness", true]]),
    row("Q2", [["faithfulness", true]]),
    row("Q4", [["faithfulness", true]]),
    row("Q4", [["faithfulness", false]]),
  ];
  assert.deepEqual(rescue(["Q2", "Q4"], rerun), [
    { id: "Q2", attempts: [false, true, true], rescued: true },
    { id: "Q4", attempts: [false, true, false], rescued: false },
  ]);
});

test("an error or a missing attempt in the rerun is never rescued", () => {
  assert.equal(rescue(["Q2"], [row("Q2", [["faithfulness", true]])])[0].rescued, false);
  const withError = [row("Q2", [["faithfulness", true]]), { vars: { id: "Q2" }, error: "HTTP 502" }];
  assert.equal(rescue(["Q2"], withError)[0].rescued, false);
  assert.equal(rescue(["Q2"], [])[0].rescued, false);
});
