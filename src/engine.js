// Summoners War rune optimizer engine. Pure functions, no DOM: used by the page, the worker and the tests.

// Rune contribution vector layout (12 slots):
// 0 HP, 1 HP%, 2 ATK, 3 ATK%, 4 DEF, 5 DEF%, 6 SPD, 7 CR, 8 CD, 9 RES, 10 ACC, 11 SPD% (Swift only)
const VLEN = 12;
const EFF = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 6, 9: 7, 10: 8, 11: 9, 12: 10 };
const EFF_NAMES = { 1: 'PV', 2: 'PV%', 3: 'ATK', 4: 'ATK%', 5: 'DEF', 6: 'DEF%', 8: 'VIT', 9: 'Taux crit', 10: 'Dgt crit', 11: 'RES', 12: 'PRE' };

// Main stat value at +15 by stars (from sw-exporter app/mapping.js, matches the export data)
const MAIN_MAX = {
  1: [0, 804, 1092, 1380, 1704, 2088, 2448],
  2: [0, 18, 20, 38, 43, 51, 63], 4: [0, 18, 20, 38, 43, 51, 63], 6: [0, 18, 20, 38, 43, 51, 63],
  3: [0, 54, 74, 93, 113, 135, 160], 5: [0, 54, 74, 93, 113, 135, 160],
  8: [0, 18, 19, 25, 30, 39, 42],
  9: [0, 18, 20, 37, 41, 47, 58],
  10: [0, 20, 37, 43, 58, 65, 80],
  11: [0, 18, 20, 38, 44, 51, 64], 12: [0, 18, 20, 38, 44, 51, 64],
};

