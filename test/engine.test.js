// npm test  |  node test/engine.test.js [export.json]  -> hand-computed stat check, optimizer vs brute force, optional real-data run
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import * as SW from '../src/engine.js';

// 1. Stat formula, computed by hand
{
  const base = { hp: 9870, atk: 714, def: 604, spd: 101, cr: 15, cd: 50, res: 15, acc: 0 };
  const R = (slot, set, main, subs, level = 15) => ({ slot, set, stars: 6, level, main, prefix: [0, 0], subs });
  const runes = [
    R(1, 3, [3, 160], [[8, 5, 0, 0], [9, 6, 0, 0]]),
    R(2, 3, [8, 42], [[4, 10, 0, 0]]),
    R(3, 3, [5, 160], [[2, 8, 0, 0]]),
    R(4, 3, [10, 80], []),
    R(5, 1, [1, 2448], [[2, 7, 0, 0]]),
    R(6, 1, [2, 63], [[8, 4, 0, 2]]), // grind +2
  ];
  const ev = SW.evaluate(base, new Float64Array(SW.VLEN), runes.map((r) => SW.runeVec(r, true)), runes.map((r) => r.set));
  // HP: 9870 + 2448 + ceil(9870*(8+7+63+15 Energy)/100 = 9179.1) = 21498
  // ATK: 714 + 160 + ceil(71.4) = 946 ; DEF: 604 + 160 = 764
  // SPD: 101 + 42+5+6 + ceil(101*25/100 = 25.25) = 180 ; CR 21 ; CD 130
  assert.deepStrictEqual(ev.stats, { hp: 21498, atk: 946, def: 764, spd: 180, cr: 21, cd: 130, res: 15, acc: 0 });
  assert.deepStrictEqual(ev.sets.sort(), ['Energy', 'Swift']);
  // +15 projection: a 6* +0 rune with 22 ATK main counts as 160
  assert.strictEqual(SW.runeVec(R(1, 1, [3, 22], [], 0), true)[2], 160);
  assert.strictEqual(SW.runeVec(R(1, 1, [3, 22], [], 0), false)[2], 22);
  console.log('ok stat formula');
}

