import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as SW from '../src/engine.ts';
import type { Rune, Stats, Weights, Stat } from '../src/engine.ts';
import { optimize, useWasm, type OptimizeInput } from '../src/optimizer.ts';

useWasm(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(new URL('../rust/target/wasm32-unknown-unknown/release/sw_optimizer.wasm', import.meta.url)))));

const ZERO = () => new Float64Array(SW.VLEN);
const BASE: Stats = { hp: 9870, atk: 714, def: 604, spd: 101, cr: 15, cd: 50, res: 15, acc: 0 };
// Rune in the parsed format (see parseExport)
const R = (slot: number, set: number, main: number[], subs: number[][] = [], level = 15, extra: Partial<Rune> = {}): Rune =>
  ({ id: 0, ancient: false, owner: null, slot, set, stars: 6, level, main, prefix: [0, 0], subs, ...extra });
// Vector with only the given indices set, e.g. vec({ 1: 15 }) = HP% 15
const vec = (o: Record<number, number>) => { const v = ZERO(); for (const k in o) v[k] = o[k]; return v; };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const setCounts = (o: Record<number, number>) => { const c = new Int8Array(128); for (const k in o) c[k] = o[k]; return c; };

describe('baseOf', () => {
  it('reads base stats, with HP = con × 15', () => {
    const u = { con: 658, atk: 714, def: 604, spd: 101, critical_rate: 15, critical_damage: 50, resist: 15, accuracy: 0 };
    assert.deepEqual(SW.baseOf(u), BASE);
  });
});

describe('artifactVec', () => {
  it('adds flat HP/ATK/DEF main stats', () => {
    const v = SW.artifactVec([{ pri_effect: [100, 1500] }, { pri_effect: [101, 100] }, { pri_effect: [102, 60] }]);
    assert.deepEqual([v[0], v[2], v[4]], [1500, 100, 60]);
  });
  it('ignores unknown main stats and accepts objects or nothing', () => {
    assert.deepEqual([...SW.artifactVec({ a: { pri_effect: [999, 5] } })], [...ZERO()]);
    assert.deepEqual([...SW.artifactVec(undefined)], [...ZERO()]);
  });
});

describe('parseExport', () => {
  const raw = (id: number, cls: number, extra = {}) => ({ rune_id: id, slot_no: 2, set_id: 3, class: cls, upgrade_curr: 15, pri_eff: [8, 42], prefix_eff: [0, 0], sec_eff: [], ...extra });
  const unit = { unit_id: 7, unit_master_id: 10111, unit_level: 40, class: 6, con: 1, atk: 1, def: 1, spd: 1, critical_rate: 15, critical_damage: 50, resist: 15, accuracy: 0, artifacts: [{ pri_effect: [101, 100] }] };

  it('keeps inventory runes unowned and equipped runes owned by their unit', () => {
    const { units, runes } = SW.parseExport({ runes: [raw(1, 6)], unit_list: [{ ...unit, runes: [raw(2, 6)] }] });
    assert.deepEqual(runes.map((r) => [r.id, r.owner]), [[1, null], [2, 7]]);
    assert.equal(units[0].extra[2], 100);
  });
  it('accepts runes stored as an object', () => {
    const { runes } = SW.parseExport({ unit_list: [{ ...unit, runes: { 1: raw(3, 6) } }] });
    assert.equal(runes.length, 1);
  });
  it('reads ancient runes (class 11-16) as their star count', () => {
    const { runes } = SW.parseExport({ runes: [raw(1, 16), raw(2, 5)] });
    assert.deepEqual(runes.map((r) => [r.stars, r.ancient]), [[6, true], [5, false]]);
  });
});

