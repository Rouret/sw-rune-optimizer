// Calls the Rust/WebAssembly search (rust/src/lib.rs) and turns its flat output back into builds.
import { SETS, STATS, VLEN, normWeights, addSetBonuses, finalStats, type Rune, type Stats, type Weights } from './engine.ts';

export interface OptimizeInput {
  base: Stats; extra?: Float64Array; runes: Rune[]; mainStats?: Record<number, number[]>;
  sets?: number[]; weights: Weights; mins?: Weights; topK?: number;
}
export interface Build { score: number; stats: Stats; sets: string[]; wildcard: number | null; runes: Rune[] }
export interface OptimizeOutput { results: Build[]; stats: { candidates: number[]; nodes: number } }

interface Exports { memory: WebAssembly.Memory; alloc(n: number): number; free(p: number, n: number): void; optimize(p: number, n: number): number }
let wasm: Exports | null = null;
export const useWasm = (instance: WebAssembly.Instance) => { wasm = instance.exports as unknown as Exports; };

// Raw vector indices behind each stat, for the dominance filter.
const RAW = [[0, 1], [2, 3], [4, 5], [6], [7], [8], [9], [10]];

export function optimize(o: OptimizeInput): OptimizeOutput {
  if (!wasm) throw new Error('wasm not loaded');
  // Errors carry a message key; the UI translates it.
  const W = normWeights(o.base, o.weights);
  if (!W.some((w) => w > 0)) throw new Error('noWeight');
  const sets = o.sets || [];
  if (sets.reduce((a, id) => a + SETS[id].n, 0) > 6) throw new Error('tooManyPieces');
  const runes = o.runes.filter((r) => { const a = o.mainStats?.[r.slot]; return !a || !a.length || a.includes(r.main[0]); });
  const mins = STATS.map((s) => +(o.mins?.[s] ?? 0) || 0);
  let mask = 0;
  STATS.forEach((_, i) => { if (W[i] > 0 || mins[i] > 0) for (const k of RAW[i]) mask |= 1 << k; });
  const extra = o.extra || new Float64Array(VLEN);

  // Input layout, read in the same order by run() in lib.rs.
  const inp: number[] = [];
  for (let id = 0; id < 128; id++) { const s = SETS[id]; inp.push(s ? s.n : 0, s?.b ? s.b[0] : -1, s?.b ? s.b[1] : 0); }
  inp.push(o.topK || 10, runes.length, sets.length, mask, ...STATS.map((s) => o.base[s]), ...extra, ...W, ...mins, ...sets);
  for (const r of runes) inp.push(r.slot, r.set, ...r.vec!);

  const p = wasm.alloc(inp.length);
  new Float64Array(wasm.memory.buffer, p, inp.length).set(inp);
  const q = wasm.optimize(p, inp.length);
  const len = new Float64Array(wasm.memory.buffer, q, 1)[0]; // re-read buffer: memory may have grown
  const out = new Float64Array(wasm.memory.buffer, q, len).slice();
  wasm.free(q, len);

  // Output: [length, 6 candidate counts, nodes, n results, then per result: score, wildcard, 6 rune indices]
  const results: Build[] = [];
  for (let k = 0, at = 9; k < out[8]; k++, at += 8) {
    const wildcard = out[at + 1] < 0 ? null : out[at + 1];
    const chosen = [...out.subarray(at + 2, at + 8)].map((i) => runes[i]);
    const counts = new Int8Array(128);
    for (const r of chosen) counts[r.set]++;
    if (wildcard !== null) counts[wildcard]++;
    const v = Float64Array.from(extra);
    for (const r of chosen) for (let i = 0; i < VLEN; i++) v[i] += r.vec![i];
    const setNames = addSetBonuses(counts, v);
    results.push({ score: out[at], stats: finalStats(o.base, v), sets: setNames, wildcard, runes: chosen });
  }
  return { results, stats: { candidates: [...out.subarray(1, 7)], nodes: out[7] } };
}
