// Reusable UI pieces: images, icon dropdown, in-game rune layout with its tooltip, cards. Each returns HTML or wires DOM.
import * as SW from './engine.ts';
import type { Rune, Unit, Stat } from './engine.ts';
import { MONSTER_NAMES } from './names.ts';
import { MONSTER_ICONS } from './icons.ts';
import { t } from './i18n.ts';

export const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
export const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function unitName(u: Unit) {
  const id = u.masterId;
  if (MONSTER_NAMES[id]) return MONSTER_NAMES[id];
  const fam = MONSTER_NAMES[String(id).slice(0, 3)];
  return fam ? `${fam} (${t('attrs')[String(id).slice(-1) as '1']})` : `${t('unknownMonster')} ${id}`;
}

// Images hotlinked from swarfarm.com (not bundled).
const IMG = 'https://swarfarm.com/static/herders/images/';
export const unitIcon = (u: Unit, size = 32) => MONSTER_ICONS[u.masterId] ? `<img class="icon" src="${IMG}monsters/unit_icon_${MONSTER_ICONS[u.masterId]}.png" width="${size}" height="${size}" alt="" loading="lazy">` : '';
export const setIcon = (name: string) => `<img class="icon" src="${IMG}runes/${name.toLowerCase()}.png" width="20" height="20" alt="" loading="lazy">`;
export const setsHtml = (names: string[]) => names.map((n) => setIcon(n) + esc(n)).join(' ');

// Native <select> options can't show images: a button + popup list mirrors the select, which stays hidden
// and remains the source of truth (code keeps reading/setting sel.value; call syncPickers() after setting it).
const pickers: (() => void)[] = [];
export const syncPickers = () => pickers.forEach((f) => f());
export function iconSelect(sel: HTMLSelectElement, icon: (value: string) => string) {
  const wrap = document.createElement('span'), btn = document.createElement('button'), list = document.createElement('div');
  wrap.className = 'picker'; btn.type = 'button'; btn.className = 'picker-btn'; btn.setAttribute('aria-haspopup', 'listbox');
  list.className = 'picker-list'; list.setAttribute('role', 'listbox'); list.hidden = true;
  sel.hidden = true; sel.after(wrap); wrap.append(btn, list);
  const label = (o: HTMLOptionElement) => icon(o.value) + esc(o.textContent);
  const sync = () => { const o = sel.selectedOptions[0]; btn.innerHTML = o ? label(o) : '&nbsp;'; };
  const open = () => {
    list.innerHTML = [...sel.options].filter((o) => !o.hidden)
      .map((o) => `<button type="button" role="option" data-v="${esc(o.value)}" aria-selected="${o.selected}">${label(o)}</button>`).join('');
    list.hidden = !list.children.length;
    list.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  };
  btn.onclick = () => list.hidden ? open() : (list.hidden = true);
  list.onclick = (e) => {
    const d = (e.target as HTMLElement).closest<HTMLElement>('[data-v]');
    if (!d) return;
    sel.value = d.dataset.v!; list.hidden = true; sync(); btn.focus();
    sel.dispatchEvent(new Event('change'));
  };
  wrap.onkeydown = (e) => { if (e.key === 'Escape') { list.hidden = true; btn.focus(); } };
  document.addEventListener('click', (e) => { if (!wrap.contains(e.target as Node)) list.hidden = true; });
  pickers.push(sync); sync();
  return { open, close: () => { list.hidden = true; } };
}

