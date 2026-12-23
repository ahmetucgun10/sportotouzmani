// Kolon filtre motoru testleri.
// Çalıştırma: npm run test:toto  (Node 22+, ek paket gerekmez)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateColumns,
  reduceColumns,
  verifyGuarantee,
  hitStats,
  columnToString,
  decodeColumn,
  encodeColumn,
  picksFromString,
} from "../src/lib/totoFilter.ts";

const ALL = ["1", "X", "2"];
const make = (pickList) => pickList.map((p) => ({ picks: p.split("").map((c) => (c === "0" ? "X" : c)) }));
const withProb = (ms, prob) => ms.map((m) => ({ ...m, prob }));

/** Kuralları kaba kuvvetle kontrol eden referans: motorun sonucuyla birebir aynı olmalı. */
function brute(matches, check) {
  const out = [];
  const rec = (i, cols) => {
    if (i === 15) {
      if (check(cols)) out.push(encodeColumn(cols));
      return;
    }
    for (const s of matches[i].picks) rec(i + 1, [...cols, s]);
  };
  rec(0, []);
  return out.sort((a, b) => a - b);
}
const sorted = (arr) => Array.from(arr).sort((a, b) => a - b);

test("kodlama gidiş-dönüş", () => {
  const cols = "1X21X21X21X21X2".split("");
  assert.equal(columnToString(encodeColumn(cols)), cols.join(""));
  assert.deepEqual(decodeColumn(0), new Array(15).fill("1"));
  assert.deepEqual(picksFromString("1X"), ["1", "X"]);
  assert.deepEqual(picksFromString("x2"), ["X", "2"]);
});

test("filtresiz üretim: seçilenlerin çarpımı kadar kolon", () => {
  const ms = make(["1X", "12", "X2", "1", "1", "1", "1", "1", "1", "1", "1", "1", "1", "1", "1X2"]);
  const r = generateColumns(ms);
  assert.equal(r.total, 24);
  assert.equal(r.columns.length, 24);
  assert.equal(new Set(r.columns).size, 24);
  assert.equal(r.truncated, false);
});

test("işaret sayısı ve ardışık seri kuralları kaba kuvvetle aynı", () => {
  const ms = make(["1X2", "1X2", "1X2", "1X2", "1X2", "1X2", "1X2", "1", "1", "1", "1", "1", "1", "1", "1"]);
  const rules = { counts: [{ sign: "X", min: 2, max: 3 }, { sign: "2", max: 1 }], streaks: [{ sign: "1", max: 9 }] };
  const r = generateColumns(ms, rules);
  const ref = brute(ms, (c) => {
    const x = c.filter((s) => s === "X").length, two = c.filter((s) => s === "2").length;
    let run = 0, best = 0, prev = "";
    for (const s of c) { run = s === prev ? run + 1 : 1; prev = s; if (s === "1") best = Math.max(best, run); }
    return x >= 2 && x <= 3 && two <= 1 && best <= 9;
  });
  assert.deepEqual(sorted(r.columns), ref);
});

test("senaryo grubu kuralı", () => {
  const ms = make(["1X2", "1X2", "1X2", "1X2", "1", "1", "1", "1", "1", "1", "1", "1", "1", "1", "1"]);
  const rules = { groups: [{ items: [{ match: 0, signs: ["1"] }, { match: 1, signs: ["1"] }, { match: 2, signs: ["1", "X"] }], min: 2 }] };
  const r = generateColumns(ms, rules);
  const ref = brute(ms, (c) => [c[0] === "1", c[1] === "1", c[2] !== "2"].filter(Boolean).length >= 2);
  assert.deepEqual(sorted(r.columns), ref);
});

