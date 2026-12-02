import './style.css';
import { loadPlayers, exportPlayers } from './lib/document.js';
import { isModified } from './lib/options.js';
import { h, optionCard, replaceKeepFocus } from './ui.js';
import { renderWizard } from './wizard.js';
import { createPreview } from './preview.js';

const state = {
  players: [],
  active: 0,
  view: 'simple', // 'simple' = step-by-step wizard, 'advanced' = everything on one page
  step: 0,
  fileName: '',
  search: '',
  onlyModified: false,
  collapsed: new Set(['Item & Location Options']),
};

const app = document.getElementById('app');
const $ = (id) => document.getElementById(id);
let uid = 0;

// ---------- Chargement ----------

async function openText(text, fileName) {
  try {
    const players = await loadPlayers(text, fileName);
    for (const p of players) for (const s of p.gameSections) for (const o of s.options) o.uid = ++uid;
    Object.assign(state, { players, active: 0, step: 0, fileName, search: '' });
    $('view-switch').hidden = false;
    $('btn-export').disabled = false;
    $('btn-preview').disabled = false;
    render();
    toast(`${fileName} loaded`);
  } catch (e) {
    console.error(e);
    toast(`Could not read this file: ${e.message}`, true);
  }
}

async function openFile(file) {
  if (!file) return;
  openText(await file.text(), file.name);
}

$('btn-open').onclick = () => $('file-input').click();
$('file-input').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };

// Glisser-déposer sur toute la fenêtre.
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('drop-overlay').classList.add('is-on'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop-overlay').classList.remove('is-on'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('drop-overlay').classList.remove('is-on');
  openFile(e.dataTransfer.files[0]);
});

// ---------- Export & aperçu ----------

function exportName() {
  const p = state.players[0];
  const base = (state.players.length === 1 && p.name && !p.name.includes('{') ? p.name : state.fileName.replace(/\.ya?ml$/i, '')) || 'config';
  return `${base.replace(/[\\/:*?"<>|]/g, '_')}.yaml`;
}

function exportFile() {
  const text = exportPlayers(state.players);
  const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }));
  const a = h('a', { href: url, download: exportName() });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`${exportName()} downloaded`);
}
$('btn-export').onclick = exportFile;

// ---------- Simple / Advanced ----------

function setView(view) {
  state.view = view;
  window.scrollTo(0, 0);
  render();
}
$('view-switch').onclick = (e) => { const v = e.target.closest('button')?.dataset.view; if (v && v !== state.view) setView(v); };

const preview = $('preview');
const previewPanel = createPreview(preview, {
  onClose: () => togglePreview(false),
  onCopy: async (text) => { await navigator.clipboard.writeText(text); toast('YAML copied'); },
});

function togglePreview(open = preview.hidden) {
  preview.hidden = !open;
  document.body.classList.toggle('has-preview', open);
  refreshPreview();
}
$('btn-preview').onclick = () => togglePreview();

// Ctrl+F searches the YAML preview while it is open (the browser search is used otherwise).
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !preview.hidden) {
    e.preventDefault();
    previewPanel.focusSearch();
  }
});

let previewTimer;
function refreshPreview() {
  if (preview.hidden) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => previewPanel.update(exportPlayers(state.players)), 150);
}

// ---------- Rendu ----------

const player = () => state.players[state.active];

function matches(opt) {
  if (state.onlyModified && !isModified(opt)) return false;
  if (!state.search) return true;
  const q = state.search.toLowerCase();
  return opt.label.toLowerCase().includes(q) || opt.key.toLowerCase().includes(q) || (opt.description || '').toLowerCase().includes(q);
}

function groupsOf(section) {
  const groups = new Map();
  for (const o of section.options) {
    if (!groups.has(o.group)) groups.set(o.group, []);
    groups.get(o.group).push(o);
  }
  return groups;
}

function onOptionChange(opt, rerender) {
  if (state.view === 'simple') {
    if (rerender) keepFocus(renderSimple);
    refreshPreview();
    return;
  }
  if (rerender) {
    const el = document.querySelector(`[data-uid="${opt.uid}"]`);
    if (el) replaceKeepFocus(el, optionCard(opt, onOptionChange));
  }
  renderSidebar();
  refreshPreview();
}

function renderEmpty() {
  app.className = 'empty';
  app.replaceChildren(h('section', { class: 'hero' },
    h('div', { class: 'dropzone', onclick: () => $('file-input').click() },
      h('div', { class: 'dropzone-icon', 'aria-hidden': 'true' }, '⇩'),
      h('h1', {}, 'Drop an Archipelago config file'),
      h('p', {}, 'Drag your .yaml anywhere in the window, or click here to choose it. Every option is explained and editable, then you can export the filled-in file.'),
    ),
    h('p', { class: 'note' }, 'Everything happens in your browser: no file is uploaded.'),
  ));
}

