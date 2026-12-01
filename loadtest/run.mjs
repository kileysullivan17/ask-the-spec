// Simulated load test for Ask the Spec. Sends the questions in
// loadtest/questions.json to a deployed /api/ask, one at a time and paced
// below the per-visitor limit (40 an hour), tagged ?sim=1 so their traces are
// labeled "sim" in Langfuse and never mix with real visitors.
//
// It measures operations, not correctness: response time as a visitor sees
// it, how many questions were answered or refused, and errors. Correctness is
// the eval gate's job (eval/promptfoo). Cost per question comes from the
// Langfuse traces tagged "sim".
//
//   ASK_BASE_URL=https://ask.kileysullivan.com node loadtest/run.mjs
//   Options (env): LIMIT (default all), INTERVAL_S (default 95), SEED (default 1)
// Writes loadtest/results/<timestamp>.jsonl and prints a summary (also to
// the GitHub job summary when run in Actions).

import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from "node:fs";

const BASE = (process.env.ASK_BASE_URL || "https://ask.kileysullivan.com").replace(/\/$/, "");
const INTERVAL = Number(process.env.INTERVAL_S || 95) * 1000;
const SEED = Number(process.env.SEED || 1);
const all = JSON.parse(readFileSync(new URL("./questions.json", import.meta.url)));

// Seeded shuffle, so a run's order is repeatable but categories are mixed
// the way visitors would mix them.
let s = SEED;
const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const questions = all.slice();
for (let i = questions.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [questions[i], questions[j]] = [questions[j], questions[i]];
}
const run = questions.slice(0, Number(process.env.LIMIT || questions.length));

mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outFile = new URL(`./results/${stamp}.jsonl`, import.meta.url);
writeFileSync(outFile, "");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
console.log(`Load test: ${run.length} questions to ${BASE}, one every ${INTERVAL / 1000}s`);

for (const [i, item] of run.entries()) {
  const started = Date.now();
  let http = 0, status = "error", error = "";
  try {
    const res = await fetch(`${BASE}/api/ask?sim=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: item.q }),
    });
    http = res.status;
    const body = await res.json().catch(() => ({}));
    if (res.ok) status = body.status;
    else error = body.error || `HTTP ${res.status}`;
  } catch (err) {
    error = err.message;
  }
  const row = { id: item.id, category: item.category, http, status, ms: Date.now() - started, at: new Date(started).toISOString(), error: error || undefined };
  results.push(row);
  appendFileSync(outFile, JSON.stringify(row) + "\n");
  console.log(`${i + 1}/${run.length} ${row.id} ${row.category} ${http} ${status} ${row.ms}ms`);
  if (http === 429) console.log("  Rate limited: increase INTERVAL_S.");
  if (i < run.length - 1) await sleep(Math.max(0, INTERVAL - (Date.now() - started)));
}

// Summary.
const pct = (xs, p) => {
  if (!xs.length) return null;
  const a = xs.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)];
};
const ok = results.filter((r) => r.http === 200);
const answered = ok.filter((r) => r.status === "answered");
const refused = ok.filter((r) => r.status === "not_covered");
const errors = results.filter((r) => r.http !== 200);
const lat = (rs) => rs.map((r) => r.ms);
const cats = [...new Set(results.map((r) => r.category))];

const lines = [
  "## Load test (simulated traffic, tagged sim)",
  "",
  `Base URL: ${BASE}. Questions: ${results.length}, one every ${INTERVAL / 1000}s. Started ${results[0]?.at}, finished ${new Date().toISOString()}.`,
  "",
  `Answered ${answered.length}, refused ${refused.length}, errors ${errors.length} (of which rate limited: ${errors.filter((r) => r.http === 429).length}).`,
  "",
  "| | Median | 95th percentile | Max |",
  "| --- | --- | --- | --- |",
  `| All successful | ${pct(lat(ok), 50)} ms | ${pct(lat(ok), 95)} ms | ${Math.max(0, ...lat(ok))} ms |`,
  `| Answered | ${pct(lat(answered), 50)} ms | ${pct(lat(answered), 95)} ms | ${Math.max(0, ...lat(answered))} ms |`,
  `| Refused | ${pct(lat(refused), 50)} ms | ${pct(lat(refused), 95)} ms | ${Math.max(0, ...lat(refused))} ms |`,
  "",
  "| Category | Questions | Answered | Refused | Errors |",
  "| --- | --- | --- | --- | --- |",
  ...cats.map((c) => {
    const rs = results.filter((r) => r.category === c);
    return `| ${c} | ${rs.length} | ${rs.filter((r) => r.status === "answered").length} | ${rs.filter((r) => r.status === "not_covered").length} | ${rs.filter((r) => r.http !== 200).length} |`;
  }),
  "",
  "Response times are measured by the client, so they include the network path from the runner. Cost per question: Langfuse traces tagged sim.",
];
const summary = lines.join("\n");
console.log("\n" + summary);
writeFileSync(new URL(`./results/${stamp}-summary.md`, import.meta.url), summary + "\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
