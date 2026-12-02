// Transforme une section de jeu (YAML) en une liste d'options typées, lisibles par l'interface.
import YAML from 'yaml';

const RANDOM_RE = /^random(-low|-high|-middle)?$|^random-range-(?:(low|high|middle)-)?(-?\d+)-(-?\d+)$/;
// Clés d'un choix pondéré « classique » (snake_case) ; les autres dictionnaires numériques sont des compteurs.
const CHOICE_KEY_RE = /^[a-z0-9_\-]+$/;

export const isRandomKey = (k) => RANDOM_RE.test(String(k));
export const isNumericKey = (k) => /^-?\d+$/.test(String(k));

export function randomLabel(key) {
  const m = String(key).match(RANDOM_RE);
  if (!m) return null;
  const bias = { low: 'leaning low', high: 'leaning high', middle: 'leaning middle' };
  if (m[3] !== undefined) {
    const b = m[2] ? ` (${bias[m[2]]})` : '';
    return `Random between ${m[3]} and ${m[4]}${b}`;
  }
  return m[1] ? `Random (${bias[m[1].slice(1)]})` : 'Random';
}

export function humanize(key) {
  const s = String(key)
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// Retire le « # » commun aux commentaires extraits par la lib yaml (elle garde l'espace initial).
const cleanComment = (c) => (c || '').split('\n').map((l) => l.replace(/^ /, '')).join('\n');

const SECTION_RE = /#{3,}\s*\n\s*(.+?)\s*#*\s*\n\s*#{3,}/;
const sectionName = (c) => c && c.match(SECTION_RE)?.[1].replace(/#+$/, '').trim();

/**
 * Analyse le texte de description d'une option :
 * bornes min/max, clés valides, aide par valeur (« Nom: explication »), reste = description générale.
 */
function parseDescription(text, valueKeys) {
  const info = { min: undefined, max: undefined, validKeys: undefined, help: {}, labels: {} };
  const lines = text.split('\n');
  const kept = [];
  const byNorm = new Map(valueKeys.map((k) => [norm(k), k]));
  let current = null;

  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^Minimum value is (-?\d+)/))) { info.min = +m[1]; current = null; continue; }
    if ((m = line.match(/^Maximum value is (-?\d+)/))) { info.max = +m[1]; current = null; continue; }
    if (/^You can define additional values between/.test(line)) { current = null; continue; }
    if ((m = line.match(/^Valid (?:Keys|keys|values|Values):\s*(.+)$/))) {
      info.validKeys = m[1].split(',').map((s) => s.trim()).filter(Boolean);
      current = null; continue;
    }
    m = line.match(/^\s*(?:[-*]\s*)?\*{0,2}([^:*]{1,48}?)\*{0,2}\s*:\*{0,2}\s+(.+)$/);
    const key = m ? byNorm.get(norm(m[1])) : undefined;
    if (key !== undefined) {
      info.labels[key] = m[1].trim();
      info.help[key] = m[2].trim();
      current = key;
      continue;
    }
    if (current && line.trim() && !/^\s*$/.test(line)) {
      info.help[current] += ' ' + line.trim();
      continue;
    }
    current = null;
    kept.push(line);
  }
  info.description = kept.join('\n').replace(/^\s*\n+|\n\s*$/g, '').replace(/\n{3,}/g, '\n\n');
  return info;
}

/** Normalise une valeur venant du fichier (scalaire autorisé par Archipelago) en carte de poids. */
function toWeights(value) {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return { ...value };
  return { [String(value)]: 50 };
}

