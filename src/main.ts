import './style.css';
import * as SW from './engine.ts';
import type { Rune, Unit, Stats, Weights, Stat, Craft } from './engine.ts';
import type { Build } from './optimizer.ts';
import { $, esc, unitName, unitIcon, setIcon, setsHtml, iconSelect, syncPickers, runeLayout, card, statLabel, gemSwap } from './components.ts';
import { version } from '../package.json';
import { t, getLang, setLang, type TextKey, type Lang } from './i18n.ts';

let data: { units: Unit[]; runes: Rune[]; crafts: Craft[]; unitById: Map<number, Unit> } | null = null;
let lastRun: { u: Unit; results: Build[]; weights: Weights } | null = null; // so results can be redrawn in the other language
let status = () => '', impStatus = () => ''; // current status messages, re-evaluated on language change

$('version').textContent = 'v' + version;

// Static controls
for (const sel of document.querySelectorAll('.set')) {
  sel.innerHTML = '<option value="">—</option>' + Object.entries(SW.SETS)
    .filter(([, s]) => s.n).map(([id, s]) => `<option value="${id}">${s.name} (${s.n})</option>`).join('');
}
for (const sel of document.querySelectorAll<HTMLSelectElement>('.set')) iconSelect(sel, (v) => v ? setIcon(SW.SETS[+v].name) : '');
const MAIN_OPTIONS: Record<number, number[]> = { 2: [8, 4, 2, 6, 3, 1, 5], 4: [10, 9, 4, 2, 6, 3, 1, 5], 6: [4, 2, 6, 11, 12, 3, 1, 5] };
const mainSel = (slot: number) => $<HTMLSelectElement>('main' + slot);
for (const slot of [2, 4, 6]) mainSel(slot).innerHTML = MAIN_OPTIONS[slot].map((type) => `<option value="${type}"></option>`).join('');
// Sensible upper limit for each minimum (anything above cannot be reached)
const MIN_MAX: Stats = { hp: 200000, atk: 10000, def: 10000, spd: 400, cr: 100, cd: 400, res: 100, acc: 100 };
for (const s of SW.STATS) {
  $('goals').insertAdjacentHTML('beforeend', `<tr id="g_${s}"><td id="gl_${s}"></td>
    <td><input type="range" id="w_${s}" min="0" max="3" step="0.5" value="0"> <output id="wv_${s}">0</output></td>
    <td><input type="number" id="m_${s}" min="0" max="${MIN_MAX[s]}" placeholder="—" style="width:7em"></td>
    <td class="num" id="cur_${s}"></td></tr>`);
  const sync = () => {
    $('wv_' + s).textContent = $('w_' + s).value;
    $('g_' + s).className = +$('w_' + s).value || $('m_' + s).value !== '' ? 'on' : '';
  };
  $('w_' + s).oninput = sync; $('m_' + s).oninput = sync;
}

// Redraws every translated piece of the page, keeping the user's selections.
function applyLang(l: Lang) {
  setLang(l);
  for (const slot of [2, 4, 6]) for (const o of mainSel(slot).options) o.textContent = t('eff')[o.value as '1'];
  for (const s of SW.STATS) $('gl_' + s).innerHTML = statLabel(s);
  $('unitSearch').placeholder = t('searchMonster');
  if (data) {
    for (const o of $<HTMLSelectElement>('unit').options) { const u = data.unitById.get(+o.value)!; o.textContent = `${unitName(u)} ${u.stars}★ ${t('level')}${u.level}`; }
    renderCurrent();
  }
  $('status').innerHTML = status();
  if (lastRun) showResults(lastRun.u, lastRun.results, lastRun.weights);
  $('impStatus').innerHTML = impStatus();
  if (data) showImprovements();
}
for (const b of document.querySelectorAll<HTMLElement>('[data-tab]')) b.onclick = () => {
  for (const x of document.querySelectorAll<HTMLElement>('[data-tab]')) { x.setAttribute('aria-selected', String(x === b)); $(x.dataset.tab!).hidden = x !== b; }
};
for (const b of document.querySelectorAll<HTMLElement>('[data-lang]')) b.onclick = () => applyLang(b.dataset.lang as Lang);
applyLang(getLang());

