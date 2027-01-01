// Spec ids typed loosely must land on the right chunk, and a short id must
// never pull in a longer one (TC-3 is not TC-38).
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBm25, idsIn, retrieve, startsWithId } from "../lib/retrieve.mjs";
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

test("ids written out in words are recognized", () => {
  const cases = [
    ["What does test case 38 check?", ["TC-38"]],
    ["user story 12", ["US-12"]],
    ["What does requirement 2.3 say?", ["FR-02.3"]],
    ["functional requirement 4.10", ["FR-04.10"]],
    ["What changed in version 2.3?", ["v2.3"]],
    ["Release 2.3 notes", ["v2.3"]],
    ["release 2.7.1", ["v2.7.1"]],
    ["version v2.3", ["v2.3"]],
    ["Is test case 38 the same as TC-38?", ["TC-38"]],
    ["Compare version 1.2 and test case 40", ["v1.2", "TC-40"]],
  ];
  for (const [q, want] of cases) assert.deepEqual(idsIn(q), want, q);
});

test("the same words without a spec id stay ordinary", () => {
  const ordinary = [
    "show us 3 examples",
    "does it support 2.3 MB files",
    "is there version control",
    "how many test cases are there",
    "which release 2 years ago",
    // Non-functional requirements are NFR-01 to NFR-08, never FR.
    "non-functional requirement 2.3",
    "nonfunctional requirement 2.3",
    "non  functional requirement 2.3",
  ];
  for (const q of ordinary) assert.deepEqual(idsIn(q), [], q);
});

test("an id written out in words puts its own excerpt first", () => {
  // Every chunk gets the same vector, so only keywords and the id boost rank them.
  const index = { chunks: all.map((c) => ({ ...c, vector: [1, 1] })) };
  const bm = buildBm25(index.chunks);
  const first = (q) => retrieve(index, bm, q, [1, 1]).hits[0].chunk.label;
  assert.equal(first("What does test case 38 check?"), "TC-38");
  assert.equal(first("What does requirement 2.3 say?"), "FR-02.3");
  assert.match(first("Tell me about user story 12"), /^US-12\b/);
  const release = retrieve(index, bm, "What changed in version 2.3?", [1, 1]).hits[0].chunk;
  assert.ok(startsWithId(release.label, "v2.3") || startsWithId(release.section, "v2.3"));
});

test("only a certain id lets a question past the low-score refusal", () => {
  const index = { chunks: all.map((c) => ({ ...c, vector: [1, 1] })) };
  const bm = buildBm25(index.chunks);
  const matched = (q) => retrieve(index, bm, q, [1, 1]).idMatched;
  for (const q of ["tc 38?", "v2.3", "test case 38", "user story 12"]) assert.equal(matched(q), true, q);
  for (const q of [
    "Does it work with Python version 3.1?",
    "When did Android release 2.3 come out?",
    "memory requirement 1.5 GB",
  ]) {
    assert.equal(matched(q), false, q);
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