test("model puanı, oynanma ve sürpriz kuralları", () => {
  const prob = { "1": 50, X: 30, "2": 20 };
  const playRate = { "1": 0.6, X: 0.25, "2": 0.15 };
  const ms = make(["1X2", "1X2", "1X2", "1X2", "1X2", "1", "1", "1", "1", "1", "1", "1", "1", "1", "1"]).map((m) => ({ ...m, prob, playRate }));
  const pct = { "1": 50, X: 30, "2": 20 };
  const play = { "1": 60, X: 25, "2": 15 };
  const rules = { score: { min: 600, max: 700 }, play: { max: 800 }, surprises: { min: 1, max: 3 } };
  const r = generateColumns(ms, rules);
  const ref = brute(ms, (c) => {
    const sc = c.reduce((a, s) => a + pct[s], 0);
    const pl = c.reduce((a, s) => a + play[s], 0);
    const su = c.filter((s) => s !== "1").length;
    return sc >= 600 && sc <= 700 && pl <= 800 && su >= 1 && su <= 3;
  });
  assert.deepEqual(sorted(r.columns), ref);
});

test("üst sınır aşılınca kesilir", () => {
  const ms = make(new Array(15).fill("1X"));
  const r = generateColumns(ms, {}, { maxColumns: 1000 });
  assert.equal(r.truncated, true);
  assert.equal(r.columns.length, 1000);
});

test("olasılık olmadan puan kuralı hata verir", () => {
  assert.throws(() => generateColumns(make(new Array(15).fill("1")), { score: { min: 1 } }));
  assert.throws(() => generateColumns(make(new Array(14).fill("1"))));
});

for (const g of [14, 13, 12]) {
  test(`${g} garantili azaltma doğrulanır ve kolonları azaltır`, () => {
    const ms = make(["1X2", "1X2", "1X2", "1X2", "1X2", "1X2", "1X", "X2", "1", "1", "1", "1", "1", "1", "1"]);
    const full = generateColumns(ms).columns;
    const red = reduceColumns(full, g);
    assert.ok(red.columns.length < full.length, `${red.columns.length} < ${full.length}`);
    assert.ok(verifyGuarantee(full, red.columns, g));
    const fullSet = new Set(full);
    for (const c of red.columns) assert.ok(fullSet.has(c));
  });
}

test("15 garanti hiçbir şeyi atmaz", () => {
  const full = generateColumns(make(["1X", "1X", ...new Array(13).fill("1")])).columns;
  assert.equal(reduceColumns(full, 15).columns.length, 4);
});

test("isabet olasılıkları tutarlı", () => {
  const prob = { "1": 0.5, X: 0.3, "2": 0.2 };
  const ms = withProb(make(["1X", "1X", "1X", ...new Array(12).fill("1")]), prob);
  const cols = generateColumns(ms).columns;
  const s = hitStats(ms, cols, { simulations: 4000 });
  const exact = 0.8 ** 3 * 0.5 ** 12;
  assert.ok(Math.abs(s.p15 - exact) < 1e-12);
  assert.ok(s.atLeast[12] >= s.atLeast[13] && s.atLeast[13] >= s.atLeast[14] && s.atLeast[14] >= s.atLeast[15]);
});

test("tüm işaretler açık iken 3^15 kolonun sayısı doğru (budama ile hızlı sayım)", () => {
  const ms = make(new Array(15).fill(ALL.join("")));
  const r = generateColumns(ms, { counts: [{ sign: "1", min: 15 }] });
  assert.equal(r.total, 3 ** 15);
  assert.equal(r.columns.length, 1);
});

test("sürpriz sayımı yuvarlamada eşitlenen olasılıkları ayırır", () => {
  // 0.334 ve 0.333 ikisi de %33'e yuvarlanır; en olası olmayan işaretler yine sürpriz sayılmalı.
  const prob = { "1": 0.334, X: 0.333, "2": 0.333 };
  const ms = withProb(make(["1X2", ...new Array(14).fill("1")]), prob);
  const r = generateColumns(ms, { surprises: { min: 1 } });
  // 1. maçta X ya da 2 seçilen 2 kolon kalmalı (diğer maçlardaki "1" en olası işaret).
  assert.equal(r.columns.length, 2);
  for (const c of r.columns) assert.notEqual(columnToString(c)[0], "1");
});