$('file').onchange = async (e) => {
  try {
    const parsed = SW.parseExport(JSON.parse(await (e.target as HTMLInputElement).files![0].text()));
    data = { ...parsed, unitById: new Map(parsed.units.map((u) => [u.id, u])) };
  } catch (err) { $('current').innerHTML = ''; alert(t('unreadable') + (err as Error).message); return; }
  const units = [...data.units].sort((a, b) => b.level - a.level || b.stars - a.stars || unitName(a).localeCompare(unitName(b)));
  $('unit').innerHTML = units.map((u) => `<option value="${u.id}">${esc(unitName(u))} ${u.stars}★ ${t('level')}${u.level}</option>`).join('');
  $('main').hidden = false;
  impWorker?.terminate(); impWorker = null; improvements = []; gemTips = []; impStatus = () => ''; $('impStatus').innerHTML = ''; $('impResults').innerHTML = '';
  showCurrent();
};
$('unit').onchange = showCurrent;
const unitPicker = iconSelect($<HTMLSelectElement>('unit'), (v) => data?.unitById.has(+v) ? unitIcon(data.unitById.get(+v)!, 28) : '');
// Hide the monsters whose name doesn't match; jump to the first match if the selected one got hidden.
$('unitSearch').oninput = () => {
  const q = $('unitSearch').value.trim().toLowerCase();
  const opts = [...$<HTMLSelectElement>('unit').options];
  for (const o of opts) o.hidden = !o.textContent!.toLowerCase().includes(q);
  const first = opts.find((o) => !o.hidden);
  if (first && $<HTMLSelectElement>('unit').selectedOptions[0]?.hidden) { $('unit').value = first.value; showCurrent(); }
  if (q) unitPicker.open(); else unitPicker.close();
};

const selectedUnit = () => data!.unitById.get(+$('unit').value)!;

function statsRow(st: Stats) { return SW.STATS.map((s) => `<td class="num">${st[s]}</td>`).join(''); }
// Best owned gem and/or grindstone on a rune (those that help).
const suggest = (u: Unit, weights: Weights, r: Rune, gems = true, grinds = true) =>
  [gems && SW.bestGem(u.base, weights, r, data!.crafts), grinds && SW.bestGrind(u.base, weights, r, data!.crafts)].filter((g): g is SW.Gem => !!g);
// "Gem: RES 6 → SPD +10 (+1.23)" or "Grind: SPD 6 (+2) → +5 (+0.50)".
function gemHint(r: Rune, g: SW.Gem) {
  const e = t('eff'), s = r.subs[g.sub], gain = ` <span class="up">(+${g.gain.toFixed(2)})</span>`;
  return g.from === g.to ? `${t('grindHint')} ${e[g.from as 1]} ${s[1]}${s[3] ? ` (+${s[3]})` : ''} → +${g.value}${gain}`
    : `${t('gem')} ${e[g.from as 1]} ${s[1] + (s[3] || 0)} → ${e[g.to as 1]} +${g.value}${gain}`;
}
// Gem/grind suggestions as tooltip lines, '' when none helps.
const gemExtra = (u: Unit, weights: Weights, r: Rune, gems = true, grinds = true) =>
  suggest(u, weights, r, gems, grinds).map((g) => `<div class="extra">${gemHint(r, g)}</div>`).join('');
const statsHeader = () => SW.STATS.map((s) => `<th>${statLabel(s)}</th>`).join('');

