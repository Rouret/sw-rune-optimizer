// Summoners War rune optimizer engine. Pure functions, no DOM: used by the page, the worker and the tests.

// Rune contribution vector layout (12 slots):
// 0 HP, 1 HP%, 2 ATK, 3 ATK%, 4 DEF, 5 DEF%, 6 SPD, 7 CR, 8 CD, 9 RES, 10 ACC, 11 SPD% (Swift only)
export type Stat = 'hp' | 'atk' | 'def' | 'spd' | 'cr' | 'cd' | 'res' | 'acc';
export type Stats = Record<Stat, number>;
export type Weights = Partial<Record<Stat, number>>;
export type Effect = number[]; // [type, value, gem flag, grind]
export interface Rune {
  id: number; slot: number; set: number; stars: number; ancient: boolean; level: number;
  main: Effect; prefix: Effect | null; subs: Effect[]; owner: number | null; vec?: Float64Array;
}
// Owned enchanted gem / grindstone. Only fits runes of its set (any set if immemorial), ancient ones only ancient runes.
export interface Craft { grind: boolean; ancient: boolean; set: number | null; stat: number; grade: number; amount: number }
export interface Unit { id: number; masterId: number; level: number; stars: number; base: Stats; extra: Float64Array }
interface SetDef { name: string; n: number; b?: [number, number] }
// shortcut: the SW Exporter JSON is not validated field by field; add a schema if bad files start crashing the page.
type Raw = Record<string, any>;

const VLEN = 12;
const EFF: Record<number, number> = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 6, 9: 7, 10: 8, 11: 9, 12: 10 };

// Main stat value at +15 by stars (from sw-exporter app/mapping.js, matches the export data)
const MAIN_MAX: Record<number, number[]> = {
  1: [0, 804, 1092, 1380, 1704, 2088, 2448],
  2: [0, 18, 20, 38, 43, 51, 63], 4: [0, 18, 20, 38, 43, 51, 63], 6: [0, 18, 20, 38, 43, 51, 63],
  3: [0, 54, 74, 93, 113, 135, 160], 5: [0, 54, 74, 93, 113, 135, 160],
  8: [0, 18, 19, 25, 30, 39, 42],
  9: [0, 18, 20, 37, 41, 47, 58],
  10: [0, 20, 37, 43, 58, 65, 80],
  11: [0, 18, 20, 38, 44, 51, 64], 12: [0, 18, 20, 38, 44, 51, 64],
};

// n = pieces per set, b = [vector index, value] stat bonus (none for effect-only sets)
const SETS: Record<number, SetDef> = {
  1: { name: 'Energy', n: 2, b: [1, 15] }, 2: { name: 'Guard', n: 2, b: [5, 15] },
  3: { name: 'Swift', n: 4, b: [11, 25] }, 4: { name: 'Blade', n: 2, b: [7, 12] },
  5: { name: 'Rage', n: 4, b: [8, 40] }, 6: { name: 'Focus', n: 2, b: [10, 20] },
  7: { name: 'Endure', n: 2, b: [9, 20] }, 8: { name: 'Fatal', n: 4, b: [3, 35] },
  10: { name: 'Despair', n: 4 }, 11: { name: 'Vampire', n: 4 }, 13: { name: 'Violent', n: 4 },
  14: { name: 'Nemesis', n: 2 }, 15: { name: 'Will', n: 2 }, 16: { name: 'Shield', n: 2 },
  17: { name: 'Revenge', n: 2 }, 18: { name: 'Destroy', n: 2 },
  19: { name: 'Fight', n: 2, b: [3, 8] }, 20: { name: 'Determination', n: 2, b: [5, 8] },
  21: { name: 'Enhance', n: 2, b: [1, 8] }, 22: { name: 'Accuracy', n: 2, b: [10, 10] },
  23: { name: 'Tolerance', n: 2, b: [9, 10] }, 24: { name: 'Seal', n: 2 },
  25: { name: 'Intangible', n: 0 }, // wildcard: completes one other set, counted once
};
const INTANGIBLE = 25;

