import './style.css';
import * as SW from './engine.js';
import { MONSTER_NAMES } from './names.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let data = null;
const unitName = (u) => SW.monsterName(MONSTER_NAMES, u.masterId);

// Static controls
for (const sel of document.querySelectorAll('.set')) {
  sel.innerHTML = '<option value="">—</option>' + Object.entries(SW.SETS)
    .filter(([id, s]) => s.n).map(([id, s]) => `<option value="${id}">${s.name} (${s.n})</option>`).join('');
}
const MAIN_OPTIONS = { 2: [8, 4, 2, 6, 3, 1, 5], 4: [10, 9, 4, 2, 6, 3, 1, 5], 6: [4, 2, 6, 11, 12, 3, 1, 5] };
for (const slot of [2, 4, 6]) $('main' + slot).innerHTML = MAIN_OPTIONS[slot].map((t) => `<option value="${t}">${SW.EFF_NAMES[t]}</option>`).join('');
// Sensible upper limit for each minimum (anything above cannot be reached)
const MIN_MAX = { hp: 200000, atk: 10000, def: 10000, spd: 400, cr: 100, cd: 400, res: 100, acc: 100 };
for (const s of SW.STATS) {
  $('goals').insertAdjacentHTML('beforeend', `<tr id="g_${s}"><td>${SW.STAT_NAMES[s]}</td>
    <td><input type="range" id="w_${s}" min="0" max="3" step="0.5" value="0"> <output id="wv_${s}">0</output></td>
    <td><input type="number" id="m_${s}" min="0" max="${MIN_MAX[s]}" placeholder="—" style="width:7em"></td>
    <td class="num" id="cur_${s}"></td></tr>`);
  const sync = () => {
    $('wv_' + s).textContent = $('w_' + s).value;
    $('g_' + s).className = +$('w_' + s).value || $('m_' + s).value !== '' ? 'on' : '';
  };
  $('w_' + s).oninput = sync; $('m_' + s).oninput = sync;
}

$('file').onchange = async (e) => {
  try {
    data = SW.parseExport(JSON.parse(await e.target.files[0].text()));
  } catch (err) { $('current').innerHTML = ''; alert('Fichier illisible : ' + err.message); return; }
  data.unitById = new Map(data.units.map((u) => [u.id, u]));
  const units = [...data.units].sort((a, b) => b.level - a.level || b.stars - a.stars || unitName(a).localeCompare(unitName(b)));
  $('unit').innerHTML = units.map((u) => `<option value="${u.id}">${esc(unitName(u))} ${u.stars}★ niv.${u.level}</option>`).join('');
  $('main').hidden = false;
  showCurrent();
};
$('unit').onchange = showCurrent;

const selectedUnit = () => data.unitById.get(+$('unit').value);

function statsRow(st) { return SW.STATS.map((s) => `<td class="num">${st[s]}</td>`).join(''); }
const statsHeader = SW.STATS.map((s) => `<th>${SW.STAT_NAMES[s]}</th>`).join('');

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
  $('current').innerHTML = `<table><tr><th></th>${statsHeader}<th>Sets</th></tr>
    <tr><td>Base</td>${statsRow(u.base)}<td></td></tr>
    <tr><td>Actuel (${worn.length} runes + artefacts)</td>${statsRow(ev.stats)}<td>${ev.sets.join(', ')}</td></tr></table>`;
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
  $('status').textContent = 'Calcul… (cliquer à nouveau relance)'; $('results').innerHTML = '';
  worker.onmessage = ({ data: msg }) => {
    worker.terminate(); worker = null;
    if (msg.error) { $('status').innerHTML = `<span class="err">${esc(msg.error)}</span>`; return; }
    $('status').textContent = `${Math.round(msg.ms)} ms, ${msg.res.stats.nodes} combinaisons partielles explorées, runes candidates par slot : ${msg.res.stats.candidates.join(' / ')}`;
    showResults(u, msg.res.results, weights);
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
  if (!results.length) { $('results').innerHTML = '<p>Aucun build ne respecte ces contraintes.</p>'; return; }
  const owner = (r) => r.owner === null ? 'inventaire' : r.owner === u.id ? 'déjà sur ce monstre' : 'sur ' + esc(unitName(data.unitById.get(r.owner)));
  const cur = currentBuild(u).stats, curScore = SW.score(u.base, weights, cur);
  $('results').innerHTML = `<p>Score du build actuel : <b>${curScore.toFixed(2)}</b></p>` + results.map((b, i) => `<div class="build">
    <h3>#${i + 1} — score ${b.score.toFixed(2)}${delta(b.score - curScore, 2)} — ${b.sets.join(' + ') || 'aucun set'}${b.wildcard ? ` (Intangible → ${SW.SETS[b.wildcard].name})` : ''}</h3>
    <table><tr><th></th>${statsHeader}</tr>
      <tr><td><b>Nouveau</b></td>${SW.STATS.map((s) => `<td class="num"><b>${b.stats[s]}</b>${delta(b.stats[s] - cur[s])}</td>`).join('')}</tr>
      <tr class="muted"><td>Actuel</td>${statsRow(cur)}</tr></table>
    <table>${b.runes.map((r) => `<tr><td>Slot ${r.slot}</td><td>${esc(SW.describeRune(r))}</td><td class="muted">${owner(r)}</td></tr>`).join('')}</table></div>`).join('');
}