describe('runeVec', () => {
  it('keeps the real main stat when asked or when already +15', () => {
    assert.equal(SW.runeVec(R(1, 1, [3, 22], [], 0), false)[2], 22);
    assert.equal(SW.runeVec(R(1, 1, [3, 160], [], 15), true)[2], 160);
  });
  it('projects the main stat to its +15 value by stars', () => {
    assert.equal(SW.runeVec(R(1, 1, [3, 22], [], 0), true)[2], 160);
    assert.equal(SW.runeVec(R(1, 1, [3, 15], [], 0, { stars: 5 }), true)[2], 135);
  });
  it('adds innate stat, substats and grinds, ignoring the gem flag and empty substats', () => {
    const v = SW.runeVec(R(2, 3, [8, 42], [[4, 5, 1, 3], [4, 2, 0, 0], [0, 0, 0, 0]], 15, { prefix: [9, 5] }));
    assert.deepEqual([v[6], v[7], v[3]], [42, 5, 10]);
  });
});

describe('finalStats', () => {
  it('rounds % bonuses up, once, on the summed %', () => {
    assert.equal(SW.finalStats(BASE, vec({ 3: 10 })).atk, 714 + 72); // 71.4 -> 72
    assert.equal(SW.finalStats({ ...BASE, atk: 700 }, vec({ 3: 10 })).atk, 770); // exact 70, no extra point
    assert.equal(SW.finalStats({ ...BASE, atk: 101 }, vec({ 3: 2 })).atk, 104); // 2.02 -> 3, not 2 × ceil(1.01)
  });
  it('applies Swift on base speed and adds flat stats', () => {
    assert.equal(SW.finalStats(BASE, vec({ 6: 10, 11: 25 })).spd, 101 + 10 + 26); // 25.25 -> 26
  });
  it('adds crit, RES and ACC as plain points', () => {
    const st = SW.finalStats(BASE, vec({ 7: 85, 8: 80, 9: 20, 10: 30 }));
    assert.deepEqual([st.cr, st.cd, st.res, st.acc], [100, 130, 35, 30]);
  });
});

describe('addSetBonuses', () => {
  it('stacks 2-piece sets (6 Energy = 3 × 15 % HP)', () => {
    const v = ZERO();
    assert.deepEqual(SW.addSetBonuses(setCounts({ 1: 6 }), v), ['Energy', 'Energy', 'Energy']);
    assert.equal(v[1], 45);
  });
  it('counts a 4-piece set once even with 6 pieces', () => {
    const v = ZERO();
    assert.deepEqual(SW.addSetBonuses(setCounts({ 3: 6 }), v), ['Swift']);
    assert.equal(v[11], 25);
  });
  it('gives nothing for an incomplete set and only a name for effect-only sets', () => {
    const v = ZERO();
    assert.deepEqual(SW.addSetBonuses(setCounts({ 3: 3, 13: 4, 25: 1 }), v), ['Violent']);
    assert.deepEqual([...v], [...ZERO()]);
  });
});

describe('evaluate', () => {
  const run = (sets: number[]) => SW.evaluate(BASE, ZERO(), sets.map(() => ZERO()), sets);
  it('uses Intangible to complete a set', () => {
    assert.deepEqual(run([3, 3, 3, 25, 1, 1]).sets.sort(), ['Energy', 'Swift']);
  });
  it('does not complete 3 Swift without Intangible', () => {
    assert.deepEqual(run([3, 3, 3, 1, 1, 8]).sets, ['Energy']);
  });
  it('adds rune and artifact stats on top of the base', () => {
    const ev = SW.evaluate(BASE, vec({ 2: 100 }), [vec({ 2: 160 })], [8]);
    assert.equal(ev.stats.atk, 714 + 260);
    assert.deepEqual(ev.sets, []);
  });
  it('computes a full build by hand', () => {
    const runes = [
      R(1, 3, [3, 160], [[8, 5, 0, 0], [9, 6, 0, 0]]), R(2, 3, [8, 42], [[4, 10, 0, 0]]), R(3, 3, [5, 160], [[2, 8, 0, 0]]),
      R(4, 3, [10, 80]), R(5, 1, [1, 2448], [[2, 7, 0, 0]]), R(6, 1, [2, 63], [[8, 4, 0, 2]]),
    ];
    const ev = SW.evaluate(BASE, ZERO(), runes.map((r) => SW.runeVec(r, true)), runes.map((r) => r.set));
    // HP 9870 + 2448 + ceil(9870 × 93 % = 9179.1) ; ATK 714 + 160 + ceil(71.4) ; SPD 101 + 53 + ceil(25.25)
    assert.deepEqual(ev.stats, { hp: 21498, atk: 946, def: 764, spd: 180, cr: 21, cd: 130, res: 15, acc: 0 });
  });
});