const STATS: Stat[] = ['hp', 'atk', 'def', 'spd', 'cr', 'cd', 'res', 'acc'];
// Score unit = one max 6* substat roll (HP/ATK/DEF in % of base stat), so stats are comparable.
const MAX_ROLL = [8, 8, 8, 6, 6, 7, 8, 8];
const CAP = [Infinity, Infinity, Infinity, Infinity, 100, Infinity, 100, 100];

// Weight per stat point: weight / (one max roll), HP/ATK/DEF rolls being % of the base stat.
const normWeights = (base: Stats, weights?: Weights): number[] => STATS.map((s, i) => Math.max(0, +((weights || {})[s] ?? 0) || 0) / (i < 3 ? base[s] * MAX_ROLL[i] / 100 : MAX_ROLL[i]));
// Score = sum of weight * (rolls gained over the base stat). Not out of 100: it grows with the weights.
function score(base: Stats, weights: Weights, st: Stats): number {
  const W = normWeights(base, weights);
  let x = 0;
  for (let i = 0; i < 8; i++) if (W[i]) x += W[i] * (Math.min(st[STATS[i]], CAP[i]) - base[STATS[i]]);
  return x;
}

function baseOf(u: Raw): Stats {
  return { hp: u.con * 15, atk: u.atk, def: u.def, spd: u.spd, cr: u.critical_rate, cd: u.critical_damage, res: u.resist, acc: u.accuracy };
}
const list = (x: unknown): Raw[] => (x ? (Array.isArray(x) ? x : Object.values(x as object)) : []);

// Artifact main stat is flat HP/ATK/DEF (100/101/102). Substats are conditional effects, not panel stats.
function artifactVec(artifacts: unknown): Float64Array {
  const v = new Float64Array(VLEN);
  for (const a of list(artifacts)) {
    const idx = ({ 100: 0, 101: 2, 102: 4 } as Record<number, number>)[a.pri_effect && a.pri_effect[0]];
    if (idx !== undefined) v[idx] += a.pri_effect[1];
  }
  return v;
}

function parseRune(r: Raw, owner: number | null): Rune {
  return {
    id: r.rune_id, slot: r.slot_no, set: r.set_id, stars: r.class % 10, ancient: r.class > 10,
    level: r.upgrade_curr, main: r.pri_eff, prefix: r.prefix_eff, subs: r.sec_eff, owner,
  };
}

// craft_type: 1 gem, 2 grindstone, 3/4 immemorial gem/grindstone, 5/6 ancient gem/grindstone.
// craft_type_id = set * 10000 + stat * 100 + grade (2 magic … 5 legend, +10 when ancient).
function parseCraft(c: Raw): Craft | null {
  const type = c.craft_type, id = c.craft_type_id;
  if (!(type >= 1 && type <= 6)) return null;
  return { grind: type % 2 === 0, ancient: type >= 5, set: type === 3 || type === 4 ? null : Math.floor(id / 10000),
    stat: Math.floor(id / 100) % 100, grade: id % 10, amount: c.amount ?? 1 };
}

function parseExport(d: Raw): { units: Unit[]; runes: Rune[]; crafts: Craft[] } {
  const units: Unit[] = [], runes: Rune[] = [];
  const crafts = list(d.rune_craft_item_list).map(parseCraft).filter((c): c is Craft => !!c);
  for (const r of list(d.runes)) runes.push(parseRune(r, null));
  for (const u of list(d.unit_list)) {
    units.push({ id: u.unit_id, masterId: u.unit_master_id, level: u.unit_level, stars: u.class, base: baseOf(u), extra: artifactVec(u.artifacts) });
    for (const r of list(u.runes)) runes.push(parseRune(r, u.unit_id));
  }
  return { units, runes, crafts };
}

// project15: count the main stat at its +15 value (substats stay as they are: future rolls are unknown).
function runeVec(r: Rune, project15 = false): Float64Array {
  const v = new Float64Array(VLEN);
  const [t, val] = r.main;
  v[EFF[t]] += project15 && r.level < 15 ? MAIN_MAX[t][r.stars] : val;
  if (r.prefix && r.prefix[0]) v[EFF[r.prefix[0]]] += r.prefix[1];
  for (const s of r.subs) if (s[0]) v[EFF[s[0]]] += s[1] + (s[3] || 0); // [type, value, gem flag, grind]
  return v;
}

