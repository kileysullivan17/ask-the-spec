// Scoring for the eval gate, kept free of I/O so the rules can be unit-tested
// (test/gate.test.mjs). gate.mjs prints what these functions decide.

// Tallies promptfoo result rows by metric and collects misses and errors.
export function score(rows) {
  const tally = {};
  const misses = [];
  const errors = [];
  for (const r of rows) {
    const id = r.vars?.id;
    // A provider error means the question never got an answer: no metric was scored.
    if (r.error && !r.gradingResult?.componentResults?.length) {
      errors.push({ id, q: r.vars?.question, error: r.error });
      continue;
    }
    for (const c of r.gradingResult?.componentResults || []) {
      const m = c.assertion?.metric;
      if (!m) continue;
      tally[m] ??= { pass: 0, scored: 0 };
      tally[m].scored++;
      if (c.pass) tally[m].pass++;
      else misses.push({ id, metric: m, row: r, reason: c.reason });
    }
  }
  return { tally, misses, errors };
}

// Pass or fail per metric against thresholds.json.
export function verdicts(tally, thresholds) {
  const out = [];
  for (const [m, t] of Object.entries(thresholds)) {
    if (m.startsWith("_") || m === "maxErrors") continue;
    const got = tally[m]?.pass ?? 0;
    out.push({ metric: m, got, of: t.of, min: t.min, ok: got >= t.min });
  }
  return out;
}

// The one case a rerun may rescue: faithfulness is exactly one short, every
// other metric passes, and nothing errored. Answers vary between runs, so a
// single unfaithful answer can be chance; a real regression fails again.
// Returns the ids of the faithfulness misses to rerun, or [] when not eligible.
export function rerunCandidates({ tally, misses, errors }, thresholds) {
  if (errors.length > (thresholds.maxErrors ?? 0)) return [];
  const v = verdicts(tally, thresholds);
  const faith = v.find((x) => x.metric === "faithfulness");
  if (!faith || faith.ok || faith.got !== faith.min - 1) return [];
  if (v.some((x) => x.metric !== "faithfulness" && !x.ok)) return [];
  return [...new Set(misses.filter((x) => x.metric === "faithfulness").map((x) => x.id))];
}

// Each rerun question gets two more attempts. It is rescued when at least 2 of
// its 3 attempts pass, which after a first failure means both reruns pass.
// Any error or missing attempt in the rerun counts against it.
export function rescue(candidates, rerunRows) {
  return candidates.map((id) => {
    const attempts = rerunRows
      .filter((r) => r.vars?.id === id)
      .map((r) => {
        if (r.error && !r.gradingResult?.componentResults?.length) return false;
        const c = (r.gradingResult?.componentResults || []).find((x) => x.assertion?.metric === "faithfulness");
        return Boolean(c?.pass);
      });
    const passes = attempts.filter(Boolean).length;
    return { id, attempts: [false, ...attempts], rescued: attempts.length === 2 && passes === 2 };
  });
}