// Stats with the runes worn now: compare with the in-game monster screen to check the formula.
function currentBuild(u: Unit) {
  const worn = data!.runes.filter((r) => r.owner === u.id);
  return { worn, ...SW.evaluate(u.base, u.extra, worn.map((r) => SW.runeVec(r, false)), worn.map((r) => r.set)) };
}
function showCurrent() {
  const u = selectedUnit();
  const ev = currentBuild(u), worn = ev.worn;
  // Prefill sets and slot 2/4/6 main stats with what the monster wears now (4-piece sets first).
  const sets = wornSetIds(ev.sets);
  document.querySelectorAll<HTMLSelectElement>('.set').forEach((sel, i) => { sel.value = sets[i] ? String(sets[i]) : ''; });
  for (const slot of [2, 4, 6]) {
    const r = worn.find((x) => x.slot === slot);
    for (const o of mainSel(slot).options) o.selected = !!r && +o.value === r.main[0];
  }
  renderCurrent();
}
const SET_ID = Object.fromEntries(Object.entries(SW.SETS).map(([id, s]) => [s.name, +id]));
const wornSetIds = (names: string[]) => names.map((n) => SET_ID[n]).sort((a, b) => SW.SETS[b].n - SW.SETS[a].n);
function renderCurrent() {
  const u = selectedUnit();
  const ev = currentBuild(u);
  $('current').innerHTML = `<p class="unit"><b>${esc(unitName(u))}</b> ${u.stars}★ ${t('level')}${u.level}</p><div class="withRunes">${runeLayout(u, ev.worn)}<table><tr><th></th>${statsHeader()}<th>Sets</th></tr>
    <tr><td>${t('base')}</td>${statsRow(u.base)}<td></td></tr>
    <tr><td>${t('currentWorn')(ev.worn.length)}</td>${statsRow(ev.stats)}<td>${setsHtml(ev.sets)}</td></tr></table></div>`;
  for (const s of SW.STATS) $('cur_' + s).textContent = String(ev.stats[s]);
  syncPickers();
}

// The worker keeps its loaded WebAssembly between runs; it is only restarted to cancel a search still running.
let worker: Worker | null = null, busy = false;
function run() {
  const u = selectedUnit();
  const project = $('project').checked, minLevel = +$('minLevel').value, equipped = $('equipped').checked;
  const runes = data!.runes.filter((r) => (r.owner === null || r.owner === u.id || equipped) && r.level >= minLevel);
  for (const r of runes) r.vec = SW.runeVec(r, project);
  const mainStats: Record<number, number[]> = {};
  for (const slot of [2, 4, 6]) mainStats[slot] = [...mainSel(slot).selectedOptions].map((o) => +o.value);
  const weights: Weights = {}, mins: Weights = {};
  for (const s of SW.STATS) {
    weights[s] = +$('w_' + s).value;
    if ($('m_' + s).value !== '') $('m_' + s).value = String(mins[s] = Math.min(Math.max(0, +$('m_' + s).value || 0), MIN_MAX[s]));
  }
  const sets = [...document.querySelectorAll<HTMLSelectElement>('.set')].map((x) => x.value).filter(Boolean).map(Number);

  // A new run while a search is going cancels it.
  if (worker && busy) { worker.terminate(); worker = null; }
  worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  busy = true;
  lastRun = null; $('results').innerHTML = '';
  status = () => t('running'); $('status').innerHTML = status();
  worker.onmessage = ({ data: msg }) => {
    busy = false;
    if (msg.error) {
      status = () => `<span class="err">${esc(t(msg.error as TextKey) || msg.error)}</span>`;
    } else {
      status = () => esc(t('done')(Math.round(msg.ms), msg.res.stats.nodes, msg.res.stats.candidates.join(' / ')));
      lastRun = { u, results: msg.res.results, weights };
      showResults(u, msg.res.results, weights);
    }
    $('status').innerHTML = status();
  };
  worker.postMessage({ base: u.base, extra: u.extra, runes, mainStats, sets, weights, mins, topK: +$('topK').value || 10 });
}
$('run').onclick = run;