// In-game: % bonuses are summed then applied to the base stat once, rounded up (as SWARFARM does).
// shortcut: SPD rounding (ceil) is unverified in game; compare the "Current" stats row with the game to confirm.
function finalStats(base: Stats, v: ArrayLike<number>): Stats {
  return {
    hp: base.hp + v[0] + Math.ceil(base.hp * v[1] / 100),
    atk: base.atk + v[2] + Math.ceil(base.atk * v[3] / 100),
    def: base.def + v[4] + Math.ceil(base.def * v[5] / 100),
    spd: base.spd + v[6] + Math.ceil(base.spd * v[11] / 100),
    cr: base.cr + v[7], cd: base.cd + v[8], res: base.res + v[9], acc: base.acc + v[10],
  };
}

// Adds set bonuses for set counts (array by set id) into v. Returns names of active sets.
function addSetBonuses(counts: Int8Array, v: Float64Array): string[] {
  const active: string[] = [];
  for (const [id, s] of Object.entries(SETS)) {
    if (!s.n) continue;
    const times = Math.floor(counts[+id] / s.n);
    for (let k = 0; k < times; k++) active.push(s.name);
    if (s.b && times) v[s.b[0]] += s.b[1] * times;
  }
  return active;
}

// Wildcard options for Intangible: null (unused) or any set already present.
function wildcardOptions(counts: Int8Array): (number | null)[] {
  if (!counts[INTANGIBLE]) return [null];
  const opts: (number | null)[] = [null];
  for (const [id, s] of Object.entries(SETS)) if (s.n && counts[+id] > 0) opts.push(+id);
  return opts;
}

// Stats of a given rune list (e.g. what the monster wears now). Intangible goes where it completes the most sets.
function evaluate(base: Stats, extra: Float64Array, runeVecs: Float64Array[], runeSets: number[]): { stats: Stats; sets: string[] } {
  const counts = new Int8Array(128);
  for (const s of runeSets) counts[s]++;
  let best: { stats: Stats; sets: string[] } | null = null;
  for (const opt of wildcardOptions(counts)) {
    if (opt !== null) counts[opt]++;
    const v = Float64Array.from(extra);
    for (const rv of runeVecs) for (let i = 0; i < VLEN; i++) v[i] += rv[i];
    const sets = addSetBonuses(counts, v);
    if (!best || sets.length > best.sets.length) best = { stats: finalStats(base, v), sets };
    if (opt !== null) counts[opt]--;
  }
  return best!;
}

// Final-stat contribution of a vector, linear (no rounding), in stat units: [hp, atk, def, spd, cr, cd, res, acc]
function uOf(base: Stats, v: ArrayLike<number>): number[] {
  return [v[0] + base.hp * v[1] / 100, v[2] + base.atk * v[3] / 100, v[4] + base.def * v[5] / 100,
    v[6] + base.spd * v[11] / 100, v[7], v[8], v[9], v[10]];
}

// Enchanted gem max value by effect type, indexed by grade (2 magic, 3 rare, 4 hero, 5 legend); ancient legend has its own row.
// shortcut: grades below legend and ancient grades below legend are unverified community values; fix here if the game disagrees.
const GEM_MAX: Record<number, number[]> = {
  1: [0, 0, 150, 220, 310, 580], 2: [0, 0, 7, 9, 11, 13], 3: [0, 0, 20, 25, 30, 40], 4: [0, 0, 7, 9, 11, 13],
  5: [0, 0, 20, 25, 30, 40], 6: [0, 0, 7, 9, 11, 13], 8: [0, 0, 4, 6, 8, 10], 9: [0, 0, 4, 5, 7, 9],
  10: [0, 0, 5, 6, 8, 10], 11: [0, 0, 6, 8, 9, 11], 12: [0, 0, 6, 8, 9, 11],
};
const GEM_ANCIENT: Record<number, number> = { 1: 640, 2: 15, 3: 50, 4: 15, 5: 50, 6: 15, 8: 11, 9: 10, 10: 12, 11: 13, 12: 13 };
// Can this owned gem/grindstone go on this rune?
const fits = (c: Craft, r: Rune, grind: boolean) => c.grind === grind && c.amount > 0 && (c.set === null || c.set === r.set) && (!c.ancient || r.ancient);
// Candidate [stat, max value] pairs: owned items that fit the rune, or every legend item when crafts is undefined.
function options(r: Rune, grind: boolean, crafts?: Craft[]): [number, number][] {
  const table = grind ? GRIND_MAX : GEM_MAX;
  if (!crafts) return Object.keys(table).map((k) => [+k, !grind && r.ancient ? GEM_ANCIENT[+k] : table[+k][5]]);
  return crafts.filter((c) => fits(c, r, grind) && table[c.stat]?.[c.grade])
    .map((c) => [c.stat, !grind && c.ancient && c.grade === 5 ? GEM_ANCIENT[c.stat] : table[c.stat][c.grade]]);
}
// Substats a slot can never roll: no DEF on slot 1, no ATK on slot 3.
const BANNED: Record<number, number[]> = { 1: [5, 6], 3: [3, 4] };
export interface Gem { sub: number; from: number; to: number; value: number; gain: number }

