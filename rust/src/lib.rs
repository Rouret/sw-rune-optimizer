// Exact top-K rune search (branch and bound), compiled to WebAssembly. Port of the former engine.js optimize().
// No wasm-bindgen: the page writes a flat f64 buffer (layout in src/optimizer.ts) and reads one back.
// Score = sum over stats of weight * (final - base) / one max roll, with crit rate/RES/ACC capped at 100.
// The bound uses the linear score without caps + 1 per rounded stat, which is always >= the exact score,
// so pruning never drops a build that belongs in the top K.

const VLEN: usize = 12;
const NSET: usize = 128;
const INTANGIBLE: usize = 25;
const INF: f64 = f64::INFINITY;
const CAP: [f64; 8] = [INF, INF, INF, INF, 100., INF, 100., 100.];

#[derive(Clone, Copy)]
struct SetDef { n: i32, b: Option<(usize, f64)> }

struct Cand { idx: usize, set: usize, vec: [f64; VLEN], u: [f64; 8], lin: f64, lin_a: f64 }

struct Hit { score: f64, wildcard: i32, runes: [usize; 6] }

// Final-stat contribution of a vector, linear (no rounding): [hp, atk, def, spd, cr, cd, res, acc]
fn u_of(b: &[f64; 8], v: &[f64; VLEN]) -> [f64; 8] {
    [v[0] + b[0] * v[1] / 100., v[2] + b[1] * v[3] / 100., v[4] + b[2] * v[5] / 100.,
     v[6] + b[3] * v[11] / 100., v[7], v[8], v[9], v[10]]
}

// Same formula as engine.ts finalStats: % summed, applied once, rounded up.
fn final_stats(b: &[f64; 8], v: &[f64; VLEN]) -> [f64; 8] {
    [b[0] + v[0] + (b[0] * v[1] / 100.).ceil(), b[1] + v[2] + (b[1] * v[3] / 100.).ceil(),
     b[2] + v[4] + (b[2] * v[5] / 100.).ceil(), b[3] + v[6] + (b[3] * v[11] / 100.).ceil(),
     b[4] + v[7], b[5] + v[8], b[6] + v[9], b[7] + v[10]]
}

struct Ctx<'a> {
    sets: &'a [SetDef; NSET], base: [f64; 8], extra: [f64; VLEN], w: [f64; 8], mins: Vec<(usize, f64)>,
    top_k: usize, req: [i32; NSET], req_ids: Vec<usize>, by_slot: Vec<Vec<Cand>>, order: [usize; 6],
    rem_lin: [f64; 7], rem_lin_a: [f64; 7], rem_u: [[f64; 7]; 8], eps: f64, capped: Vec<usize>,
    bonus_sets: Vec<usize>, set_lin_v: [f64; NSET], set_lin_a_v: [f64; NSET], set_stat_v: [[f64; NSET]; 8],
    best_of_set: Vec<[f64; NSET]>,
}

struct St { counts: [i32; NSET], chosen: [usize; 6], part_u: [f64; 8], part_lin: f64, part_lin_a: f64, results: Vec<Hit>, nodes: f64 }