// "(+12)" in green / "(-5)" in red, nothing when unchanged
function delta(d: number, digits = 0) {
  const x = +d.toFixed(digits);
  return x ? ` <span class="${x > 0 ? 'up' : 'down'}">(${x > 0 ? '+' : ''}${x.toFixed(digits)})</span>` : '';
}

function buildCard(u: Unit, b: Build, title: string, cur: Stats, curScore: number, weights: Weights) {
  const owner = (r: Rune) => r.owner === null ? t('inventory') : r.owner === u.id ? t('onThisMonster') : t('onOther')(esc(unitName(data!.unitById.get(r.owner)!)));
  return card(`${unitIcon(u)} ${title} — score ${b.score.toFixed(2)}${delta(b.score - curScore, 2)} — ${setsHtml(b.sets) || t('noSet')}${b.wildcard ? ` (Intangible → ${SW.SETS[b.wildcard].name})` : ''}`,
    `<div class="withRunes">${runeLayout(u, b.runes, (r) => `<div class="extra muted">${owner(r)}</div>${gemExtra(u, weights, r)}`)}<table><tr><th></th>${statsHeader()}</tr>
      <tr><td><b>${t('newRow')}</b></td>${SW.STATS.map((s: Stat) => `<td class="num"><b>${b.stats[s]}</b>${delta(b.stats[s] - cur[s])}</td>`).join('')}</tr>
      <tr class="muted"><td>${t('current')}</td>${statsRow(cur)}</tr></table></div>`);
}

function showResults(u: Unit, results: Build[], weights: Weights) {
  if (!results.length) { $('results').innerHTML = `<p>${t('noResult')}</p>`; return; }
  const cur = currentBuild(u).stats, curScore = SW.score(u.base, weights, cur);
  $('results').innerHTML = `<p>${t('currentScore')} <b>${curScore.toFixed(2)}</b></p>` + results.map((b, i) => buildCard(u, b, `#${i + 1}`, cur, curScore, weights)).join('');
}