// Best single legend gem on a rune for these weights: swap one substat (only the gemmed one if the rune has a gem)
// for a stat not already on the rune. The swapped substat loses its grind. gain is in score units (same as score()).
// shortcut: ignores CR/RES/ACC caps at 100 and set bonuses; fine for ranking, overestimates a gem pushing past a cap.
// crafts: owned items to pick from (undefined = any legend gem).
function bestGem(base: Stats, weights: Weights, r: Rune, crafts?: Craft[]): Gem | null {
  const W = normWeights(base, weights);
  const val = (v: Float64Array) => uOf(base, v).reduce((x, y, i) => x + y * W[i], 0);
  const present = [r.main[0], r.prefix?.[0], ...r.subs.map((s) => s[0])];
  const gemmed = r.subs.findIndex((s) => s[2]);
  let best: Gem | null = null;
  r.subs.forEach((s, i) => {
    if (!s[0] || (gemmed >= 0 && i !== gemmed)) return;
    for (const [to, value] of options(r, false, crafts)) {
      if (present.includes(to) || BANNED[r.slot]?.includes(to)) continue;
      const d = new Float64Array(VLEN);
      d[EFF[s[0]]] -= s[1] + (s[3] || 0);
      d[EFF[to]] += value;
      const gain = val(d);
      if (gain > 1e-9 && (!best || gain > best.gain)) best = { sub: i, from: s[0], to, value, gain };
    }
  });
  return best;
}

// Grindstone max by effect type and grade (only HP/ATK/DEF and SPD can be ground). A new grind replaces the old one.
// shortcut: ancient grindstones use the normal values (they give a bit more); add an ancient table if it matters.
const GRIND_MAX: Record<number, number[]> = {
  1: [0, 0, 200, 250, 450, 550], 2: [0, 0, 5, 6, 7, 10], 3: [0, 0, 12, 18, 22, 30], 4: [0, 0, 5, 6, 7, 10],
  5: [0, 0, 12, 18, 22, 30], 6: [0, 0, 5, 6, 7, 10], 8: [0, 0, 2, 3, 4, 5],
};
// Best single grindstone on a rune: same Gem shape with from === to and value = the new grind.
function bestGrind(base: Stats, weights: Weights, r: Rune, crafts?: Craft[]): Gem | null {
  const W = normWeights(base, weights);
  const opts = options(r, true, crafts);
  let best: Gem | null = null;
  r.subs.forEach((s, i) => {
    const value = Math.max(0, ...opts.filter(([st]) => st === s[0]).map(([, v]) => v));
    if (value <= (s[3] || 0)) return;
    const d = new Float64Array(VLEN);
    d[EFF[s[0]]] = value - (s[3] || 0);
    const gain = uOf(base, d).reduce((x, y, k) => x + y * W[k], 0);
    if (gain > 1e-9 && (!best || gain > best.gain)) best = { sub: i, from: s[0], to: s[0], value, gain };
  });
  return best;
}

export { VLEN, normWeights, bestGem, bestGrind, EFF, MAIN_MAX, SETS, INTANGIBLE, STATS, baseOf, artifactVec, parseExport, runeVec, finalStats, addSetBonuses, evaluate, uOf, score };