describe('uOf', () => {
  it('converts a vector to final stat points without rounding', () => {
    assert.deepEqual(SW.uOf(BASE, vec({ 0: 100, 1: 10, 3: 10, 5: 10, 11: 25, 7: 6 })), [100 + 987, 71.4, 60.4, 25.25, 6, 0, 0, 0]);
  });
});

describe('score', () => {
  it('matches the example shown in the page (+60 SPD ×1, +70 CRI Dmg ×2 = 30)', () => {
    const st = { ...BASE, spd: BASE.spd + 60, cd: BASE.cd + 70 };
    near(SW.score(BASE, { spd: 1, cd: 2 }, st), 30);
  });
  it('counts one point per 8 % of base HP/ATK/DEF', () => {
    near(SW.score(BASE, { hp: 1 }, { ...BASE, hp: BASE.hp * 1.16 }), 2);
  });
  it('stops counting crit rate, RES and ACC above 100', () => {
    near(SW.score(BASE, { cr: 1 }, { ...BASE, cr: 130 }), (100 - 15) / 6);
  });
  it('ignores zero, negative and missing weights', () => {
    assert.equal(SW.score(BASE, { atk: -5, def: 0 }, { ...BASE, atk: 2000, def: 2000 }), 0);
  });
});

describe('optimize', () => {
  // One rune per slot, except slot 2: SPD main +10 SPD (id 1), bare SPD main (id 2), ATK% main +30 SPD (id 3)
  const pool = () => {
    const runes = [
      R(1, 3, [3, 160]), R(2, 3, [8, 42], [[8, 10, 0, 0]]), R(2, 3, [8, 42]), R(2, 3, [4, 63], [[8, 30, 0, 0]]),
      R(3, 3, [5, 160]), R(4, 3, [10, 80]), R(5, 1, [1, 2448]), R(6, 1, [2, 63]),
    ];
    runes.forEach((r, i) => { r.id = i; r.vec = SW.runeVec(r, true); });
    return runes;
  };
  const go = (o: Partial<OptimizeInput>) => optimize({ base: BASE, runes: pool(), weights: { spd: 1 }, ...o });

  it('throws message keys for invalid requests', () => {
    assert.throws(() => go({ weights: {} }), /noWeight/);
    assert.throws(() => go({ sets: [3, 13] }), /tooManyPieces/);
  });
  it('returns nothing when a slot has no usable rune', () => {
    assert.deepEqual(go({ runes: pool().filter((r) => r.slot !== 4) }).results, []);
  });
  it('picks the best rune and sorts results best first', () => {
    const { results } = go({ topK: 3 });
    assert.equal(results.length, 3);
    assert.equal(results[0].runes[1].id, 1);
    assert.ok(results.every((b, i) => i === 0 || results[i - 1].score >= b.score));
  });
  it('respects the allowed main stats', () => {
    const { results } = go({ mainStats: { 2: [8] } });
    assert.ok(results.every((b) => b.runes[1].main[0] === 8));
  });
  it('respects required sets and minimums', () => {
    assert.ok(go({ sets: [3, 1] }).results.every((b) => b.sets.includes('Swift') && b.sets.includes('Energy')));
    assert.deepEqual(go({ sets: [13] }).results, []);
    // 101 base + 26 Swift + 52 from rune 1 = 179; the other slot 2 runes stay below 170
    assert.deepEqual(go({ mins: { spd: 170 } }).results.map((b) => b.stats.spd), [179]);
    assert.deepEqual(go({ mins: { spd: 999 } }).results, []);
  });

  it('returns exactly the brute-force top K (300 random cases)', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const pick = <T>(a: T[]): T => a[rnd(a.length)];
    const MAIN: Record<number, number[]> = { 1: [3], 2: [2, 4, 6, 8, 1, 3], 3: [5], 4: [2, 4, 6, 9, 10], 5: [1], 6: [2, 4, 6, 11, 12] };
    const SUB: Record<number, number> = { 1: 300, 2: 8, 3: 20, 4: 8, 5: 20, 6: 8, 8: 6, 9: 6, 10: 7, 11: 8, 12: 8 };
    const base: Stats = { hp: 10995, atk: 659, def: 593, spd: 103, cr: 15, cd: 50, res: 15, acc: 0 };
    const extra = SW.artifactVec([{ pri_effect: [101, 100] }]);

    for (let trial = 0; trial < 300; trial++) {
      const runes: Rune[] = [];
      for (let slot = 1; slot <= 6; slot++) for (let k = 0; k < 4 + rnd(3); k++) {
        const subs: number[][] = [];
        for (let s = 0; s < 4; s++) { const type = +pick(Object.keys(SUB)); subs.push([type, 1 + rnd(SUB[type] * 3), 0, rnd(3) ? 0 : rnd(5)]); }
        const r: Rune = { id: runes.length, ancient: false, owner: null, slot, set: pick([1, 3, 4, 5, 8, 13, 25, 2, 19]), stars: 6, level: pick([0, 12, 15]), main: [pick(MAIN[slot]), 0], prefix: [0, 0], subs };
        r.main[1] = SW.MAIN_MAX[r.main[0]][6];
        r.vec = SW.runeVec(r, true);
        runes.push(r);
      }
      const weights: Weights = {};
      for (const s of SW.STATS) if (rnd(3) === 0) weights[s] = 1 + rnd(3);
      if (!Object.keys(weights).length) weights.cr = 1;
      const sets = pick<number[]>([[], [3], [1, 4], [5], [13, 4], [1, 1, 1], [8]]);
      const mins: Weights = rnd(2) ? {} : { [pick(SW.STATS)]: pick([30, 60, 150, 20000]) };
      const topK = 1 + rnd(8);

      // Brute force over every combination, written independently of optimize()
      const req: Record<number, number> = {};
      for (const id of sets) req[id] = (req[id] || 0) + SW.SETS[id].n;
      const bySlot = [1, 2, 3, 4, 5, 6].map((s) => runes.filter((r) => r.slot === s));
      const all: number[] = [];
      const rec = (d: number, chosen: Rune[]) => {
        if (d < 6) { for (const r of bySlot[d]) rec(d + 1, [...chosen, r]); return; }
        const counts = new Int8Array(128);
        chosen.forEach((r) => counts[r.set]++);
        const opts: (number | null)[] = [null];
        if (counts[25]) for (const [id, s] of Object.entries(SW.SETS)) if (s.n && counts[+id]) opts.push(+id);
        let best = -Infinity;
        for (const o of opts) {
          if (o !== null) counts[o]++;
          if (Object.keys(req).every((id) => counts[+id] >= req[+id])) {
            const v = Float64Array.from(extra);
            chosen.forEach((r) => r.vec!.forEach((x, i) => { v[i] += x; }));
            SW.addSetBonuses(counts, v);
            const st = SW.finalStats(base, v);
            if ((Object.keys(mins) as Stat[]).every((s) => st[s] >= mins[s]!)) best = Math.max(best, SW.score(base, weights, st));
          }
          if (o !== null) counts[o]--;
        }
        if (best > -Infinity) all.push(best);
      };
      rec(0, []);
      const expected = all.sort((a, b) => b - a).slice(0, topK);
      const got = optimize({ base, extra, runes, sets, weights, mins, topK }).results.map((x) => x.score);
      assert.equal(got.length, expected.length, `trial ${trial} count`);
      got.forEach((g, i) => assert.ok(Math.abs(g - expected[i]) < 1e-9, `trial ${trial} #${i}: ${g} vs ${expected[i]}`));
    }
  });
});