// 2. Branch and bound must return exactly the brute-force top K
{
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const pick = (a) => a[rnd(a.length)];
  const MAIN = { 1: [3], 2: [2, 4, 6, 8, 1, 3], 3: [5], 4: [2, 4, 6, 9, 10], 5: [1], 6: [2, 4, 6, 11, 12] };
  const SUB = { 1: 300, 2: 8, 3: 20, 4: 8, 5: 20, 6: 8, 8: 6, 9: 6, 10: 7, 11: 8, 12: 8 };
  const base = { hp: 10995, atk: 659, def: 593, spd: 103, cr: 15, cd: 50, res: 15, acc: 0 };
  const extra = SW.artifactVec([{ pri_effect: [101, 100] }]);
  const STAT_KEYS = SW.STATS;

  for (let trial = 0; trial < 300; trial++) {
    const runes = [];
    for (let slot = 1; slot <= 6; slot++) for (let k = 0; k < 4 + rnd(3); k++) {
      const subs = [];
      for (let s = 0; s < 4; s++) { const t = pick(Object.keys(SUB)).valueOf() | 0; subs.push([t, 1 + rnd(SUB[t] * 3), 0, rnd(3) ? 0 : rnd(5)]); }
      const r = { id: runes.length, slot, set: pick([1, 3, 4, 5, 8, 13, 25, 2, 19]), stars: 6, level: pick([0, 12, 15]), main: [pick(MAIN[slot]), 0], prefix: [0, 0], subs };
      r.main[1] = SW.MAIN_MAX[r.main[0]][6];
      r.vec = SW.runeVec(r, true);
      runes.push(r);
    }
    const weights = {}; for (const s of STAT_KEYS) if (rnd(3) === 0) weights[s] = 1 + rnd(3);
    if (!Object.keys(weights).length) weights.cr = 1;
    const sets = pick([[], [3], [1, 4], [5], [13, 4], [1, 1, 1], [8]]);
    const mins = rnd(2) ? {} : { [pick(STAT_KEYS)]: pick([30, 60, 150, 20000]) };
    const topK = 1 + rnd(8);

    // brute force, written independently of optimize()
    const W = STAT_KEYS.map((s, i) => (weights[s] || 0) / (i < 3 ? base[s] * 8 / 100 : [6, 6, 7, 8, 8][i - 3]));
    const CAP = { cr: 100, res: 100, acc: 100 };
    const req = {}; for (const id of sets) req[id] = (req[id] || 0) + SW.SETS[id].n;
    const bySlot = [1, 2, 3, 4, 5, 6].map((s) => runes.filter((r) => r.slot === s));
    const all = [];
    const rec = (d, chosen) => {
      if (d === 6) {
        const counts = new Int8Array(128); chosen.forEach((r) => counts[r.set]++);
        const opts = [null]; if (counts[25]) for (const id in SW.SETS) if (SW.SETS[id].n && counts[id]) opts.push(+id);
        let best = -Infinity;
        for (const o of opts) {
          if (o !== null) counts[o]++;
          if (Object.keys(req).every((id) => counts[id] >= req[id])) {
            const v = Float64Array.from(extra); chosen.forEach((r) => r.vec.forEach((x, i) => { v[i] += x; }));
            SW.addSetBonuses(counts, v);
            const st = SW.finalStats(base, v);
            if (Object.keys(mins).every((s) => st[s] >= mins[s])) {
              const sc = STAT_KEYS.reduce((a, s, i) => a + W[i] * (Math.min(st[s], CAP[s] || Infinity) - base[s]), 0);
              best = Math.max(best, sc);
            }
          }
          if (o !== null) counts[o]--;
        }
        if (best > -Infinity) all.push(best);
        return;
      }
      for (const r of bySlot[d]) rec(d + 1, [...chosen, r]);
    };
    rec(0, []);
    const expected = all.sort((a, b) => b - a).slice(0, topK);
    const got = SW.optimize({ base, extra, runes, sets, weights, mins, topK }).results.map((x) => x.score);
    assert.strictEqual(got.length, expected.length, `trial ${trial} count`);
    got.forEach((g, i) => assert.ok(Math.abs(g - expected[i]) < 1e-9, `trial ${trial} #${i}: ${g} vs ${expected[i]}`));
  }
  console.log('ok optimizer == brute force (300 random cases)');
}

// 3. Optional: run on a real export
if (process.argv[2]) {
  const data = SW.parseExport(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  data.runes.forEach((r) => { r.vec = SW.runeVec(r, true); });
  const unit = data.units.filter((u) => u.level === 40).sort((a, b) => b.base.atk - a.base.atk)[0];
  for (const [label, o] of [
    ['Violent, ATK+CD, aucun filtre', { sets: [13], weights: { atk: 1, cd: 1 } }],
    ['Swift+Blade VIT/CD/ATK%, toutes stats', { sets: [3, 4], mainStats: { 2: [8], 4: [10], 6: [4] }, weights: { hp: 1, atk: 1, def: 1, spd: 1, cr: 1, cd: 1, res: 1, acc: 1 } }],
    ['Aucun set, ATK+CR+CD, CR>=100', { weights: { atk: 1, cr: 1, cd: 1 }, mins: { cr: 100 } }],
  ]) {
    const t = Date.now();
    const res = SW.optimize({ base: unit.base, extra: unit.extra, runes: data.runes, topK: 10, ...o });
    console.log(`${label}: ${Date.now() - t} ms, ${res.stats.nodes} noeuds, best`, res.results[0] && Math.round(res.results[0].score * 100) / 100, res.results[0] && res.results[0].stats);
  }
}
