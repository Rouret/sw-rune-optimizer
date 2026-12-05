import './style.css';
import * as SW from './engine.ts';
import type { Rune, Unit, Stats, Weights, Stat } from './engine.ts';
import type { Build } from './optimizer.ts';
import { MONSTER_NAMES } from './names.ts';
import { t, getLang, setLang, type TextKey, type Lang } from './i18n.ts';

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
let data: { units: Unit[]; runes: Rune[]; unitById: Map<number, Unit> } | null = null;
let lastRun: { u: Unit; results: Build[]; weights: Weights } | null = null; // so results can be redrawn in the other language
let status = () => '', impStatus = () => ''; // current status messages, re-evaluated on language change

function unitName(u: Unit) {
  const id = u.masterId;
  if (MONSTER_NAMES[id]) return MONSTER_NAMES[id];
  const fam = MONSTER_NAMES[String(id).slice(0, 3)];
  return fam ? `${fam} (${t('attrs')[String(id).slice(-1) as '1']})` : `${t('unknownMonster')} ${id}`;
}

function describeRune(r: Rune) {
  const fx = ([type, v, , g]: number[]) => `${t('eff')[type as 1]}+${v}${g ? `(+${g})` : ''}`;
  const parts = [fx(r.main)];
  if (r.prefix && r.prefix[0]) parts.push(`${t('innate')} ${fx(r.prefix)}`);
  return `${SW.SETS[r.set] ? SW.SETS[r.set].name : 'Set ' + r.set} ${r.stars}*${r.ancient ? 'A' : ''} +${r.level} | ${parts.join(' ')} | ${r.subs.filter((s) => s[0]).map(fx).join(', ')}`;
}

// Static controls
for (const sel of document.querySelectorAll('.set')) {
  sel.innerHTML = '<option value="">—</option>' + Object.entries(SW.SETS)
    .filter(([, s]) => s.n).map(([id, s]) => `<option value="${id}">${s.name} (${s.n})</option>`).join('');
}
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
  for (const s of SW.STATS) $('gl_' + s).textContent = t('stats')[s];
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
  impWorker?.terminate(); impWorker = null; improvements = []; impStatus = () => ''; $('impStatus').innerHTML = ''; $('impResults').innerHTML = '';
  showCurrent();
};
$('unit').onchange = showCurrent;
// Hide the monsters whose name doesn't match; jump to the first match if the selected one got hidden.
$('unitSearch').oninput = () => {
  const q = $('unitSearch').value.trim().toLowerCase();
  const opts = [...$<HTMLSelectElement>('unit').options];
  for (const o of opts) o.hidden = !o.textContent!.toLowerCase().includes(q);
  const first = opts.find((o) => !o.hidden);
  if (first && $<HTMLSelectElement>('unit').selectedOptions[0]?.hidden) { $('unit').value = first.value; showCurrent(); }
};

const selectedUnit = () => data!.unitById.get(+$('unit').value)!;

function statsRow(st: Stats) { return SW.STATS.map((s) => `<td class="num">${st[s]}</td>`).join(''); }
const statsHeader = () => SW.STATS.map((s) => `<th>${t('stats')[s]}</th>`).join('');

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
  $('current').innerHTML = `<table><tr><th></th>${statsHeader()}<th>Sets</th></tr>
    <tr><td>${t('base')}</td>${statsRow(u.base)}<td></td></tr>
    <tr><td>${t('currentWorn')(ev.worn.length)}</td>${statsRow(ev.stats)}<td>${ev.sets.join(', ')}</td></tr></table>`;
  for (const s of SW.STATS) $('cur_' + s).textContent = String(ev.stats[s]);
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

function buildCard(u: Unit, b: Build, title: string, cur: Stats, curScore: number) {
  const owner = (r: Rune) => r.owner === null ? t('inventory') : r.owner === u.id ? t('onThisMonster') : t('onOther')(esc(unitName(data!.unitById.get(r.owner)!)));
  return `<div class="build">
    <h3>${title} — score ${b.score.toFixed(2)}${delta(b.score - curScore, 2)} — ${b.sets.join(' + ') || t('noSet')}${b.wildcard ? ` (Intangible → ${SW.SETS[b.wildcard].name})` : ''}</h3>
    <table><tr><th></th>${statsHeader()}</tr>
      <tr><td><b>${t('newRow')}</b></td>${SW.STATS.map((s: Stat) => `<td class="num"><b>${b.stats[s]}</b>${delta(b.stats[s] - cur[s])}</td>`).join('')}</tr>
      <tr class="muted"><td>${t('current')}</td>${statsRow(cur)}</tr></table>
    <details><summary>${t('runeDetails')}</summary>
    <table>${b.runes.map((r) => `<tr><td>Slot ${r.slot}</td><td>${esc(describeRune(r))}</td><td class="muted">${owner(r)}</td></tr>`).join('')}</table></details></div>`;
}

function showResults(u: Unit, results: Build[], weights: Weights) {
  if (!results.length) { $('results').innerHTML = `<p>${t('noResult')}</p>`; return; }
  const cur = currentBuild(u).stats, curScore = SW.score(u.base, weights, cur);
  $('results').innerHTML = `<p>${t('currentScore')} <b>${curScore.toFixed(2)}</b></p>` + results.map((b, i) => buildCard(u, b, `#${i + 1}`, cur, curScore)).join('');
}

// "Improve" tab: for every monster wearing 6 runes, look for a better build from the inventory,
// keeping its sets and 2/4/6 main stats, never lower on a stat it invested in.
let impWorker: Worker | null = null;
let improvements: { u: Unit; b: Build; cur: Stats; curScore: number }[] = [];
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
    // Fresh copies: the other tab rewrites rune.vec with its own +15 option.
    const runes = data!.runes.filter((r) => r.owner === null || r.owner === u.id).map((r) => ({ ...r, vec: SW.runeVec(r, false) }));
    return [{ u, ev, weights, msg: { base: u.base, extra: u.extra, runes, mainStats, sets: wornSetIds(ev.sets), weights, mins, topK: 1 } }];
  });
  impWorker?.terminate();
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
    if (b && !same && b.score - curScore > 0.05) { improvements.push({ u, b, cur: ev.stats, curScore }); showImprovements(); }
    progress();
    if (i < jobs.length) w.postMessage(jobs[i].msg); else { w.terminate(); if (impWorker === w) impWorker = null; showImprovements(); }
  };
  if (jobs.length) w.postMessage(jobs[0].msg);
}
$('impRun').onclick = improveAll;
function showImprovements() {
  const sorted = [...improvements].sort((a, b) => (b.b.score - b.curScore) - (a.b.score - a.curScore));
  $('impResults').innerHTML = !sorted.length && !impWorker && impStatus() ? `<p>${t('improveNone')}</p>`
    : sorted.map((x) => buildCard(x.u, x.b, esc(`${unitName(x.u)} ${x.u.stars}★ ${t('level')}${x.u.level}`), x.cur, x.curScore)).join('');
}