function playerPanel(p) {
  const nameLen = p.name.length;
  return h('section', { class: 'panel' },
    state.players.length > 1 && h('div', { class: 'tabs' }, state.players.map((pl, i) => h('button', {
      type: 'button', class: i === state.active ? 'is-on' : '', onclick: () => { state.active = i; render(); },
    }, pl.name || `Player ${i + 1}`))),
    h('label', { class: 'field' },
      h('span', {}, 'Player name ', h('span', { class: 'count' + (nameLen > 16 ? ' is-bad' : '') }, `${nameLen}/16`)),
      h('input', {
        type: 'text', class: 'text', value: p.name,
        oninput: (e) => { p.name = e.target.value; e.target.previousSibling.lastChild.textContent = `${p.name.length}/16`; e.target.previousSibling.lastChild.classList.toggle('is-bad', p.name.length > 16); refreshPreview(); },
      }),
      h('small', {}, 'Your in-game name. {number} is replaced by a number when several players share the same name.'),
    ),
    h('label', { class: 'field' },
      h('span', {}, 'Description'),
      h('input', { type: 'text', class: 'text', value: p.description, oninput: (e) => { p.description = e.target.value; refreshPreview(); } }),
    ),
    h('div', { class: 'field' },
      h('span', {}, p.games.length > 1 ? 'Games (rolled according to their weight)' : 'Game'),
      p.games.length > 1
        ? p.games.map((g) => h('div', { class: 'weight-row' }, h('span', { class: 'weight-label' }, g.name),
          h('input', { type: 'number', min: 0, class: 'num', value: g.weight, onchange: (e) => { g.weight = Math.max(0, +e.target.value || 0); refreshPreview(); } })))
        : h('strong', { class: 'game-name' }, p.games[0].name),
    ),
  );
}

function renderSidebar() {
  const side = document.querySelector('.sidebar-nav');
  if (!side) return;
  const p = player();
  side.replaceChildren(...p.gameSections.flatMap((s) => [
    p.gameSections.length > 1 && h('div', { class: 'nav-game' }, s.name),
    ...[...groupsOf(s)].map(([g, opts]) => {
      const mod = opts.filter(isModified).length;
      return h('a', { href: `#grp-${s.name}-${g}`.replace(/\s+/g, '-'), class: 'nav-item' },
        h('span', {}, g),
        h('span', { class: 'nav-count' }, mod ? h('span', { class: 'badge badge-mod' }, `${mod} changed`) : null, String(opts.length)));
    }),
  ]).filter(Boolean));
}

function renderOptions() {
  const main = document.querySelector('.options');
  const p = player();
  const blocks = [];
  for (const s of p.gameSections) {
    if (!s.options.length) {
      blocks.push(h('p', { class: 'notice' }, `This file has no options for "${s.name}": Archipelago will use the game's defaults.`));
    }
    for (const [g, opts] of groupsOf(s)) {
      const visible = opts.filter(matches);
      if (!visible.length) continue;
      const collapsed = state.collapsed.has(g) && !state.search;
      blocks.push(h('section', { class: 'group', id: `grp-${s.name}-${g}`.replace(/\s+/g, '-') },
        h('button', {
          type: 'button', class: 'group-head', 'aria-expanded': String(!collapsed),
          onclick: () => { state.collapsed.has(g) ? state.collapsed.delete(g) : state.collapsed.add(g); renderOptions(); },
        }, h('h2', {}, g), h('span', { class: 'group-count' }, `${visible.length} option${visible.length > 1 ? 's' : ''}`), h('span', { class: 'chev' }, collapsed ? '▸' : '▾')),
        !collapsed && h('div', { class: 'cards' }, visible.map((o) => optionCard(o, onOptionChange))),
      ));
    }
  }
  if (p.extras.length) {
    blocks.push(h('p', { class: 'notice' }, `This file also contains: ${p.extras.join(', ')}. These sections are kept as-is on export.`));
  }
  if (!blocks.length) blocks.push(h('p', { class: 'note' }, 'No option matches the filter.'));
  main.replaceChildren(...blocks);
}

/** Re-renders while keeping the focused control (matched by its data-focus id). */
function keepFocus(fn) {
  const active = document.activeElement;
  const id = active?.getAttribute?.('data-focus');
  const sel = id && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  fn();
  const el = id && document.querySelector(`[data-focus="${CSS.escape(id)}"]`);
  if (el) { el.focus(); try { if (sel) el.setSelectionRange(...sel); } catch { /* number input */ } }
}

function renderSimple() {
  renderWizard(app, {
    player: player(),
    players: state.players,
    active: state.active,
    step: state.step,
    goTo: (i) => { state.step = Math.max(0, i); window.scrollTo(0, 0); renderSimple(); },
    selectPlayer: (i) => { state.active = i; state.step = 0; renderSimple(); },
    onOptionChange,
    onPlayerChange: refreshPreview,
    exportFile,
    openAdvanced: () => setView('advanced'),
  });
}

function render() {
  if (!state.players.length) return renderEmpty();
  for (const b of $('view-switch').querySelectorAll('button')) b.classList.toggle('is-on', b.dataset.view === state.view);
  if (state.view === 'simple') {
    renderSimple();
    refreshPreview();
    return;
  }
  const p = player();
  app.className = 'editor';
  app.replaceChildren(
    h('aside', { class: 'sidebar' },
      playerPanel(p),
      h('div', { class: 'filters' },
        h('input', {
          type: 'search', class: 'text', placeholder: 'Search options…', value: state.search,
          oninput: (e) => { state.search = e.target.value; renderOptions(); },
        }),
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: state.onlyModified, onchange: (e) => { state.onlyModified = e.target.checked; renderOptions(); } }),
          h('span', {}, 'Only changed options')),
      ),
      h('nav', { class: 'sidebar-nav' }),
    ),
    h('div', { class: 'options' }),
  );
  renderSidebar();
  renderOptions();
  refreshPreview();
}

// ---------- Toast ----------

let toastTimer;
function toast(msg, bad = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast is-on' + (bad ? ' is-bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, bad ? 6000 : 2500);
}

render();
