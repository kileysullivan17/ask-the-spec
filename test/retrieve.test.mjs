// Spec ids typed loosely must land on the right chunk, and a short id must
// never pull in a longer one (TC-3 is not TC-38).
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { idsIn, startsWithId } from "../lib/retrieve.mjs";
import { findChunk } from "../lib/mcp-server.mjs";

const chunks = JSON.parse(readFileSync(new URL("../data/chunks.json", import.meta.url)));
const all = Array.isArray(chunks) ? chunks : chunks.chunks;

test("ids are recognized however they are typed", () => {
  const cases = [
    ["tc 38?", ["TC-38"]],
    ["TC38", ["TC-38"]],
    ["What does TC-38 test?", ["TC-38"]],
    ["tc-038", ["TC-38"]],
    ["fr 1.3", ["FR-01.3"]],
    ["What is FR-01.3?", ["FR-01.3"]],
    ["nfr 2", ["NFR-02"]],
    ["ep1 stories", ["EP-01"]],
    ["US 25", ["US-25"]],
    ["us-25", ["US-25"]],
    ["What changed in v2.3?", ["v2.3"]],
    ["v 2.7.1", ["v2.7.1"]],
    ["Compare v1.2 and TC 40", ["v1.2", "TC-40"]],
  ];
  for (const [q, want] of cases) assert.deepEqual(idsIn(q), want, q);
});

test("ordinary words are not read as ids", () => {
  for (const q of ["show us 3 examples", "tell us 2 things", "what is the tc", "version 2"]) {
    assert.deepEqual(idsIn(q), [], q);
  }
});

test("a short id does not match a longer one", () => {
  assert.equal(startsWithId("TC-38", "TC-3"), false);
  assert.equal(startsWithId("TC-38", "TC-38"), true);
  assert.equal(startsWithId("v3.1.1: Export Column Width", "v3.1"), true);
  assert.equal(startsWithId("FR-01.3", "FR-01"), true);
  assert.equal(startsWithId("FR-01.3", "FR-01.30"), false);
});

test("loosely typed ids find their chunk", () => {
  assert.deepEqual(findChunk(all, "tc 38").map((c) => c.id), ["test-cases-039"]);
  assert.ok(findChunk(all, "TC-3").every((c) => c.label === "TC-03"), "TC-3 finds TC-03 only");
  assert.ok(findChunk(all, "v2.3").length >= 2);
});

test("plurals match their singular", async () => {
  const { tokenize } = await import("../lib/retrieve.mjs");
  assert.deepEqual(tokenize("multiple sheets"), ["multiple", "sheet"]);
  assert.deepEqual(tokenize("first sheet"), ["first", "sheet"]);
  assert.deepEqual(tokenize("status class"), ["status", "class"]);
  assert.deepEqual(tokenize("classes entries"), ["class", "entry"]);
});

test("a question that names a chunk's title boosts only that chunk", async () => {
  const { namesTitle } = await import("../lib/retrieve.mjs");
  const hits = (q) => all.filter((c) => namesTitle(q, c)).map((c) => c.id);
  assert.deepEqual(hits("What is the Executive Summary of the PRD?"), ["prd-001"]);
  assert.deepEqual(hits("What is Source Image Expiration Date used for?"), ["data-dictionary-043"]);
  assert.deepEqual(hits("what does propagation type mean"), ["data-dictionary-014"]);
  assert.deepEqual(hits("What is the scope?"), [], "short titles do not count");
});