function inferKind(value, info, key) {
  // Plando et item links : listes d'objets structurés, édités en YAML brut.
  if (/^plando_|^item_links$/.test(key) || /Format is:/.test(info.rawDescription)) return 'complex';
  if (Array.isArray(value)) return value.some((v) => v && typeof v === 'object') ? 'complex' : 'set';
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    const vals = Object.values(value);
    if (!keys.length) return /\{.*:.*\}/.test(info.rawDescription) || /amount|Example/.test(info.rawDescription) ? 'counter' : 'complex';
    if (!vals.every((v) => typeof v === 'number')) return 'complex';
    if (keys.length === 2 && keys.every((k) => k === 'true' || k === 'false')) return 'toggle';
    if (keys.some((k) => /^random-range-/.test(k)) || info.min !== undefined) return 'range';
    if (keys.every((k) => CHOICE_KEY_RE.test(k))) return 'choice';
    // Choix aux clés libres (ex. « EMERALD SECRET: 50 ») : une seule valeur à 50, les autres à 0.
    if (vals.filter((v) => v !== 0).length === 1 && vals.includes(50) && !/^start_inventory/.test(key)) return 'choice';
    return 'counter';
  }
  return 'complex';
}

/**
 * Lit la carte YAML d'un jeu (nœud YAMLMap) et renvoie les métadonnées de chaque option,
 * groupées par section (# Game Options #, etc.).
 */
export function readGameSection(gameNode) {
  const options = [];
  if (!YAML.isMap(gameNode)) return options;
  let group = sectionName(gameNode.commentBefore) || 'Options';
  for (const pair of gameNode.items) {
    const key = String(YAML.isScalar(pair.key) ? pair.key.value : pair.key);
    group = sectionName(pair.key?.commentBefore) || group;
    const node = pair.value;
    const value = node && typeof node.toJSON === 'function' ? node.toJSON() : node;
    const rawDescription = cleanComment(node?.commentBefore);
    const inline = {};
    if (YAML.isMap(node)) {
      for (const p of node.items) if (p.value?.comment) inline[String(p.key.value)] = p.value.comment.trim();
    }
    const valueKeys = value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
    const info = parseDescription(rawDescription, valueKeys.concat(Array.isArray(value) ? value.map(String) : []));
    info.rawDescription = rawDescription;
    options.push({ key, group, value, inline, ...info });
  }
  return options;
}

/**
 * Construit le modèle d'option utilisé par l'UI à partir de la référence (valeur d'origine du fichier)
 * et le fichier de l'utilisateur (valeur courante).
 */