describe('bestGem', () => {
  const W: Weights = { hp: 1, def: 1, spd: 1 };
  it('swaps the worst substat for the best missing stat', () => {
    const r = R(2, 1, [8, 42], [[9, 5, 0, 0], [6, 10, 0, 0], [2, 8, 0, 0], [11, 6, 0, 0]]);
    const g = SW.bestGem(BASE, W, r)!;
    assert.deepEqual([g.sub, g.to, g.value], [0, 5, 40]); // CR (unweighted) → DEF flat 40: HP% and DEF% are already on it
    near(g.gain, 40 / (BASE.def * 0.08));
  });
  it('only re-gems the already gemmed substat, never a stat on the rune or banned on the slot', () => {
    const r = R(1, 1, [3, 160], [[9, 5, 0, 0], [8, 6, 1, 0], [4, 8, 0, 0], [11, 6, 0, 0]]);
    const g = SW.bestGem(BASE, W, r)!;
    assert.deepEqual([g.sub, g.to], [1, 2]); // SPD 6 is gemmed so only it changes; DEF is banned on slot 1: HP% 13
  });
  it('returns null when no swap helps', () => {
    const r = R(3, 1, [5, 160], [[8, 18, 0, 0], [2, 8, 0, 0], [6, 10, 0, 0], [1, 300, 0, 0]]);
    assert.equal(SW.bestGem(BASE, { spd: 1 }, r), null);
  });
});

