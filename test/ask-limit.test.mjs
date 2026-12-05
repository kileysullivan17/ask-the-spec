// Only a request carrying the right eval token skips the per-visitor limit.
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";

const { isEvalRunner } = await import("../api/ask.js");
const req = (token) => ({ headers: token === undefined ? {} : { "x-eval-token": token } });

test("eval token skips the limit only when it matches", () => {
  const saved = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  process.env.VERCEL_AUTOMATION_BYPASS_SECRET = "s3cret-value";
  try {
    assert.equal(isEvalRunner(req("s3cret-value")), true);
    assert.equal(isEvalRunner(req("s3cret-valuX")), false);
    assert.equal(isEvalRunner(req("short")), false);
    assert.equal(isEvalRunner(req("")), false);
    assert.equal(isEvalRunner(req()), false);
    delete process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
    assert.equal(isEvalRunner(req("")), false, "no secret configured: nobody skips");
    assert.equal(isEvalRunner(req("anything")), false);
  } finally {
    if (saved === undefined) delete process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
    else process.env.VERCEL_AUTOMATION_BYPASS_SECRET = saved;
  }
});