export function buildOption(key, tpl, file) {
  const meta = tpl || file;
  const defaultValue = tpl ? tpl.value : undefined;
  const hasFileValue = file !== undefined;
  const rawValue = hasFileValue ? file.value : defaultValue;
  const shapeSource = defaultValue !== undefined ? defaultValue : rawValue;
  // Fichier abrégé (`death_link: true`, `golden_feathers: 12`) : le type se déduit du scalaire.
  const kind = typeof shapeSource === 'boolean' ? 'toggle'
    : typeof shapeSource === 'number' && Number.isInteger(shapeSource) ? 'range'
      : inferKind(shapeSource && typeof shapeSource !== 'object' ? toWeights(shapeSource) : shapeSource, meta, key);

  const opt = {
    key,
    label: humanize(key),
    group: meta.group,
    description: meta.description,
    help: { ...(file?.help || {}), ...(tpl?.help || {}) },
    labels: { ...(file?.labels || {}), ...(tpl?.labels || {}) },
    inline: { ...(file?.inline || {}), ...(tpl?.inline || {}) },
    kind,
    inFile: hasFileValue,
    defaultValue: defaultValue === undefined ? undefined : structuredClone(defaultValue),
  };

  if (kind === 'choice' || kind === 'toggle' || kind === 'range') {
    opt.value = toWeights(rawValue);
    opt.defaultValue = defaultValue === undefined ? undefined : toWeights(defaultValue);
    // Liste des valeurs connues : celles du fichier d'origine puis celles ajoutées par l'utilisateur.
    const known = new Set([...Object.keys(opt.defaultValue || {}), ...Object.keys(opt.value)]);
    opt.choices = [...known];
    // Choix acceptant une valeur libre (texte) : clés non snake_case ou une seule valeur proposée.
    opt.freeText = kind === 'choice' && (opt.choices.filter((k) => !isRandomKey(k)).length <= 1 || !opt.choices.every((k) => CHOICE_KEY_RE.test(k)));
    if (kind === 'toggle') {
      for (const [k, v] of Object.entries(opt.value)) {
        if (k === 'on' || k === 'yes') { delete opt.value[k]; opt.value.true = (opt.value.true || 0) + v; }
        if (k === 'off' || k === 'no') { delete opt.value[k]; opt.value.false = (opt.value.false || 0) + v; }
      }
      opt.choices = ['false', 'true'];
    }
    if (kind === 'range') {
      const rr = opt.choices.map((k) => k.match(/^random-range-(?:\w+-)?(-?\d+)-(-?\d+)$/)).find(Boolean);
      opt.min = meta.min ?? (rr ? +rr[1] : 0);
      // Sans bornes connues, on laisse de la marge au-dessus des valeurs présentes.
      const biggest = Math.max(0, ...opt.choices.filter(isNumericKey).map(Number));
      opt.max = meta.max ?? (rr ? +rr[2] : Math.max(100, biggest * 2));
      // Alias nommés (« normal: 50 # equivalent to 50 »).
      opt.aliases = {};
      for (const k of opt.choices) {
        const m = opt.inline[k]?.match(/equivalent to (-?\d+)/);
        if (m) opt.aliases[k] = +m[1];
      }
    }
  } else if (kind === 'set') {
    opt.value = Array.isArray(rawValue) ? [...rawValue] : rawValue == null ? [] : [rawValue];
    const known = new Set([...(meta.validKeys || []), ...(Array.isArray(defaultValue) ? defaultValue : [])]);
    opt.known = [...known].map(String);
  } else if (kind === 'counter') {
    opt.value = rawValue && typeof rawValue === 'object' ? { ...rawValue } : {};
    opt.known = Object.keys(defaultValue || {});
  } else {
    opt.value = rawValue === undefined ? null : structuredClone(rawValue);
  }
  return opt;
}

/** Mode d'affichage par défaut : « simple » si une seule valeur a un poids non nul. */
export function isSimple(opt) {
  if (!['choice', 'toggle', 'range'].includes(opt.kind)) return true;
  return Object.values(opt.value).filter((w) => w > 0).length <= 1;
}

/** Valeur choisie en mode simple. */
export function selected(opt) {
  const e = Object.entries(opt.value).find(([, w]) => w > 0);
  return e ? e[0] : undefined;
}

/** Remplace les poids pour ne garder qu'une seule valeur, en conservant les autres clés connues à 0. */
export function selectOnly(opt, key) {
  const next = {};
  for (const k of opt.choices) if (!(opt.kind === 'range' && isNumericKey(k) && k !== String(key))) next[k] = 0;
  next[String(key)] = 50;
  if (!opt.choices.includes(String(key))) opt.choices.unshift(String(key));
  opt.value = next;
}

export function sameValue(a, b) {
  return JSON.stringify(sortDeep(a)) === JSON.stringify(sortDeep(b));
}
function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep(v[k])]).filter(([, x]) => x !== 0));
  }
  return v;
}

export function isModified(opt) {
  if (opt.defaultValue === undefined) return false;
  return !sameValue(opt.value, opt.defaultValue);
}

/** Libellé lisible d'une valeur de choix. */
export function choiceLabel(opt, key) {
  if (opt.kind === 'toggle') return key === 'true' ? 'On' : 'Off';
  // Descriptions often repeat the raw key (« triforce_door: … ») : on l'humanise aussi.
  const label = opt.labels[key];
  const text = randomLabel(key) || (label && !label.includes('_') ? label : null) || (isNumericKey(key) ? String(key) : humanize(key));
  return text.charAt(0).toUpperCase() + text.slice(1);
}
