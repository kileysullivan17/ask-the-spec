// Hybrid retrieval over the prebuilt index: BM25 keyword scores plus embedding
// cosine similarity, merged by reciprocal rank, with exact-ID boosts so a
// question naming TC-38 or v1.2 lands on that chunk.

const STOP = new Set(
  "a an and are as at be by can do does for from how i if in is it of on or the this to was what when where which who why will with".split(" ")
);

// Plurals reduced to the singular so "sheets" finds "first sheet". Deliberately
// crude: both sides go through it, so an odd stem still matches itself.
function singular(t) {
  if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
  if (t.endsWith("sses")) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith("s") && !/(ss|us|is)$/.test(t)) return t.slice(0, -1);
  return t;
}

export function tokenize(text) {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9.\-]*/g) || [])
    .map((t) => t.replace(/[.\-]+$/, ""))
    .filter((t) => t && !STOP.has(t))
    .map(singular);
}

// A chunk's own title, as a visitor might type it: "Executive Summary",
// "Source Image Expiration Date". Field labels lose their "Field: " prefix and
// split chunks their "(part 2)". Short titles ("Scope") are left out, because
// they turn up in ordinary questions.
export function titleOf(chunk) {
  const t = chunk.label.replace(/^Field:\s*/i, "").replace(/\s*\(part \d+\)$/i, "").trim().toLowerCase();
  return t.length >= 8 ? t : "";
}

export function namesTitle(question, chunk) {
  const t = titleOf(chunk);
  if (!t) return false;
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9.]+/g, " ")} `;
  return q.includes(` ${t.replace(/[^a-z0-9.]+/g, " ").trim()} `);
}

// Spec ids as people type them: "TC-38", "TC38", "tc 38", "fr 1.3", "v 2.3".
// They are normalized to the form the documents use (TC-38, FR-01.3, v2.3):
// the number before any dot is padded to two digits, because every label is.
// A space is allowed between prefix and number for every prefix except "us",
// which is also an ordinary word ("show us 3 examples"); "US 25" in capitals
// still counts.
const ID_PATTERN = /\b(NFR|TC|FR|EP|US)([\s-]?)(\d+)((?:\.\d+)?)\b|\bv\s?(\d+\.\d+(?:\.\d+)?)\b/gi;

// The same ids with the prefix written out: "test case 38", "user story 12",
// "requirement 2.3", "version 2.3". Each is rewritten to its short form and
// then read by ID_PATTERN. Requirements, versions and releases need the dotted
// number, because "release 2" is not an id. Non-functional requirements are
// left alone: their ids are NFR-01 to NFR-08, so they must not become FR ids.
const SPEC_WORDS = [
  [/\btest[\s-]?case\s+(?=\d)/gi, "TC-"],
  [/\buser[\s-]?story\s+(?=\d)/gi, "US-"],
];
// These words also turn up in questions about other things ("Python version
// 3.1", "memory requirement 1.5 GB"), so they count as a likely id, not a
// certain one. See idMatched in retrieve().
const AMBIGUOUS_WORDS = [
  [/(?<!\bnon[\s-]*functional\s+)\brequirement\s+(?=\d+\.\d)/gi, "FR-"],
  [/\b(?:version|release)\s+(?=\d+\.\d)/gi, "v"],
];

// certainOnly leaves out ids read from the ambiguous words.
export function idsIn(question, { certainOnly = false } = {}) {
  const out = [];
  const spelled = certainOnly ? SPEC_WORDS : [...SPEC_WORDS, ...AMBIGUOUS_WORDS];
  const q = spelled.reduce((text, [words, prefix]) => text.replace(words, prefix), question);
  for (const m of q.matchAll(ID_PATTERN)) {
    if (m[5]) {
      out.push(`v${m[5]}`);
      continue;
    }
    const [, prefix, sep, num, minor] = m;
    if (prefix.toLowerCase() === "us" && /\s/.test(sep) && prefix !== "US") continue;
    out.push(`${prefix.toUpperCase()}-${String(Number(num)).padStart(2, "0")}${minor}`);
  }
  return [...new Set(out)];
}

// True when text starts with the id and the id is not just the front of a
// longer number: TC-3 must not match TC-38. A following dot is allowed, so
// v3.1 still finds v3.1.1 and FR-01 finds FR-01.3.
export function startsWithId(text, id) {
  const t = text.toUpperCase();
  const i = id.toUpperCase();
  return t.startsWith(i) && !/[0-9]/.test(t.charAt(i.length));
}

export function buildBm25(chunks) {
  const docs = chunks.map((c) => tokenize(`${c.doc} ${c.section} ${c.label} ${c.text}`));
  const df = new Map();
  docs.forEach((toks) => new Set(toks).forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
  const avg = docs.reduce((s, d) => s + d.length, 0) / docs.length;
  return { docs, df, avg, n: docs.length };
}

export function bm25Scores(bm, question, k1 = 1.2, b = 0.75) {
  const q = tokenize(question);
  return bm.docs.map((toks) => {
    const tf = new Map();
    toks.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    let s = 0;
    for (const t of q) {
      const f = tf.get(t);
      if (!f) continue;
      const idf = Math.log(1 + (bm.n - bm.df.get(t) + 0.5) / (bm.df.get(t) + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * toks.length) / bm.avg)));
    }
    return s;
  });
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function ranks(scores) {
  const order = scores.map((s, i) => [s, i]).sort((x, y) => y[0] - x[0]);
  const r = new Array(scores.length);
  order.forEach(([, i], pos) => (r[i] = pos + 1));
  return r;
}

// Returns { hits: [{chunk, dense, keyword, idMatch}], bestDense, idMatched }
export function retrieve(index, bm, question, queryVector, k = 5) {
  const chunks = index.chunks;
  const dense = chunks.map((c) => cosine(queryVector, c.vector));
  const keyword = bm25Scores(bm, question);
  const ids = idsIn(question);
  const matches = (c, list) => list.some((id) => startsWithId(c.label, id) || startsWithId(c.section, id));
  const idMatch = chunks.map((c) => matches(c, ids));
  // idMatched lets a question past the low-score refusal, so only a certain id
  // sets it. A likely one still gets the ranking boost.
  const certain = idsIn(question, { certainOnly: true });
  // Rank fusion alone let chunks that are middling on both scores outrank the
  // one whose title the question names (the PRD's Executive Summary was the
  // top keyword match and still missed the top five). A named title gets a
  // boost, smaller than an exact spec id's, so TC-38 still wins over a title.
  const titled = chunks.map((c) => namesTitle(question, c));
  const rd = ranks(dense);
  const rk = ranks(keyword);
  const fused = chunks.map(
    (_, i) => 1 / (60 + rd[i]) + 1 / (60 + rk[i]) + (idMatch[i] ? 1 : 0) + (titled[i] ? 0.5 : 0)
  );
  const top = fused
    .map((s, i) => [s, i])
    .sort((x, y) => y[0] - x[0])
    .slice(0, k)
    .map(([, i]) => ({ chunk: chunks[i], dense: dense[i], keyword: keyword[i], idMatch: idMatch[i] }));
  return {
    hits: top,
    bestDense: Math.max(...dense),
    idMatched: chunks.some((c) => matches(c, certain)),
  };
}