const fx = ([type, v, , g]: number[]) => `${t('eff')[type as 1]}+${v}${g ? `(+${g})` : ''}`;
// In-game rune screen: slot 1 on top, then clockwise around the monster. Hover a rune for its stats.
const SLOT_POS = [1, 2, 3, 4, 5, 6].map((slot) => {
  const a = (slot - 1) * Math.PI / 3 - Math.PI / 2;
  return `left:${50 + 37 * Math.cos(a)}%;top:${50 + 37 * Math.sin(a)}%`;
});
// Tooltip shown on hover/focus: set, main stat, innate, substats, then any extra lines (owner, gem).
// Small colored icon per stat (inline SVG, 24×24 paths), shown next to every stat name.
const STAT_ICON: Record<Stat, [string, string]> = {
  hp: ['#e03131', 'M12 21s-7-4.5-9.5-9A5 5 0 0 1 12 6a5 5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z'],
  atk: ['#f76707', 'M14.5 3H21v6.5L11 19.5l-1.5-1.5-3 3L4 18.5l3-3L5.5 14z'],
  def: ['#1c7ed6', 'M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z'],
  spd: ['#2b8a3e', 'M13 2L4 14h7l-1 8 9-12h-7z'],
  cr: ['#c2255c', 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20zm0 4a6 6 0 1 1 0 12a6 6 0 1 1 0-12zm0 3a3 3 0 1 0 0 6a3 3 0 1 0 0-6z'],
  cd: ['#e8590c', 'M12 2l2.5 6.5L21 7l-4 5 4 5-6.5-1.5L12 22l-2.5-6.5L3 17l4-5-4-5 6.5 1.5z'],
  res: ['#7048e8', 'M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5zm-1 6v3H8v2h3v3h2v-3h3v-2h-3V8z'],
  acc: ['#0c8599', 'M12 5C6 5 2 12 2 12s4 7 10 7 10-7 10-7-4-7-10-7zm0 3a4 4 0 1 1 0 8a4 4 0 1 1 0-8z'],
};
export const statIcon = (s: Stat) => `<svg class="stat-icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="${STAT_ICON[s][0]}" fill-rule="evenodd" d="${STAT_ICON[s][1]}"/></svg>`;
export const statLabel = (s: Stat) => statIcon(s) + esc(t('stats')[s]);
// Rune effect type → stat (1 HP, 2 HP%, 3 ATK, 4 ATK%, 5 DEF, 6 DEF%, 8 SPD, 9 CR, 10 CD, 11 RES, 12 ACC)
const EFF_STAT: Record<number, Stat> = { 1: 'hp', 2: 'hp', 3: 'atk', 4: 'atk', 5: 'def', 6: 'def', 8: 'spd', 9: 'cr', 10: 'cd', 11: 'res', 12: 'acc' };

// One line per stat: name left, value right; gemmed substat and grind bonus get their own badges.
const row = ([type, v, gem, grind]: number[], cls = '', label = '') => `<div class="tip-row ${cls}"><span>${EFF_STAT[type] ? statIcon(EFF_STAT[type]) : ''}${label}${esc(t('eff')[type as 1])}${gem ? ` <i class="badge gem">◆ ${t('gemmed')}</i>` : ''}</span>
    <span>+${v}${grind ? ` <i class="badge grind">+${grind} ${t('grind')}</i>` : ''}</span></div>`;
const runeHead = (r: Rune) => { const set = SW.SETS[r.set]; return `${set ? setIcon(set.name) + set.name : 'Set ' + r.set} ${r.stars}★${r.ancient ? ' A' : ''} +${r.level}`; };
function runeTip(r: Rune, extra: string) {
  return `<div class="tip-src"><div class="tip-head">${runeHead(r)}</div>
    ${row(r.main, 'main')}${r.prefix && r.prefix[0] ? row(r.prefix, 'muted', t('innate') + ' ') : ''}
    <div class="tip-subs">${r.subs.filter((x) => x[0]).map((x) => row(x)).join('')}</div>${extra}</div>`;
}
// Rune before → after a legend gem (or grindstone when from === to): the changed substat struck in red, the new one in green.
export function gemSwap(r: Rune, g: SW.Gem) {
  const changed = (x: number[]) => g.from === g.to ? row([x[0], x[1], x[2], g.value], 'in') : row([g.to, g.value, 1, 0], 'in');
  const subs = (after: boolean) => r.subs.map((x, i) => !x[0] ? '' : i !== g.sub ? row(x) : after ? changed(x) : row(x, 'out')).join('');
  return `<div class="swap"><div class="swap-head">Slot ${r.slot} · ${runeHead(r)} · ${esc(t('eff')[r.main[0] as 1])} +${r.main[1]}${r.prefix && r.prefix[0] ? ` <span class="muted">(${t('innate')} ${esc(t('eff')[r.prefix[0] as 1])} +${r.prefix[1]})</span>` : ''}</div>
    <div class="swap-cols"><div><b>${t('before')}</b>${subs(false)}</div><div class="swap-arrow">→</div><div><b>${t('after')}</b>${subs(true)}</div></div>
    <div class="swap-gain">${t('gain')} <span class="up">+${g.gain.toFixed(2)}</span></div></div>`;
}
export function runeLayout(u: Unit, runes: Rune[], extra: (r: Rune) => string = () => '') {
  const bySlot = new Map(runes.map((r) => [r.slot, r]));
  return `<div class="runes">${unitIcon(u, 56)}${SLOT_POS.map((pos, i) => {
    const r = bySlot.get(i + 1);
    const frame = `background-image:url(${IMG}runes/rune${i + 1}.png)`;
    if (!r) return `<div class="rune empty" style="${pos};${frame}" title="Slot ${i + 1}"></div>`;
    const set = SW.SETS[r.set];
    return `<div class="rune" style="${pos};${frame}" tabindex="0">${set ? setIcon(set.name) : ''}<span class="lvl">+${r.level}</span>${runeTip(r, extra(r))}</div>`;
  }).join('')}</div>`;
}

// A titled block (build result, gem suggestion...).
export const card = (title: string, body: string) => `<div class="build"><h3>${title}</h3>${body}</div>`;

// Rune tooltips are drawn in one element at the end of <body>, placed on hover/focus, so no rune or card can cover them.
const tip = document.body.appendChild(document.createElement('div'));
tip.className = 'tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
function showTip(e: Event) {
  const rune = (e.target as Element).closest?.('.rune'), src = rune?.querySelector('.tip-src');
  if (!rune || !src) { tip.hidden = true; return; }
  tip.innerHTML = src.innerHTML; tip.hidden = false;
  const b = rune.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(b.left, innerWidth - w - 8)) + 'px';
  tip.style.top = (b.bottom + 6 + h > innerHeight ? Math.max(8, b.top - h - 6) : b.bottom + 6) + 'px';
}
document.addEventListener('mouseover', showTip);
document.addEventListener('focusin', showTip);
const hideTip = () => { tip.hidden = true; };
document.addEventListener('focusout', hideTip);
document.addEventListener('scroll', hideTip, true);
document.documentElement.addEventListener('mouseleave', hideTip);