impl Ctx<'_> {
    fn lin(&self, u: &[f64; 8]) -> f64 { let mut x = 0.; for i in 0..8 { x += self.w[i] * u[i]; } x }
    // Without capped stats (crit rate/RES/ACC), which get their own capped bound.
    fn lin_a(&self, u: &[f64; 8]) -> f64 { let mut x = 0.; for i in 0..8 { if CAP[i] == INF { x += self.w[i] * u[i]; } } x }
    fn exact(&self, st: &[f64; 8]) -> f64 {
        let mut x = 0.;
        for i in 0..8 { if self.w[i] != 0. { x += self.w[i] * (st[i].min(CAP[i]) - self.base[i]); } }
        x
    }
    fn add_set_bonuses(&self, counts: &[i32; NSET], v: &mut [f64; VLEN]) {
        for id in 0..NSET {
            let s = self.sets[id];
            if s.n == 0 { continue; }
            let times = counts[id] / s.n;
            if let (Some((i, val)), true) = (s.b, times > 0) { v[i] += val * times as f64; }
        }
    }
    // Intangible options: None (unused) or any set already present.
    fn wildcard_options(&self, counts: &[i32; NSET]) -> Vec<i32> {
        let mut o = vec![-1];
        if counts[INTANGIBLE] > 0 { for id in 0..NSET { if self.sets[id].n > 0 && counts[id] > 0 { o.push(id as i32); } } }
        o
    }
    fn needed(&self, counts: &[i32; NSET]) -> i32 { self.req_ids.iter().map(|&id| (self.req[id] - counts[id]).max(0)).sum() }
    fn threshold(&self, st: &St) -> f64 { if st.results.len() < self.top_k { -INF } else { st.results[self.top_k - 1].score } }

    // Max set bonus still reachable from the current counts with `slots` free slots (small knapsack, R <= 7).
    fn set_bound(&self, counts: &[i32; NSET], slots: usize, vals: &[f64; NSET]) -> f64 {
        let r = slots + if counts[INTANGIBLE] > 0 { 1 } else { 0 }; // an equipped Intangible can stand in for one missing piece
        let mut kn = [0f64; 8];
        let mut fixed = 0.;
        for &id in &self.bonus_sets {
            let v = vals[id];
            if !(v > 0.) { continue; }
            let n = self.sets[id].n as usize;
            let have = counts[id] as usize;
            fixed += (have / n) as f64 * v;
            for k in (1..=r).rev() {
                let mut b = kn[k];
                let (mut m, mut cost) = (1., n - have % n);
                while cost <= k { b = b.max(kn[k - cost] + m * v); m += 1.; cost += n; }
                kn[k] = b;
            }
        }
        fixed + kn[r]
    }

    // Best lin of slots d+1..5 when the still-missing set pieces must go in some of them.
    fn rem_with_sets(&self, counts: &[i32; NSET], d: usize) -> f64 {
        let n = self.needed(counts) - counts[INTANGIBLE].min(1);
        if n <= 0 { return self.rem_lin[d + 1]; }
        let mut losses: Vec<f64> = Vec::with_capacity(6);
        for k in d + 1..6 {
            let bs = &self.best_of_set[k];
            let mut br = bs[INTANGIBLE];
            for &id in &self.req_ids { if counts[id] < self.req[id] && bs[id] > br { br = bs[id]; } }
            losses.push(self.by_slot[self.order[k]][0].lin - br);
        }
        if n as usize > losses.len() { return -INF; }
        losses.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let mut x = self.rem_lin[d + 1];
        for l in &losses[..n as usize] { x -= l; }
        x
    }

    fn leaf(&self, st: &mut St) {
        let mut best: Option<(f64, i32)> = None;
        for opt in self.wildcard_options(&st.counts) {
            if opt >= 0 { st.counts[opt as usize] += 1; }
            if self.needed(&st.counts) == 0 {
                let mut v = self.extra;
                for d in 0..6 { let c = &self.by_slot[self.order[d]][st.chosen[d]]; for i in 0..VLEN { v[i] += c.vec[i]; } }
                self.add_set_bonuses(&st.counts, &mut v);
                let f = final_stats(&self.base, &v);
                if self.mins.iter().all(|&(i, m)| f[i] >= m) {
                    let score = self.exact(&f);
                    if best.map_or(true, |b| score > b.0) { best = Some((score, opt)); }
                }
            }
            if opt >= 0 { st.counts[opt as usize] -= 1; }
        }
        let Some((score, wildcard)) = best else { return };
        if score <= self.threshold(st) { return; }
        let mut runes = [0usize; 6];
        for d in 0..6 { runes[self.order[d]] = self.by_slot[self.order[d]][st.chosen[d]].idx; }
        let pos = st.results.iter().position(|h| h.score < score).unwrap_or(st.results.len());
        st.results.insert(pos, Hit { score, wildcard, runes });
        st.results.truncate(self.top_k);
    }

    fn rec(&self, st: &mut St, d: usize) {
        if d == 6 { return self.leaf(st); }
        let slot = &self.by_slot[self.order[d]];
        let sets_before = self.set_bound(&st.counts, 6 - d, &self.set_lin_v);
        for (ci, c) in slot.iter().enumerate() {
            // Candidates are sorted by score, so once one cannot beat the top K, none after it can.
            if st.part_lin + c.lin + self.rem_lin[d + 1] + sets_before + self.eps <= self.threshold(st) { break; }
            st.nodes += 1.;
            st.counts[c.set] += 1;
            let mut ok = self.needed(&st.counts) <= 5 - d as i32 + st.counts[INTANGIBLE].min(1);
            if ok && st.part_lin + c.lin + self.rem_with_sets(&st.counts, d) + self.set_bound(&st.counts, 5 - d, &self.set_lin_v) + self.eps <= self.threshold(st) { ok = false; }
            for &(i, m) in &self.mins {
                if !ok { break; }
                if self.base[i] + st.part_u[i] + c.u[i] + self.rem_u[i][d + 1] + self.set_bound(&st.counts, 5 - d, &self.set_stat_v[i]) + 1. < m { ok = false; }
            }
            if ok && !self.capped.is_empty() {
                let mut ub = st.part_lin_a + c.lin_a + self.rem_lin_a[d + 1] + self.set_bound(&st.counts, 5 - d, &self.set_lin_a_v) + self.eps;
                for &i in &self.capped {
                    ub += self.w[i] * (st.part_u[i] + c.u[i] + self.rem_u[i][d + 1] + self.set_bound(&st.counts, 5 - d, &self.set_stat_v[i])).min(CAP[i] - self.base[i]);
                }
                if ub <= self.threshold(st) { ok = false; }
            }
            if ok {
                for i in 0..8 { st.part_u[i] += c.u[i]; }
                st.part_lin += c.lin; st.part_lin_a += c.lin_a; st.chosen[d] = ci;
                self.rec(st, d + 1);
                for i in 0..8 { st.part_u[i] -= c.u[i]; }
                st.part_lin -= c.lin; st.part_lin_a -= c.lin_a;
            }
            st.counts[c.set] -= 1;
        }
    }
}