// n = pieces per set, b = [vector index, value] stat bonus (none for effect-only sets)
const SETS = {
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

const STATS = ['hp', 'atk', 'def', 'spd', 'cr', 'cd', 'res', 'acc'];
const STAT_NAMES = { hp: 'PV', atk: 'ATK', def: 'DEF', spd: 'VIT', cr: 'Taux crit', cd: 'Dgt crit', res: 'RES', acc: 'PRE' };
// Score unit = one max 6* substat roll (HP/ATK/DEF in % of base stat), so stats are comparable.
const MAX_ROLL = [8, 8, 8, 6, 6, 7, 8, 8];
const CAP = [Infinity, Infinity, Infinity, Infinity, 100, Infinity, 100, 100];

// Weight per stat point: weight / (one max roll), HP/ATK/DEF rolls being % of the base stat.
const normWeights = (base, weights) => STATS.map((s, i) => Math.max(0, +(weights || {})[s] || 0) / (i < 3 ? base[s] * MAX_ROLL[i] / 100 : MAX_ROLL[i]));
// Score = sum of weight * (rolls gained over the base stat). Not out of 100: it grows with the weights.
function score(base, weights, st) {
  const W = normWeights(base, weights);
  let x = 0;
  for (let i = 0; i < 8; i++) if (W[i]) x += W[i] * (Math.min(st[STATS[i]], CAP[i]) - base[STATS[i]]);
  return x;
}

function baseOf(u) {
  return { hp: u.con * 15, atk: u.atk, def: u.def, spd: u.spd, cr: u.critical_rate, cd: u.critical_damage, res: u.resist, acc: u.accuracy };
}
const list = (x) => (x ? (Array.isArray(x) ? x : Object.values(x)) : []);

// Artifact main stat is flat HP/ATK/DEF (100/101/102). Substats are conditional effects, not panel stats.
function artifactVec(artifacts) {
  const v = new Float64Array(VLEN);
  for (const a of list(artifacts)) {
    const idx = { 100: 0, 101: 2, 102: 4 }[a.pri_effect && a.pri_effect[0]];
    if (idx !== undefined) v[idx] += a.pri_effect[1];
  }
  return v;
}

function parseRune(r, owner) {
  return {
    id: r.rune_id, slot: r.slot_no, set: r.set_id, stars: r.class % 10, ancient: r.class > 10,
    level: r.upgrade_curr, main: r.pri_eff, prefix: r.prefix_eff, subs: r.sec_eff, owner,
  };
}

function parseExport(d) {
  const units = [], runes = [];
  for (const r of list(d.runes)) runes.push(parseRune(r, null));
  for (const u of list(d.unit_list)) {
    units.push({ id: u.unit_id, masterId: u.unit_master_id, level: u.unit_level, stars: u.class, base: baseOf(u), extra: artifactVec(u.artifacts) });
    for (const r of list(u.runes)) runes.push(parseRune(r, u.unit_id));
  }
  return { units, runes };
}

// project15: count the main stat at its +15 value (substats stay as they are: future rolls are unknown).
function runeVec(r, project15) {
  const v = new Float64Array(VLEN);
  const [t, val] = r.main;
  v[EFF[t]] += project15 && r.level < 15 ? MAIN_MAX[t][r.stars] : val;
  if (r.prefix && r.prefix[0]) v[EFF[r.prefix[0]]] += r.prefix[1];
  for (const s of r.subs) if (s[0]) v[EFF[s[0]]] += s[1] + (s[3] || 0); // [type, value, gem flag, grind]
  return v;
}

// In-game: % bonuses are summed then applied to the base stat once, rounded up (as SWARFARM does).
// shortcut: SPD rounding (ceil) is unverified in game; compare "stats actuelles" with the game to confirm.
function finalStats(base, v) {
  return {
    hp: base.hp + v[0] + Math.ceil(base.hp * v[1] / 100),
    atk: base.atk + v[2] + Math.ceil(base.atk * v[3] / 100),
    def: base.def + v[4] + Math.ceil(base.def * v[5] / 100),
    spd: base.spd + v[6] + Math.ceil(base.spd * v[11] / 100),
    cr: base.cr + v[7], cd: base.cd + v[8], res: base.res + v[9], acc: base.acc + v[10],
  };
}

// Adds set bonuses for set counts (array by set id) into v. Returns names of active sets.
function addSetBonuses(counts, v) {
  const active = [];
  for (const id in SETS) {
    const s = SETS[id];
    if (!s.n) continue;
    const times = Math.floor(counts[id] / s.n);
    for (let k = 0; k < times; k++) active.push(s.name);
    if (s.b && times) v[s.b[0]] += s.b[1] * times;
  }
  return active;
}

// Wildcard options for Intangible: null (unused) or any set already present.
function wildcardOptions(counts) {
  if (!counts[INTANGIBLE]) return [null];
  const opts = [null];
  for (const id in SETS) if (SETS[id].n && counts[id] > 0) opts.push(+id);
  return opts;
}

// Stats of a given rune list (e.g. what the monster wears now). Intangible goes where it completes the most sets.
function evaluate(base, extra, runeVecs, runeSets) {
  const counts = new Int8Array(128);
  for (const s of runeSets) counts[s]++;
  let best = null;
  for (const opt of wildcardOptions(counts)) {
    if (opt !== null) counts[opt]++;
    const v = Float64Array.from(extra);
    for (const rv of runeVecs) for (let i = 0; i < VLEN; i++) v[i] += rv[i];
    const sets = addSetBonuses(counts, v);
    if (!best || sets.length > best.sets.length) best = { stats: finalStats(base, v), sets };
    if (opt !== null) counts[opt]--;
  }
  return best;
}

// Final-stat contribution of a vector, linear (no rounding), in stat units: [hp, atk, def, spd, cr, cd, res, acc]
function uOf(base, v) {
  return [v[0] + base.hp * v[1] / 100, v[2] + base.atk * v[3] / 100, v[4] + base.def * v[5] / 100,
    v[6] + base.spd * v[11] / 100, v[7], v[8], v[9], v[10]];
}

/*
 * Exact top-K search (branch and bound).
 * o: { base, extra, runes:[{...parseRune, vec}], mainStats:{2:[types],4:[],6:[]}, sets:[set ids required],
 *      weights:{hp:..}, mins:{hp:..}, topK }
 * Score = sum over stats of weight * (final - base) / one max roll, with crit rate/RES/ACC capped at 100.
 * The bound uses the linear score without caps + 1 per rounded stat, which is always >= the exact score,
 * so pruning never drops a build that belongs in the top K.
 */
function optimize(o) {
  const base = o.base, extra = o.extra || new Float64Array(VLEN), topK = o.topK || 10;
  const B = STATS.map((s) => base[s]);
  const W = normWeights(base, o.weights);
  if (!W.some((w) => w > 0)) throw new Error('Choisis au moins une stat a optimiser');
  const lin = (u) => { let x = 0; for (let i = 0; i < 8; i++) x += W[i] * u[i]; return x; };
  // linA = same without capped stats (crit rate/RES/ACC), which get their own capped bound.
  const linA = (u) => { let x = 0; for (let i = 0; i < 8; i++) if (CAP[i] === Infinity) x += W[i] * u[i]; return x; };
  const exact = (st) => score(base, o.weights, st);
  const mins = STATS.map((s, i) => [i, +(o.mins || {})[s]]).filter(([, m]) => m > 0);

  const req = {};
  for (const id of o.sets || []) req[id] = (req[id] || 0) + SETS[id].n;
  const reqIds = Object.keys(req).map(Number);
  const pieces = reqIds.reduce((a, id) => a + req[id], 0);
  if (pieces > 6) throw new Error('Trop de pieces de set demandees (> 6)');

  const bySlot = [[], [], [], [], [], []];
  for (const r of o.runes) {
    const allowed = (o.mainStats || {})[r.slot];
    if (allowed && allowed.length && !allowed.includes(r.main[0])) continue;
    if (pieces === 6 && !req[r.set] && r.set !== INTANGIBLE) continue;
    const u = uOf(base, r.vec);
    bySlot[r.slot - 1].push({ rune: r, vec: r.vec, set: r.set, u, lin: lin(u), linA: linA(u) });
  }
  // Drop a rune when topK others of the same slot and set are >= on every relevant raw stat:
  // each build using it has topK distinct builds at least as good, so it cannot change the top K.
  const relevant = [];
  STATS.forEach((s, i) => {
    if (W[i] > 0 || mins.some(([j]) => j === i)) relevant.push(...[[0, 1], [2, 3], [4, 5], [6], [7], [8], [9], [10]][i]);
  });
  const dominates = (a, b) => relevant.every((k) => a.vec[k] >= b.vec[k]);
  for (let s = 0; s < 6; s++) {
    bySlot[s] = bySlot[s].filter((c) => {
      let n = 0;
      for (const d of bySlot[s]) if (d !== c && d.set === c.set && dominates(d, c) && (!dominates(c, d) || d.rune.id < c.rune.id) && ++n >= topK) return false;
      return true;
    });
  }
  for (const c of bySlot) c.sort((a, b) => b.lin - a.lin);
  const order = [0, 1, 2, 3, 4, 5].sort((a, b) => bySlot[a].length - bySlot[b].length);
  const stats = { candidates: bySlot.map((c) => c.length), nodes: 0, leaves: 0 };
  if (bySlot.some((c) => !c.length)) return { results: [], stats };

  // Best possible contribution of slots order[d..5]
  const remLin = new Float64Array(7), remLinA = new Float64Array(7), remU = STATS.map(() => new Float64Array(7));
  for (let d = 5; d >= 0; d--) {
    const c = bySlot[order[d]];
    remLin[d] = remLin[d + 1] + c[0].lin;
    remLinA[d] = remLinA[d + 1] + Math.max(...c.map((x) => x.linA));
    for (let i = 0; i < 8; i++) remU[i][d] = remU[i][d + 1] + Math.max(...c.map((x) => x.u[i]));
  }

  const setU = (id) => { const v = new Float64Array(VLEN); if (SETS[id].b) v[SETS[id].b[0]] = SETS[id].b[1]; return uOf(base, v); };
  const present = [...new Set(o.runes.map((r) => r.set))].filter((id) => SETS[id] && SETS[id].n);
  const eps = W[0] + W[1] + W[2] + W[3]; // ceil rounding adds < 1 per HP/ATK/DEF/SPD
  const capped = [4, 5, 6, 7].filter((i) => W[i] > 0 && CAP[i] < Infinity);

  const results = [];
  const threshold = () => (results.length < topK ? -Infinity : results[topK - 1].score);
  const counts = new Int8Array(128), chosen = new Array(6);
  const partU = uOf(base, extra);
  let partLin = lin(partU), partLinA = linA(partU);
  // Max set bonus still reachable from the current counts with R free slots (small knapsack, R <= 7).
  const bonusSets = present.filter((id) => SETS[id].b);
  const valsOf = (f) => { const a = []; for (const id of bonusSets) a[id] = f(setU(id)); return a; };
  const setLinV = valsOf(lin), setLinAV = valsOf(linA), setStatV = STATS.map((s, i) => valsOf((u) => u[i]));
  const kn = new Float64Array(8);
  function setBound(slots, vals) {
    const R = slots + (counts[INTANGIBLE] ? 1 : 0); // an equipped Intangible can stand in for one missing piece
    kn.fill(0, 0, R + 1);
    let fixed = 0;
    for (const id of bonusSets) {
      const v = vals[id];
      if (!(v > 0)) continue;
      const n = SETS[id].n, have = counts[id];
      fixed += Math.floor(have / n) * v;
      for (let k = R; k > 0; k--) {
        let b = kn[k];
        for (let m = 1, cost = n - (have % n); cost <= k; m++, cost += n) b = Math.max(b, kn[k - cost] + m * v);
        kn[k] = b;
      }
    }
    return fixed + kn[R];
  }
  const needed = () => { let n = 0; for (const id of reqIds) n += Math.max(0, req[id] - counts[id]); return n; };

  // Best lin per slot (in search order) for each required set and for Intangible.
  const bestOfSet = order.map((slot) => {
    const m = {};
    for (const c of bySlot[slot]) if (req[c.set] || c.set === INTANGIBLE) m[c.set] = Math.max(m[c.set] ?? -Infinity, c.lin);
    return m;
  });
  const losses = [];
  // Best lin of slots d+1..5 when the still-missing set pieces must go in some of them:
  // each missing piece costs (best rune of the slot - best rune of a still-needed set in that slot).
  function remWithSets(d) {
    let n = needed() - Math.min(1, counts[INTANGIBLE]);
    if (n <= 0) return remLin[d + 1];
    losses.length = 0;
    for (let k = d + 1; k < 6; k++) {
      let br = bestOfSet[k][INTANGIBLE] ?? -Infinity;
      for (const id of reqIds) if (counts[id] < req[id] && bestOfSet[k][id] > br) br = bestOfSet[k][id];
      losses.push(bySlot[order[k]][0].lin - br);
    }
    if (n > losses.length) return -Infinity;
    losses.sort((a, b) => a - b);
    let x = remLin[d + 1];
    for (let k = 0; k < n; k++) x -= losses[k];
    return x; // -Infinity when the pieces cannot be placed
  }

  function leaf() {
    stats.leaves++;
    let best = null;
    for (const opt of wildcardOptions(counts)) {
      if (opt !== null) counts[opt]++;
      if (needed() === 0) {
        const v = Float64Array.from(extra);
        for (const c of chosen) for (let i = 0; i < VLEN; i++) v[i] += c.vec[i];
        const sets = addSetBonuses(counts, v);
        const st = finalStats(base, v);
        if (mins.every(([i, m]) => st[STATS[i]] >= m)) {
          const score = exact(st);
          if (!best || score > best.score) best = { score, stats: st, sets, wildcard: opt };
        }
      }
      if (opt !== null) counts[opt]--;
    }
    if (!best || best.score <= threshold()) return;
    best.runes = chosen.map((c) => c.rune).sort((a, b) => a.slot - b.slot);
    results.push(best);
    results.sort((a, b) => b.score - a.score);
    if (results.length > topK) results.pop();
  }

  function rec(d) {
    if (d === 6) return leaf();
    const setsBefore = setBound(6 - d, setLinV);
    for (const c of bySlot[order[d]]) {
      // Candidates are sorted by score, so once one cannot beat the top K, none after it can.
      if (partLin + c.lin + remLin[d + 1] + setsBefore + eps <= threshold()) break;
      stats.nodes++;
      counts[c.set]++;
      let ok = needed() <= 5 - d + Math.min(1, counts[INTANGIBLE]);
      if (ok && partLin + c.lin + remWithSets(d) + setBound(5 - d, setLinV) + eps <= threshold()) ok = false;
      for (let k = 0; ok && k < mins.length; k++) {
        const [i, m] = mins[k];
        if (B[i] + partU[i] + c.u[i] + remU[i][d + 1] + setBound(5 - d, setStatV[i]) + 1 < m) ok = false;
      }
      if (ok && capped.length) {
        let ub = partLinA + c.linA + remLinA[d + 1] + setBound(5 - d, setLinAV) + eps;
        for (const i of capped) ub += W[i] * Math.min(partU[i] + c.u[i] + remU[i][d + 1] + setBound(5 - d, setStatV[i]), CAP[i] - B[i]);
        if (ub <= threshold()) ok = false;
      }
      if (ok) {
        for (let i = 0; i < 8; i++) partU[i] += c.u[i];
        partLin += c.lin; partLinA += c.linA; chosen[d] = c;
        rec(d + 1);
        for (let i = 0; i < 8; i++) partU[i] -= c.u[i];
        partLin -= c.lin; partLinA -= c.linA;
      }
      counts[c.set]--;
    }
  }
  rec(0);
  return { results, stats };
}

function monsterName(names, id) {
  if (names[id]) return names[id];
  const fam = names[String(id).slice(0, 3)];
  const attr = { 1: 'Eau', 2: 'Feu', 3: 'Vent', 4: 'Lumiere', 5: 'Tenebres' }[String(id).slice(-1)];
  return fam ? `${fam} (${attr})` : `Monstre ${id}`;
}

function describeRune(r) {
  const fx = ([t, v, , g]) => `${EFF_NAMES[t]}+${v}${g ? `(+${g})` : ''}`;
  const parts = [fx(r.main)];
  if (r.prefix && r.prefix[0]) parts.push('inne ' + fx(r.prefix));
  return `${SETS[r.set] ? SETS[r.set].name : 'Set ' + r.set} ${r.stars}*${r.ancient ? 'A' : ''} +${r.level} | ${parts.join(' ')} | ${r.subs.filter((s) => s[0]).map(fx).join(', ')}`;
}

export { VLEN, EFF, EFF_NAMES, MAIN_MAX, SETS, INTANGIBLE, STATS, STAT_NAMES, baseOf, artifactVec, parseExport, runeVec, finalStats, addSetBonuses, evaluate, uOf, score, optimize, monsterName, describeRune };