describe('bestGrind', () => {
  it('grinds the best weighted substat, counting only what the new grind adds', () => {
    const r = R(2, 1, [8, 42], [[9, 5, 0, 0], [6, 10, 0, 0], [8, 6, 0, 3], [11, 6, 0, 0]]);
    const g = SW.bestGrind(BASE, { spd: 1 }, r)!;
    assert.deepEqual([g.sub, g.from, g.to, g.value], [2, 8, 8, 5]);
    near(g.gain, 2 / 6); // SPD grind 3 → 5 = 2 SPD, one max roll is 6
  });
  it('returns null when nothing grindable is weighted or already maxed', () => {
    const r = R(2, 1, [8, 42], [[9, 5, 0, 0], [8, 6, 0, 5], [10, 6, 0, 0], [11, 6, 0, 0]]);
    assert.equal(SW.bestGrind(BASE, { spd: 1, cr: 1 }, r), null);
  });
});

describe('owned crafts', () => {
  const swiftAtkGrind = { grind: true, ancient: false, set: 3, stat: 3, grade: 5, amount: 1 };
  const swiftSpdGrind = { grind: true, ancient: false, set: 3, stat: 8, grade: 4, amount: 1 };
  it('parses craft codes', () => {
    const { crafts } = SW.parseExport({ rune_craft_item_list: [{ craft_type: 2, craft_type_id: 30804, amount: 1 }, { craft_type: 6, craft_type_id: 40814, amount: 2 }] });
    assert.deepEqual(crafts, [swiftSpdGrind, { grind: true, ancient: true, set: 4, stat: 8, grade: 4, amount: 2 }]);
  });
  it('suggests no gem without an owned gem for the set, and only owned grindstones that match a substat', () => {
    const r = R(1, 3, [3, 160], [[12, 18, 0, 0], [9, 4, 0, 0], [4, 5, 0, 0], [2, 5, 0, 0]]); // the Swift slot 1 from the bug report
    assert.equal(SW.bestGem(BASE, { spd: 1 }, r, [swiftAtkGrind, swiftSpdGrind]), null);
    assert.equal(SW.bestGrind(BASE, { spd: 1, atk: 1 }, r, [swiftAtkGrind, swiftSpdGrind]), null); // no flat ATK nor SPD substat
    const g = SW.bestGrind(BASE, { spd: 1 }, R(1, 3, [3, 160], [[8, 6, 0, 0]]), [swiftSpdGrind])!;
    assert.equal(g.value, 4); // hero SPD grindstone: 3-4
  });
  it('ignores items of another set', () => {
    const r = R(2, 1, [8, 42], [[8, 6, 0, 0]]);
    assert.equal(SW.bestGrind(BASE, { spd: 1 }, r, [swiftSpdGrind]), null);
  });
});
