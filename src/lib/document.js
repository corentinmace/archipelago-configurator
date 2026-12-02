// Chargement d'un fichier YAML Archipelago (potentiellement multi-documents) et export.
import YAML from 'yaml';
import { readGameSection, buildOption, isNumericKey } from './options.js';

const PARSE_OPTS = { keepSourceTokens: false, uniqueKeys: false };

/** Liste des jeux d'un document : `game` peut être une chaîne ou une carte pondérée. */
function gamesOf(js) {
  if (typeof js.game === 'string') return [{ name: js.game, weight: 1 }];
  if (js.game && typeof js.game === 'object') {
    return Object.entries(js.game).map(([name, weight]) => ({ name, weight: Number(weight) || 0 }));
  }
  return [];
}

// Tout vient du fichier déposé : ses commentaires décrivent les options, et ses valeurs
// d'origine servent de référence (badge « changed », bouton « Reset »).
function buildGame(doc, name) {
  const options = readGameSection(doc.get(name, true)).map((o) => buildOption(o.key, o, o));
  return { name, inFile: YAML.isMap(doc.get(name, true)), options };
}

export async function loadPlayers(text, fileName = 'config.yaml') {
  const docs = YAML.parseAllDocuments(text.replace(/^﻿/, ''), PARSE_OPTS);
  if (!Array.isArray(docs)) throw new Error('Empty or unreadable YAML file');
  const players = [];
  for (const doc of docs) {
    if (doc.errors.length) throw new Error(doc.errors[0].message);
    const js = doc.toJS() || {};
    if (!js || typeof js !== 'object') continue;
    const games = gamesOf(js);
    if (!games.length) throw new Error('No "game" field found: this does not look like an Archipelago config.');
    const player = {
      doc,
      fileName,
      name: js.name == null ? '' : String(js.name),
      description: js.description == null ? '' : String(js.description),
      games,
      gameSections: [],
      extras: Object.keys(js).filter((k) => !['name', 'description', 'game', 'requires'].includes(k) && !games.some((g) => g.name === k)),
    };
    for (const g of games) player.gameSections.push(buildGame(doc, g.name));
    players.push(player);
  }
  if (!players.length) throw new Error('No player found in this file.');
  return players;
}

// ---------- Export ----------

const yamlKey = (k) => (isNumericKey(k) ? Number(k) : k);

function findPair(map, key) {
  return map.items.find((p) => String(YAML.isScalar(p.key) ? p.key.value : p.key) === String(key));
}

/** Met à jour une carte de poids en place pour conserver les commentaires. */
function writeWeights(doc, node, weights) {
  const remaining = new Map(Object.entries(weights));
  node.items = node.items.filter((p) => {
    const k = String(p.key.value);
    if (!remaining.has(k)) return false;
    if (YAML.isScalar(p.value)) p.value.value = remaining.get(k);
    else p.value = doc.createNode(remaining.get(k));
    remaining.delete(k);
    return true;
  });
  // Nouvelles valeurs numériques en tête (comme dans les fichiers générés par Archipelago), le reste à la fin.
  for (const [k, w] of remaining) {
    const pair = doc.createPair(yamlKey(k), w);
    if (isNumericKey(k)) node.items.unshift(pair);
    else node.items.push(pair);
  }
}

function writeOption(doc, gameMap, opt) {
  const pair = findPair(gameMap, opt.key);
  const isWeights = ['choice', 'toggle', 'range'].includes(opt.kind);
  if (pair && isWeights && YAML.isMap(pair.value)) {
    writeWeights(doc, pair.value, opt.value);
    return;
  }
  const value = isWeights
    ? Object.fromEntries(Object.entries(opt.value).map(([k, w]) => [k, w]))
    : opt.value;
  const node = doc.createNode(value);
  if (isWeights && YAML.isMap(node)) for (const p of node.items) p.key = doc.createNode(yamlKey(String(p.key.value)));
  if (YAML.isSeq(node) && node.items.every((i) => YAML.isScalar(i))) node.flow = true;
  if (YAML.isMap(node) && !node.items.length) node.flow = true;
  if (pair) {
    node.commentBefore = pair.value?.commentBefore;
    node.comment = pair.value?.comment;
    pair.value = node;
  } else {
    const p = doc.createPair(opt.key, node);
    p.key.spaceBefore = true;
    gameMap.items.push(p);
  }
}

function setScalar(doc, key, value) {
  const node = doc.get(key, true);
  if (YAML.isScalar(node)) node.value = value;
  else doc.set(key, value);
}

/** Produit le texte YAML final à partir des joueurs (modifie les documents en place). */
export function exportPlayers(players) {
  return players
    .map((p, i) => {
      const { doc } = p;
      setScalar(doc, 'name', p.name);
      if (p.description || doc.has('description')) setScalar(doc, 'description', p.description);
      if (p.games.length > 1) {
        const gnode = doc.get('game', true);
        const weights = Object.fromEntries(p.games.map((g) => [g.name, g.weight]));
        if (YAML.isMap(gnode)) writeWeights(doc, gnode, weights);
        else doc.set('game', weights);
      }
      for (const section of p.gameSections) {
        let gameMap = doc.get(section.name, true);
        if (!YAML.isMap(gameMap)) {
          gameMap = doc.createNode({});
          doc.set(section.name, gameMap);
        }
        for (const opt of section.options) {
          // Seules les options touchées dans l'interface sont réécrites : le reste du fichier reste intact.
          if (opt.dirty) writeOption(doc, gameMap, opt);
        }
      }
      const out = doc.toString({ lineWidth: 0 });
      return i > 0 && !out.startsWith('---') ? `---\n${out}` : out;
    })
    .join('\n');
}
