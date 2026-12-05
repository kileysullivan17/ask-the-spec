// Decides pass or fail for a promptfoo run against thresholds.json.
//   node eval/promptfoo/gate.mjs <canaries.json> <main.json>
// Prints a per-metric table (also to the GitHub job summary when run in
// Actions), lists every miss with the question and the answer, and exits 1 if
// any metric is below its minimum or any question errored.
//
// One rerun rule (score.mjs): when faithfulness is exactly one short and every
// other metric passes, the failing questions are asked twice more. A question
// counts as faithful if at least 2 of its 3 attempts pass. Refusals and
// canaries never get a rerun, the rerun happens once, and the summary shows
// every attempt. Set GATE_NO_RERUN=1 to turn it off.

import { readFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { score, verdicts, rerunCandidates, rescue } from "./score.mjs";

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Usage: node eval/promptfoo/gate.mjs <promptfoo-output.json> [more.json]");
  process.exit(2);
}
const thresholds = JSON.parse(readFileSync(new URL("./thresholds.json", import.meta.url)));
const rows = files.flatMap((f) => JSON.parse(readFileSync(f)).results.results);
const first = score(rows);

// The rerun: only the failing faithfulness questions, twice each.
let rescues = [];
const candidates = process.env.GATE_NO_RERUN === "1" ? [] : rerunCandidates(first, thresholds);
if (candidates.length) {
  console.log(`Faithfulness is one short. Rerunning ${candidates.join(", ")} twice each.`);
  const out = "eval/results/promptfoo-rerun.json";
  const run = spawnSync(
    "eval/promptfoo/node_modules/.bin/promptfoo",
    ["eval", "--no-cache", "--no-progress-bar", "--repeat", "2", "-c", "eval/promptfoo/promptfooconfig.yaml", "-o", out],
    {
      stdio: "inherit",
      env: { ...process.env, RERUN_IDS: candidates.join(","), PROMPTFOO_DISABLE_TELEMETRY: "1", PROMPTFOO_PASS_RATE_THRESHOLD: "0" },
    }
  );
  let rerunRows = [];
  try {
    rerunRows = JSON.parse(readFileSync(out)).results.results;
  } catch {
    console.log(`The rerun produced no results (exit ${run.status}); nothing is rescued.`);
  }
  rescues = rescue(candidates, rerunRows);
}

// Faithfulness after the rerun: each rescued question counts as a pass.
const tally = structuredClone(first.tally);
const rescuedIds = new Set(rescues.filter((x) => x.rescued).map((x) => x.id));
if (tally.faithfulness) tally.faithfulness.pass += rescuedIds.size;

const v = verdicts(tally, thresholds);
let failed = v.some((x) => !x.ok) || first.errors.length > (thresholds.maxErrors ?? 0);

function describe(x) {
  let answer = "";
  let diag = "";
  try {
    const out = JSON.parse(x.row.response?.output || x.row.vars?.canned || "{}");
    answer = out.answer || "";
    // Retrieval diagnostics, so a miss can be traced without the artifact.
    if (out.retrieved) {
      diag = `refused because: ${out.refusedBecause || "not refused"}; best dense ${out.bestDense}; retrieved ${out.retrieved.join(", ")}${out.reply ? `; reply began: ${JSON.stringify(out.rawStart ?? "")}, ended: ${JSON.stringify(out.reply)}` : ""}`;
    }
  } catch {}
  const q = x.row.vars?.question ?? x.row.testCase?.description;
  const note = rescuedIds.has(x.id) && x.metric === "faithfulness" ? " (rescued by rerun)" : "";
  return `- ${x.id} (${x.metric})${note}: ${q}\n  - Answer: ${answer || "(none)"}\n  - Why: ${(x.reason || "").split("\n")[0]}${diag ? `\n  - Retrieval: ${diag}` : ""}`;
}

const mark = (ok) => (ok ? "pass" : "fail");
const report = [
  `## Eval gate: ${failed ? "FAILED" : "passed"}`,
  "",
  "| Metric | Passed | Minimum | Result |",
  "| --- | --- | --- | --- |",
  ...v.map((x) => `| ${x.metric} | ${x.got} of ${x.of} | ${x.min} | ${x.ok ? "pass" : "FAIL"} |`),
  "",
  rescues.length
    ? `**Rerun:** faithfulness was ${first.tally.faithfulness?.pass ?? 0} of ${thresholds.faithfulness.of}, one short, so the failing question(s) were asked twice more. A question counts if 2 of its 3 attempts pass.`
    : "",
  rescues.length ? "\n| Question | Attempt 1 | Attempt 2 | Attempt 3 | Counted |\n| --- | --- | --- | --- | --- |" : "",
  ...rescues.map(
    (x) => `| ${x.id} | ${mark(x.attempts[0])} | ${x.attempts[1] === undefined ? "missing" : mark(x.attempts[1])} | ${x.attempts[2] === undefined ? "missing" : mark(x.attempts[2])} | ${x.rescued ? "yes" : "no"} |`
  ),
  "",
  first.errors.length ? `**${first.errors.length} question(s) errored and were not scored:**` : "",
  ...first.errors.map((e) => `- ${e.id}: ${e.error}`),
  first.misses.length ? "**Misses in the first run:**" : "",
  ...first.misses.map(describe),
]
  .filter((l) => l !== "")
  .join("\n");

console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
process.exit(failed ? 1 : 0);