fn run(inp: &[f64]) -> Vec<f64> {
    let mut p = 0;
    let mut take = |n: usize| { let s = &inp[p..p + n]; p += n; s };
    let arr = |s: &[f64]| -> [f64; 8] { s.try_into().unwrap() };
    let mut sets = [SetDef { n: 0, b: None }; NSET];
    for s in sets.iter_mut() {
        let t = take(3);
        *s = SetDef { n: t[0] as i32, b: if t[1] >= 0. { Some((t[1] as usize, t[2])) } else { None } };
    }
    let h = take(4);
    let (top_k, n_runes, n_req, rel_mask) = (h[0] as usize, h[1] as usize, h[2] as usize, h[3] as u32);
    let base = arr(take(8));
    let extra: [f64; VLEN] = take(VLEN).try_into().unwrap();
    let w = arr(take(8)); // already normalized per stat point (normWeights)
    let mins_raw = arr(take(8));
    let req_list: Vec<usize> = take(n_req).iter().map(|&x| x as usize).collect();

    let mut req = [0i32; NSET];
    for &id in &req_list { req[id] += sets[id].n; }
    let mut req_ids: Vec<usize> = (0..NSET).filter(|&id| req[id] > 0).collect();
    req_ids.sort();
    let pieces: i32 = req.iter().sum();
    let mins: Vec<(usize, f64)> = (0..8).filter(|&i| mins_raw[i] > 0.).map(|i| (i, mins_raw[i])).collect();

    let mut ctx = Ctx {
        sets: &sets, base, extra, w, mins, top_k, req, req_ids, by_slot: (0..6).map(|_| Vec::new()).collect(), order: [0, 1, 2, 3, 4, 5],
        rem_lin: [0.; 7], rem_lin_a: [0.; 7], rem_u: [[0.; 7]; 8], eps: w[0] + w[1] + w[2] + w[3], capped: vec![],
        bonus_sets: vec![], set_lin_v: [0.; NSET], set_lin_a_v: [0.; NSET], set_stat_v: [[0.; NSET]; 8], best_of_set: vec![],
    };
    let mut present = [false; NSET];
    for idx in 0..n_runes {
        let r = take(2 + VLEN);
        let (slot, set) = (r[0] as usize, (r[1] as usize).min(NSET - 1));
        let vec: [f64; VLEN] = r[2..].try_into().unwrap();
        present[set] = true;
        if pieces == 6 && req[set] == 0 && set != INTANGIBLE { continue; }
        let u = u_of(&base, &vec);
        let (lin, lin_a) = (ctx.lin(&u), ctx.lin_a(&u));
        ctx.by_slot[slot - 1].push(Cand { idx, set, vec, u, lin, lin_a });
    }

    // Drop a rune when topK others of the same slot and set are >= on every relevant raw stat:
    // each build using it has topK distinct builds at least as good, so it cannot change the top K.
    let relevant: Vec<usize> = (0..VLEN).filter(|&k| rel_mask & (1 << k) != 0).collect();
    let dom = |a: &Cand, b: &Cand| relevant.iter().all(|&k| a.vec[k] >= b.vec[k]);
    for s in 0..6 {
        let c = &ctx.by_slot[s];
        let keep: Vec<bool> = c.iter().map(|x| {
            let mut n = 0;
            for y in c { if y.idx != x.idx && y.set == x.set && dom(y, x) && (!dom(x, y) || y.idx < x.idx) { n += 1; if n >= top_k { return false; } } }
            true
        }).collect();
        let mut it = keep.iter();
        ctx.by_slot[s].retain(|_| *it.next().unwrap());
        ctx.by_slot[s].sort_by(|a, b| b.lin.partial_cmp(&a.lin).unwrap());
    }
    ctx.order.sort_by_key(|&s| ctx.by_slot[s].len());
    let mut out = vec![0.];
    if ctx.by_slot.iter().any(|c| c.is_empty()) {
        out.extend(ctx.by_slot.iter().map(|c| c.len() as f64));
        out.extend([0., 0.]);
        return out;
    }

    // Best possible contribution of slots order[d..5]
    for d in (0..6).rev() {
        let c = &ctx.by_slot[ctx.order[d]];
        ctx.rem_lin[d] = ctx.rem_lin[d + 1] + c[0].lin;
        ctx.rem_lin_a[d] = ctx.rem_lin_a[d + 1] + c.iter().map(|x| x.lin_a).fold(-INF, f64::max);
        for i in 0..8 { ctx.rem_u[i][d] = ctx.rem_u[i][d + 1] + c.iter().map(|x| x.u[i]).fold(-INF, f64::max); }
    }
    ctx.capped = (4..8).filter(|&i| ctx.w[i] > 0. && CAP[i] < INF).collect();
    ctx.bonus_sets = (0..NSET).filter(|&id| present[id] && sets[id].n > 0 && sets[id].b.is_some()).collect();
    for &id in &ctx.bonus_sets.clone() {
        let mut v = [0.; VLEN];
        let (i, val) = sets[id].b.unwrap();
        v[i] = val;
        let u = u_of(&base, &v);
        ctx.set_lin_v[id] = ctx.lin(&u);
        ctx.set_lin_a_v[id] = ctx.lin_a(&u);
        for s in 0..8 { ctx.set_stat_v[s][id] = u[s]; }
    }
    // Best lin per slot (in search order) for each required set and for Intangible.
    ctx.best_of_set = ctx.order.iter().map(|&slot| {
        let mut m = [-INF; NSET];
        for c in &ctx.by_slot[slot] { if ctx.req[c.set] > 0 || c.set == INTANGIBLE { m[c.set] = m[c.set].max(c.lin); } }
        m
    }).collect();

    let pu = u_of(&base, &extra);
    let mut st = St { counts: [0; NSET], chosen: [0; 6], part_u: pu, part_lin: ctx.lin(&pu), part_lin_a: ctx.lin_a(&pu), results: vec![], nodes: 0. };
    ctx.rec(&mut st, 0);

    // Output: [total length, 6 candidate counts, nodes, n results, then per result: score, wildcard, 6 rune indices by slot]
    out.extend(ctx.by_slot.iter().map(|c| c.len() as f64));
    out.push(st.nodes);
    out.push(st.results.len() as f64);
    for hit in &st.results {
        out.push(hit.score);
        out.push(hit.wildcard as f64);
        out.extend(hit.runes.iter().map(|&i| i as f64));
    }
    out
}

// Buffers are boxed slices so their capacity is exactly their length.
fn leak(v: Vec<f64>) -> *mut f64 { Box::into_raw(v.into_boxed_slice()) as *mut f64 }
unsafe fn unleak(p: *mut f64, n: usize) -> Box<[f64]> { Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n)) }

#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut f64 { leak(vec![0.; n]) }

#[no_mangle]
pub unsafe extern "C" fn free(p: *mut f64, n: usize) { drop(unleak(p, n)); }

/// Takes ownership of the input buffer from alloc(n). Returns a buffer whose first value is its own length (free it).
#[no_mangle]
pub unsafe extern "C" fn optimize(p: *mut f64, n: usize) -> *mut f64 {
    let inp = unleak(p, n);
    let mut out = run(&inp);
    out[0] = out.len() as f64;
    leak(out)
}
