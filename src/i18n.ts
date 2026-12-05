// UI texts in French and English. Set names stay in English in both (what the community uses).
const fr = {
    privacy: "Tout tourne dans ton navigateur : le fichier n'est envoyé nulle part.",
    fileLabel: 'Export SW Exporter (.json) :',
    monster: 'Monstre',
    searchMonster: 'Rechercher un monstre…',
    runesUsable: 'Runes utilisables',
    equipped: "Inclure les runes équipées sur d'autres monstres",
    project: 'Compter la stat principale à +15 (runes pas encore montées)',
    minLevel: 'Niveau minimum',
    topK: 'Nombre de résultats',
    setsWanted: 'Sets demandés',
    mainStat: 'Stat principale (Ctrl+clic pour en choisir plusieurs, rien = toutes)',
    objective: 'Objectif',
    scoreHelp: `Comment le score est calculé : pour chaque stat avec un poids, on compte combien de « jets max » de sous-stat 6★ le build ajoute par rapport aux stats de base du monstre, puis on multiplie par le poids et on additionne.<br>
      Un jet max vaut : 8 % de la stat de base pour PV/ATK/DEF, 6 VIT, 6 taux crit, 7 dégâts crit, 8 RES, 8 PRÉ.<br>
      Exemple, poids VIT = 1 et dégâts crit = 2 : +60 VIT = 10 points, +70 dégâts crit = 10 jets × 2 = 20 points, score 30.<br>
      Le score n'est donc <b>pas sur 100</b> : il sert à comparer les builds entre eux (et avec le build actuel, affiché dans les résultats). Le taux crit, la RES et la PRÉ ne rapportent plus rien au-delà de 100. Le minimum, lui, élimine les builds en dessous sans changer le score.`,
    thStat: 'Stat', thWeight: 'Poids (0 = ignorée)', thMin: 'Minimum (vide = aucun)', thCurrent: 'Actuel',
    run: 'Optimiser',
    running: 'Calcul… (cliquer à nouveau relance)',
    done: (ms: number, nodes: number, cands: string) => `${ms} ms, ${nodes} combinaisons partielles explorées, runes candidates par slot : ${cands}`,
    unreadable: 'Fichier illisible : ',
    noWeight: 'Choisis au moins une stat à optimiser (poids > 0).',
    tooManyPieces: 'Trop de pièces de set demandées (plus de 6).',
    noResult: 'Aucun build ne respecte ces contraintes.',
    currentScore: 'Score du build actuel :',
    noSet: 'aucun set',
    base: 'Base', current: 'Actuel', newRow: 'Nouveau',
    currentWorn: (n: number) => `Actuel (${n} runes + artefacts)`,
    level: 'niv.',
    inventory: 'inventaire', onThisMonster: 'déjà sur ce monstre', onOther: (name: string) => `sur ${name}`,
    innate: 'inné',
    gemmed: 'gemme',
    grind: 'meule',
    stats: { hp: 'PV', atk: 'ATK', def: 'DEF', spd: 'VIT', cr: 'Taux crit', cd: 'Dgt crit', res: 'RES', acc: 'PRÉ' },
    eff: { 1: 'PV', 2: 'PV%', 3: 'ATK', 4: 'ATK%', 5: 'DEF', 6: 'DEF%', 8: 'VIT', 9: 'Taux crit', 10: 'Dgt crit', 11: 'RES', 12: 'PRÉ' },
    attrs: { 1: 'Eau', 2: 'Feu', 3: 'Vent', 4: 'Lumière', 5: 'Ténèbres' },
    unknownMonster: 'Monstre',
    tabOptimize: 'Optimiser un monstre', tabImprove: 'Améliorer mes monstres',
    improveHelp: "Pour chaque monstre qui porte 6 runes : on garde ses sets et ses stats principales 2/4/6, et on cherche dans l'inventaire (runes non équipées, stat principale comptée à +15, substats telles qu'elles sont aujourd'hui) un build au moins aussi bon sur chaque stat où il a investi, et meilleur au total. Les poids sont déduits de son build actuel. Attention : une même rune peut être proposée à plusieurs monstres.",
    improveRun: 'Analyser tous les monstres',
    impRunes: "Runes de l'inventaire", impGems: 'Gemmes', impGrinds: 'Meules',
    improveProgress: (done: number, total: number, found: number) => `${done} / ${total} monstres analysés, ${found} améliorables`,
    improveNone: "Aucune amélioration trouvée avec l'inventaire actuel.",
    gain: 'gain',
    gem: 'Gemme :', grindHint: 'Meule :',
    gemTitle: 'Gemmes et meules conseillées sur les runes portées',
    before: 'Avant', after: 'Après',
    notMaxed: (n: number) => `⚠ Attention : ${n} rune${n > 1 ? 's' : ''} équipée${n > 1 ? 's' : ''} pas en +15. Monte-les avant de comparer, sinon les stats sont sous-estimées.`,
    gemHelp: "Seulement avec les gemmes et meules que tu possèdes (même set que la rune, anciennes sur runes anciennes), comptées à leur valeur max. Meilleure gemme par rune, selon le profil déduit du build (ex. VIT/PV/DEF → gemmes défensives). Une seule gemme par rune : si elle en a déjà une, seule cette sous-stat peut changer. La sous-stat remplacée perd sa meule. Meule sur la meilleure sous-stat PV/ATQ/DEF/VIT : elle remplace la meule actuelle si elle est plus forte. Gemme et meule sont proposées chacune de leur côté ; si elles visent la même sous-stat, choisis l'une ou l'autre. Gain en jets max, comme le score.",
};
const en: typeof fr = {
    privacy: 'Everything runs in your browser: the file is never sent anywhere.',
    fileLabel: 'SW Exporter export (.json):',
    monster: 'Monster',
    searchMonster: 'Search a monster…',
    runesUsable: 'Usable runes',
    equipped: 'Include runes equipped on other monsters',
    project: 'Count the main stat at +15 (runes not upgraded yet)',
    minLevel: 'Minimum level',
    topK: 'Number of results',
    setsWanted: 'Required sets',
    mainStat: 'Main stat (Ctrl+click to pick several, none = all)',
    objective: 'Goal',
    scoreHelp: `How the score works: for each stat with a weight, we count how many 6★ max substat "rolls" the build adds over the monster's base stats, multiply by the weight and add them up.<br>
      One max roll is: 8% of the base stat for HP/ATK/DEF, 6 SPD, 6 CRI Rate, 7 CRI Dmg, 8 RES, 8 ACC.<br>
      Example, weight SPD = 1 and CRI Dmg = 2: +60 SPD = 10 points, +70 CRI Dmg = 10 rolls × 2 = 20 points, score 30.<br>
      So the score is <b>not out of 100</b>: it compares builds with each other (and with the current build, shown in the results). CRI Rate, RES and ACC stop counting above 100. A minimum removes the builds below it without changing the score.`,
    thStat: 'Stat', thWeight: 'Weight (0 = ignored)', thMin: 'Minimum (empty = none)', thCurrent: 'Current',
    run: 'Optimize',
    running: 'Computing… (click again to restart)',
    done: (ms, nodes, cands) => `${ms} ms, ${nodes} partial combinations explored, candidate runes per slot: ${cands}`,
    unreadable: 'Unreadable file: ',
    noWeight: 'Pick at least one stat to optimize (weight > 0).',
    tooManyPieces: 'Too many set pieces required (more than 6).',
    noResult: 'No build meets these constraints.',
    currentScore: 'Current build score:',
    noSet: 'no set',
    base: 'Base', current: 'Current', newRow: 'New',
    currentWorn: (n) => `Current (${n} runes + artifacts)`,
    level: 'lv.',
    inventory: 'inventory', onThisMonster: 'already on this monster', onOther: (name) => `on ${name}`,
    innate: 'innate',
    gemmed: 'gem',
    grind: 'grind',
    stats: { hp: 'HP', atk: 'ATK', def: 'DEF', spd: 'SPD', cr: 'CRI Rate', cd: 'CRI Dmg', res: 'RES', acc: 'ACC' },
    eff: { 1: 'HP', 2: 'HP%', 3: 'ATK', 4: 'ATK%', 5: 'DEF', 6: 'DEF%', 8: 'SPD', 9: 'CRI Rate', 10: 'CRI Dmg', 11: 'RES', 12: 'ACC' },
    attrs: { 1: 'Water', 2: 'Fire', 3: 'Wind', 4: 'Light', 5: 'Dark' },
    unknownMonster: 'Monster',
    tabOptimize: 'Optimize a monster', tabImprove: 'Improve my monsters',
    improveHelp: 'For each monster wearing 6 runes: we keep its sets and its slot 2/4/6 main stats, and look in the inventory (unequipped runes, main stat counted at +15, substats as they are today) for a build at least as good on every stat it invested in, and better overall. Weights come from its current build. Note: the same rune can be suggested for several monsters.',
    improveRun: 'Analyze all monsters',
    impRunes: 'Inventory runes', impGems: 'Gems', impGrinds: 'Grindstones',
    improveProgress: (done, total, found) => `${done} / ${total} monsters analyzed, ${found} can be improved`,
    improveNone: 'No improvement found with the current inventory.',
    gain: 'gain',
    gem: 'Gem:', grindHint: 'Grind:',
    gemTitle: 'Suggested gems and grindstones on worn runes',
    before: 'Before', after: 'After',
    notMaxed: (n) => `⚠ Warning: ${n} equipped rune${n > 1 ? 's are' : ' is'} not +15. Upgrade ${n > 1 ? 'them' : 'it'} before comparing, otherwise stats are underestimated.`,
    gemHelp: 'Only with the gems and grindstones you own (same set as the rune, ancient ones on ancient runes), counted at their max value. Best gem per rune, from the profile inferred from the build (e.g. SPD/HP/DEF → defensive gems). One gem per rune: if it already has one, only that substat can change. The replaced substat loses its grind. Grindstone on the best HP/ATK/DEF/SPD substat: it replaces the current grind if stronger. Gem and grind are suggested separately; if they target the same substat, pick one. Gain in max rolls, like the score.',
};
export type Lang = 'fr' | 'en';
export type TextKey = keyof typeof fr;
const TEXT: Record<Lang, typeof fr> = { fr, en };

let lang: Lang = (localStorage.getItem('lang') as Lang) || (navigator.language.startsWith('fr') ? 'fr' : 'en');

export const getLang = () => lang;
export const t = <K extends TextKey>(key: K) => TEXT[lang][key];

export function setLang(l: Lang) {
  lang = l;
  localStorage.setItem('lang', l);
  document.documentElement.lang = l;
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) el.innerHTML = t(el.dataset.i18n as TextKey) as string;
  for (const b of document.querySelectorAll<HTMLElement>('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === l));
}
