import './style.css';
import * as SW from './engine.js';
import { MONSTER_NAMES } from './names.js';
import { t, getLang, setLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let data = null;
let lastRun = null; // { u, results, weights } so results can be redrawn in the other language
let status = () => ''; // current status message, re-evaluated on language change

function unitName(u) {
  const id = u.masterId;
  if (MONSTER_NAMES[id]) return MONSTER_NAMES[id];
  const fam = MONSTER_NAMES[String(id).slice(0, 3)];
  return fam ? `${fam} (${t('attrs')[String(id).slice(-1)]})` : `${t('unknownMonster')} ${id}`;
}

function describeRune(r) {
  const fx = ([type, v, , g]) => `${t('eff')[type]}+${v}${g ? `(+${g})` : ''}`;
  const parts = [fx(r.main)];
  if (r.prefix && r.prefix[0]) parts.push(`${t('innate')} ${fx(r.prefix)}`);
  return `${SW.SETS[r.set] ? SW.SETS[r.set].name : 'Set ' + r.set} ${r.stars}*${r.ancient ? 'A' : ''} +${r.level} | ${parts.join(' ')} | ${r.subs.filter((s) => s[0]).map(fx).join(', ')}`;
}

// Static controls
for (const sel of document.querySelectorAll('.set')) {
  sel.innerHTML = '<option value="">—</option>' + Object.entries(SW.SETS)
    .filter(([, s]) => s.n).map(([id, s]) => `<option value="${id}">${s.name} (${s.n})</option>`).join('');
}
const MAIN_OPTIONS = { 2: [8, 4, 2, 6, 3, 1, 5], 4: [10, 9, 4, 2, 6, 3, 1, 5], 6: [4, 2, 6, 11, 12, 3, 1, 5] };
for (const slot of [2, 4, 6]) $('main' + slot).innerHTML = MAIN_OPTIONS[slot].map((type) => `<option value="${type}"></option>`).join('');
// Sensible upper limit for each minimum (anything above cannot be reached)
const MIN_MAX = { hp: 200000, atk: 10000, def: 10000, spd: 400, cr: 100, cd: 400, res: 100, acc: 100 };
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
function applyLang(l) {
  setLang(l);
  for (const slot of [2, 4, 6]) for (const o of $('main' + slot).options) o.textContent = t('eff')[o.value];
  for (const s of SW.STATS) $('gl_' + s).textContent = t('stats')[s];
  if (data) {
    for (const o of $('unit').options) { const u = data.unitById.get(+o.value); o.textContent = `${unitName(u)} ${u.stars}★ ${t('level')}${u.level}`; }
    renderCurrent();
  }
  $('status').innerHTML = status();
  if (lastRun) showResults(lastRun.u, lastRun.results, lastRun.weights);
}
for (const b of document.querySelectorAll('[data-lang]')) b.onclick = () => applyLang(b.dataset.lang);
applyLang(getLang());

$('file').onchange = async (e) => {
  try {
    data = SW.parseExport(JSON.parse(await e.target.files[0].text()));
  } catch (err) { $('current').innerHTML = ''; alert(t('unreadable') + err.message); return; }
  data.unitById = new Map(data.units.map((u) => [u.id, u]));
  const units = [...data.units].sort((a, b) => b.level - a.level || b.stars - a.stars || unitName(a).localeCompare(unitName(b)));
  $('unit').innerHTML = units.map((u) => `<option value="${u.id}">${esc(unitName(u))} ${u.stars}★ ${t('level')}${u.level}</option>`).join('');
  $('main').hidden = false;
  showCurrent();
};
$('unit').onchange = showCurrent;

const selectedUnit = () => data.unitById.get(+$('unit').value);

function statsRow(st) { return SW.STATS.map((s) => `<td class="num">${st[s]}</td>`).join(''); }
const statsHeader = () => SW.STATS.map((s) => `<th>${t('stats')[s]}</th>`).join('');

// Stats with the runes worn now: compare with the in-game monster screen to check the formula.
function currentBuild(u) {
  const worn = data.runes.filter((r) => r.owner === u.id);
  return { worn, ...SW.evaluate(u.base, u.extra, worn.map((r) => SW.runeVec(r, false)), worn.map((r) => r.set)) };
}
function showCurrent() {
  const u = selectedUnit();
  const ev = currentBuild(u), worn = ev.worn;
  // Prefill sets and slot 2/4/6 main stats with what the monster wears now (4-piece sets first).
  const setId = Object.fromEntries(Object.entries(SW.SETS).map(([id, s]) => [s.name, id]));
  const sets = [...ev.sets].sort((a, b) => SW.SETS[setId[b]].n - SW.SETS[setId[a]].n);
  document.querySelectorAll('.set').forEach((sel, i) => { sel.value = sets[i] ? setId[sets[i]] : ''; });
  for (const slot of [2, 4, 6]) {
    const r = worn.find((x) => x.slot === slot);
    for (const o of $('main' + slot).options) o.selected = !!r && +o.value === r.main[0];
  }
  renderCurrent();
}
function renderCurrent() {
  const u = selectedUnit();
  const ev = currentBuild(u);
  $('current').innerHTML = `<table><tr><th></th>${statsHeader()}<th>Sets</th></tr>
    <tr><td>${t('base')}</td>${statsRow(u.base)}<td></td></tr>
    <tr><td>${t('currentWorn')(ev.worn.length)}</td>${statsRow(ev.stats)}<td>${ev.sets.join(', ')}</td></tr></table>`;
  for (const s of SW.STATS) $('cur_' + s).textContent = ev.stats[s];
}

$('run').onclick = () => {
  const u = selectedUnit();
  const project = $('project').checked, minLevel = +$('minLevel').value, equipped = $('equipped').checked;
  const runes = data.runes.filter((r) => (r.owner === null || r.owner === u.id || equipped) && r.level >= minLevel);
  for (const r of runes) r.vec = SW.runeVec(r, project);
  const mainStats = {};
  for (const slot of [2, 4, 6]) mainStats[slot] = [...$('main' + slot).selectedOptions].map((o) => +o.value);
  const weights = {}, mins = {};
  for (const s of SW.STATS) {
    weights[s] = +$('w_' + s).value;
    if ($('m_' + s).value !== '') mins[s] = $('m_' + s).value = Math.min(Math.max(0, +$('m_' + s).value || 0), MIN_MAX[s]);
  }
  const sets = [...document.querySelectorAll('.set')].map((x) => x.value).filter(Boolean).map(Number);

  // A new click while a search runs cancels it.
  if (worker) worker.terminate();
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  lastRun = null; $('results').innerHTML = '';
  status = () => t('running'); $('status').innerHTML = status();
  worker.onmessage = ({ data: msg }) => {
    worker.terminate(); worker = null;
    if (msg.error) {
      status = () => `<span class="err">${esc(t(msg.error) || msg.error)}</span>`;
    } else {
      status = () => esc(t('done')(Math.round(msg.ms), msg.res.stats.nodes, msg.res.stats.candidates.join(' / ')));
      lastRun = { u, results: msg.res.results, weights };
      showResults(u, msg.res.results, weights);
    }
    $('status').innerHTML = status();
  };
  worker.postMessage({ base: u.base, extra: u.extra, runes, mainStats, sets, weights, mins, topK: +$('topK').value || 10 });
};
let worker = null;

// "(+12)" in green / "(-5)" in red, nothing when unchanged
function delta(d, digits = 0) {
  const x = +d.toFixed(digits);
  return x ? ` <span class="${x > 0 ? 'up' : 'down'}">(${x > 0 ? '+' : ''}${x.toFixed(digits)})</span>` : '';
}

function showResults(u, results, weights) {
  if (!results.length) { $('results').innerHTML = `<p>${t('noResult')}</p>`; return; }
  const owner = (r) => r.owner === null ? t('inventory') : r.owner === u.id ? t('onThisMonster') : t('onOther')(esc(unitName(data.unitById.get(r.owner))));
  const cur = currentBuild(u).stats, curScore = SW.score(u.base, weights, cur);
  $('results').innerHTML = `<p>${t('currentScore')} <b>${curScore.toFixed(2)}</b></p>` + results.map((b, i) => `<div class="build">
    <h3>#${i + 1} — score ${b.score.toFixed(2)}${delta(b.score - curScore, 2)} — ${b.sets.join(' + ') || t('noSet')}${b.wildcard ? ` (Intangible → ${SW.SETS[b.wildcard].name})` : ''}</h3>
    <table><tr><th></th>${statsHeader()}</tr>
      <tr><td><b>${t('newRow')}</b></td>${SW.STATS.map((s) => `<td class="num"><b>${b.stats[s]}</b>${delta(b.stats[s] - cur[s])}</td>`).join('')}</tr>
      <tr class="muted"><td>${t('current')}</td>${statsRow(cur)}</tr></table>
    <table>${b.runes.map((r) => `<tr><td>Slot ${r.slot}</td><td>${esc(describeRune(r))}</td><td class="muted">${owner(r)}</td></tr>`).join('')}</table></div>`).join('');
}