// "Improve" tab: for every monster wearing 6 runes, look for a better build from the inventory,
// keeping its sets and 2/4/6 main stats, never lower on a stat it invested in.
let impWorker: Worker | null = null;
let improvements: { u: Unit; b: Build; cur: Stats; curScore: number; weights: Weights }[] = [];
let gemTips: { u: Unit; weights: Weights; worn: Rune[]; gems: boolean; grinds: boolean; gain: number }[] = [];
const ALL_ONE = Object.fromEntries(SW.STATS.map((s) => [s, 1])) as Weights;
function improveAll() {
  const jobs = data!.units.flatMap((u) => {
    const ev = currentBuild(u);
    if (ev.worn.length < 6) return [];
    // Weights follow what the monster invested in: max substat rolls gained per stat, the biggest = 3.
    const perRoll = SW.normWeights(u.base, ALL_ONE);
    const rolls = SW.STATS.map((s, i) => perRoll[i] * (Math.min(ev.stats[s], MIN_MAX[s]) - u.base[s]));
    const top = Math.max(...rolls);
    const weights: Weights = {}, mins: Weights = {};
    SW.STATS.forEach((s, i) => { if (rolls[i] >= 1) { weights[s] = 3 * rolls[i] / top; mins[s] = Math.min(ev.stats[s], MIN_MAX[s]); } });
    if (!Object.keys(weights).length) return [];
    const mainStats = Object.fromEntries([2, 4, 6].map((slot) => [slot, [ev.worn.find((r) => r.slot === slot)!.main[0]]]));
    // Fresh copies: the other tab rewrites rune.vec with its own +15 option. Main stat counted at +15 so unupgraded runes can show up.
    const runes = data!.runes.filter((r) => r.owner === null || r.owner === u.id).map((r) => ({ ...r, vec: SW.runeVec(r, true) }));
    return [{ u, ev, weights, msg: { base: u.base, extra: u.extra, runes, mainStats, sets: wornSetIds(ev.sets), weights, mins, topK: 1 } }];
  });
  // Gems on the runes worn now, with the same inferred weights (a SPD/HP/DEF monster gets defensive gems).
  const gems = $('impGems').checked, grinds = $('impGrinds').checked;
  gemTips = jobs.map(({ u, ev, weights }) => ({ u, weights, worn: ev.worn, gems, grinds,
    gain: ev.worn.reduce((a, r) => a + suggest(u, weights, r, gems, grinds).reduce((x, g) => x + g.gain, 0), 0) }))
    .filter((x) => x.gain > 0).sort((a, b) => b.gain - a.gain);
  impWorker?.terminate(); impWorker = null;
  if (!$('impRunes').checked) { improvements = []; impStatus = () => ''; $('impStatus').innerHTML = ''; showImprovements(); return; }
  const w = impWorker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  improvements = []; showImprovements();
  let i = 0;
  const progress = () => { const n = i, found = improvements.length; impStatus = () => esc(t('improveProgress')(n, jobs.length, found)); $('impStatus').innerHTML = impStatus(); };
  progress();
  w.onmessage = ({ data: msg }) => {
    const { u, ev, weights } = jobs[i++];
    const b: Build | undefined = msg.res?.results[0];
    const curScore = SW.score(u.base, weights, ev.stats);
    const same = b && b.runes.every((r) => r.owner === u.id);
    if (b && !same && b.score - curScore > 0.05) { improvements.push({ u, b, cur: ev.stats, curScore, weights }); showImprovements(); }
    progress();
    if (i < jobs.length) w.postMessage(jobs[i].msg); else { w.terminate(); if (impWorker === w) impWorker = null; showImprovements(); }
  };
  if (jobs.length) w.postMessage(jobs[0].msg);
}
$('impRun').onclick = improveAll;
function gemList() {
  if (!gemTips.length) return '';
  return `<h3>${t('gemTitle')}</h3><p class="muted">${t('gemHelp')}</p>` + gemTips.map((x) => {
    const swaps = [...x.worn].sort((a, b) => a.slot - b.slot).flatMap((r) => suggest(x.u, x.weights, r, x.gems, x.grinds).map((g) => gemSwap(r, g))).join('');
    return card(`${unitIcon(x.u)} ${esc(`${unitName(x.u)} ${x.u.stars}★`)} — ${t('gain')} <span class="up">+${x.gain.toFixed(2)}</span>`,
      `<div class="withRunes">${runeLayout(x.u, x.worn, (r) => gemExtra(x.u, x.weights, r, x.gems, x.grinds))}<div class="swaps">${swaps}</div></div>`);
  }).join('');
}
// Red banner listing equipped runes below +15, per monster: "Monster: slot 2 (+12), slot 5 (+9)".
function notMaxedBanner() {
  const low = data!.runes.filter((r) => r.owner !== null && r.level < 15);
  if (!low.length) return '';
  const owners = [...new Set(low.map((r) => r.owner!))];
  return `<div class="alert"><b>${t('notMaxed')(low.length)}</b><ul>${owners.map((id) => {
    const u = data!.unitById.get(id)!;
    return `<li>${unitIcon(u, 24)}${esc(unitName(u))} : ${low.filter((r) => r.owner === id).sort((a, b) => a.slot - b.slot).map((r) => `slot ${r.slot} (+${r.level})`).join(', ')}</li>`;
  }).join('')}</ul></div>`;
}
function showImprovements() {
  const sorted = [...improvements].sort((a, b) => (b.b.score - b.curScore) - (a.b.score - a.curScore));
  $('impResults').innerHTML = (impStatus() || gemTips.length ? notMaxedBanner() : '') + (!sorted.length && !impWorker && impStatus() ? `<p>${t('improveNone')}</p>`
    : sorted.map((x) => buildCard(x.u, x.b, esc(`${unitName(x.u)} ${x.u.stars}★ ${t('level')}${x.u.level}`), x.cur, x.curScore, x.weights)).join('')) + gemList();
}
