import './style.css';
import { loadPlayers, exportPlayers } from './lib/document.js';
import { isModified, sameValue } from './lib/options.js';
import { h, optionCard, replaceKeepFocus, setOptionLinks } from './ui.js';
import { renderWizard, buildSteps } from './wizard.js';
import { createPreview } from './preview.js';
import { icon } from './icons.js';

const state = {
  players: [],
  active: 0,
  view: 'simple', // 'simple' = step-by-step wizard, 'advanced' = everything on one page
  step: 0,
  visited: new Set(),
  fileName: '',
  original: '',
  search: '',
  onlyModified: false,
  collapsed: new Set(['Item & Location Options']),
  unsaved: false,
};

const app = document.getElementById('app');
const $ = (id) => document.getElementById(id);
let uid = 0;

// ---------- Theme ----------

const THEME_KEY = 'ap-config-theme';
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const btn = $('btn-theme');
  btn.replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon'));
  btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  btn.title = btn.getAttribute('aria-label');
}
applyTheme(localStorage.getItem(THEME_KEY) || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
$('btn-theme').onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
};

// ---------- Session autosave ----------
// The original file and the current export are kept in the browser, so a reload or a closed tab
// never loses work. Resuming reloads the original (the "Was" baseline) and re-applies the edits.

const SESSION_KEY = 'ap-config-session';
let saveTimer;
function saveSession() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({
        fileName: state.fileName,
        original: state.original,
        current: exportPlayers(state.players),
        view: state.view,
        step: state.step,
        visited: [...state.visited],
        savedAt: Date.now(),
      }));
    } catch { /* storage full or disabled: autosave is best effort */ }
  }, 400);
}
const readSession = () => { try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; } };
const clearSession = () => localStorage.removeItem(SESSION_KEY);

function markChanged() {
  state.unsaved = true;
  saveSession();
}

window.addEventListener('beforeunload', (e) => {
  if (!state.unsaved) return;
  e.preventDefault();
  e.returnValue = '';
});

// ---------- Loading ----------

function assignUids(players) {
  for (const p of players) for (const s of p.gameSections) for (const o of s.options) o.uid = ++uid;
}

function startEditing(players, { fileName, original, view = 'simple', step = 0, visited = [] }) {
  Object.assign(state, { players, active: 0, step, view, visited: new Set(visited), fileName, original, search: '', unsaved: false });
  $('view-switch').hidden = false;
  $('btn-export').disabled = false;
  $('btn-preview').disabled = false;
  render();
}

async function openText(text, fileName) {
  try {
    const players = await loadPlayers(text, fileName);
    assignUids(players);
    clearSession();
    startEditing(players, { fileName, original: text });
    toast(`${fileName} loaded`);
  } catch (e) {
    console.error(e);
    toast(`Could not read this file: ${e.message}`, true);
  }
}

async function resumeSession(saved) {
  try {
    const players = await loadPlayers(saved.original, saved.fileName);
    const edited = await loadPlayers(saved.current, saved.fileName);
    assignUids(players);
    players.forEach((p, i) => {
      const e = edited[i];
      if (!e) return;
      p.name = e.name;
      p.description = e.description;
      p.games.forEach((g) => { const eg = e.games.find((x) => x.name === g.name); if (eg) g.weight = eg.weight; });
      p.gameSections.forEach((s) => {
        const es = e.gameSections.find((x) => x.name === s.name);
        if (!es) return;
        for (const o of s.options) {
          const eo = es.options.find((x) => x.key === o.key);
          if (eo && !sameValue(eo.value, o.value)) { o.value = structuredClone(eo.value); o.dirty = true; o.mode = undefined; }
        }
      });
    });
    startEditing(players, saved);
    state.unsaved = true;
    toast(`Resumed ${saved.fileName}`);
  } catch (e) {
    console.error(e);
    clearSession();
    toast('The saved session could not be restored.', true);
    render();
  }
}

async function openFile(file) {
  if (!file) return;
  if (state.unsaved && !confirm('Open a new file? Your changes to the current one have not been exported.')) return;
  openText(await file.text(), file.name);
}

$('btn-open').onclick = () => $('file-input').click();
$('file-input').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };

// Drag and drop anywhere in the window.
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

// ---------- Export & preview ----------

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
  state.unsaved = false;
  toast(`${exportName()} downloaded`);
}
$('btn-export').onclick = exportFile;

// ---------- Simple / Advanced ----------

function setView(view) {
  state.view = view;
  window.scrollTo(0, 0);
  saveSession();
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
  $('btn-preview').setAttribute('aria-pressed', String(open));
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

// ---------- Links between options ----------

function goToOption(targetUid) {
  const p = player();
  if (state.view === 'simple') {
    const steps = buildSteps(p);
    const i = steps.findIndex((s) => s.options?.some((o) => o.uid === targetUid));
    if (i < 0) { setView('advanced'); requestAnimationFrame(() => goToOption(targetUid)); return; }
    state.step = i;
    renderSimple();
  } else {
    const o = p.gameSections.flatMap((s) => s.options).find((x) => x.uid === targetUid);
    if (o && state.collapsed.has(o.group)) { state.collapsed.delete(o.group); renderOptions(); }
  }
  const el = document.getElementById(`opt-${targetUid}`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  el.classList.remove('is-target');
  void el.offsetWidth;
  el.classList.add('is-target');
  el.querySelector('input, select, textarea, button')?.focus({ preventScroll: true });
}
app.addEventListener('click', (e) => {
  const link = e.target.closest('[data-goto]');
  if (link) goToOption(+link.dataset.goto);
});

// ---------- Rendering ----------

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
  markChanged();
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
  const saved = readSession();
  const resume = saved?.original && h('div', { class: 'resume' },
    icon('clock'),
    h('div', { class: 'resume-text' },
      h('strong', {}, saved.fileName),
      h('span', {}, `Unfinished session, saved ${new Date(saved.savedAt).toLocaleString()}`)),
    h('button', { type: 'button', class: 'btn btn-primary', onclick: () => resumeSession(saved) }, 'Resume'),
    h('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Discard the saved session', title: 'Discard', onclick: () => { clearSession(); render(); } }, icon('trash')));

  app.replaceChildren(h('section', { class: 'home' },
    h('h1', { class: 'home-title' }, 'Fill in an Archipelago config without reading YAML'),
    h('p', { class: 'lead' }, 'Every option from your file, explained in plain words. Change what you care about, keep the rest exactly as it was.'),
    resume,
    h('div', {
      class: 'dropzone', role: 'button', tabindex: '0', 'aria-label': 'Choose a YAML file',
      onclick: () => $('file-input').click(),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file-input').click(); } },
    },
    icon('upload'),
    h('strong', {}, 'Drop your .yaml here'),
    h('span', {}, 'or click to choose a file')),
    h('ol', { class: 'how' },
      h('li', {}, h('span', { class: 'how-num' }, '1'), h('div', {}, h('strong', {}, 'Drop your file'), h('span', {}, 'The template from Archipelago or the one your host sent.'))),
      h('li', {}, h('span', { class: 'how-num' }, '2'), h('div', {}, h('strong', {}, 'Adjust options'), h('span', {}, 'Step by step in Simple, or everything at once in Advanced.'))),
      h('li', {}, h('span', { class: 'how-num' }, '3'), h('div', {}, h('strong', {}, 'Export'), h('span', {}, 'Download the YAML and send it to the host.')))),
    h('p', { class: 'note home-note' }, 'Everything happens in your browser: your file is never uploaded.'),
  ));
}

function playerPanel(p) {
  const nameLen = p.name.length;
  const count = h('span', { class: 'count' + (nameLen > 16 ? ' is-bad' : '') }, `${nameLen}/16`);
  return h('section', { class: 'panel' },
    state.players.length > 1 && h('div', { class: 'tabs', role: 'tablist' }, state.players.map((pl, i) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(i === state.active), class: i === state.active ? 'is-on' : '', onclick: () => { state.active = i; render(); },
    }, pl.name || `Player ${i + 1}`))),
    h('label', { class: 'field' },
      h('span', { class: 'field-label' }, 'Player name', count),
      h('input', {
        type: 'text', class: 'text', value: p.name, autocomplete: 'off',
        oninput: (e) => { p.name = e.target.value; count.textContent = `${p.name.length}/16`; count.classList.toggle('is-bad', p.name.length > 16); markChanged(); refreshPreview(); },
      })),
    h('label', { class: 'field' },
      h('span', { class: 'field-label' }, 'Description'),
      h('input', { type: 'text', class: 'text', value: p.description, oninput: (e) => { p.description = e.target.value; markChanged(); refreshPreview(); } })),
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, p.games.length > 1 ? 'Games (rolled by weight)' : 'Game'),
      p.games.length > 1
        ? h('table', { class: 'weights' }, h('tbody', {}, p.games.map((g) => h('tr', {}, h('th', { scope: 'row' }, g.name),
          h('td', {}, h('input', { type: 'number', min: 0, class: 'num', value: g.weight, 'aria-label': `Weight of ${g.name}`, onchange: (e) => { g.weight = Math.max(0, +e.target.value || 0); markChanged(); refreshPreview(); } }))))))
        : h('strong', { class: 'game-name' }, p.games[0].name)),
  );
}

const groupId = (s, g) => `grp-${s.name}-${g}`.replace(/[^\w-]+/g, '-');

function renderSidebar() {
  const side = document.querySelector('.sidebar .index');
  if (!side) return;
  const p = player();
  let n = 0;
  side.replaceChildren(...p.gameSections.flatMap((s) => [
    p.gameSections.length > 1 && h('li', { class: 'index-game' }, s.name),
    ...[...groupsOf(s)].map(([g, opts]) => {
      const mod = opts.filter(isModified).length;
      n++;
      return h('li', {}, h('a', { href: `#${groupId(s, g)}`, class: 'index-item' + (mod ? ' has-changes' : '') },
        h('span', { class: 'index-num' }, String(n)),
        h('span', { class: 'index-title', title: g }, g),
        h('span', { class: 'index-count', title: mod ? `${mod} changed of ${opts.length}` : null }, mod ? `${mod}/${opts.length}` : String(opts.length))));
    }),
  ]).filter(Boolean));
}

function renderOptions() {
  const main = document.querySelector('.options');
  const p = player();
  const blocks = [];
  let n = 0;
  for (const s of p.gameSections) {
    if (!s.options.length) {
      blocks.push(h('p', { class: 'notice' }, icon('info-circle'), `This file has no options for "${s.name}": Archipelago will use the game's defaults.`));
    }
    for (const [g, opts] of groupsOf(s)) {
      n++;
      const visible = opts.filter(matches);
      if (!visible.length) continue;
      const collapsed = state.collapsed.has(g) && !state.search;
      const changed = visible.filter(isModified).length;
      blocks.push(h('section', { class: 'sheet', id: groupId(s, g) },
        h('h2', { class: 'sheet-head is-section' },
          h('button', {
            type: 'button', class: 'sheet-toggle', 'aria-expanded': String(!collapsed),
            onclick: () => { state.collapsed.has(g) ? state.collapsed.delete(g) : state.collapsed.add(g); renderOptions(); },
          },
          h('span', { class: 'sheet-num' }, String(n)),
          h('span', { class: 'sheet-title' }, g),
          h('span', { class: 'sheet-count' }, `${visible.length} option${visible.length > 1 ? 's' : ''}${changed ? ` · ${changed} changed` : ''}`),
          icon(collapsed ? 'chevron-right' : 'chevron-down'))),
        !collapsed && visible.map((o) => optionCard(o, onOptionChange)),
      ));
    }
  }
  if (p.extras.length) {
    blocks.push(h('p', { class: 'notice' }, icon('info-circle'), `This file also contains: ${p.extras.join(', ')}. These sections are kept as-is on export.`));
  }
  if (!blocks.length) blocks.push(h('p', { class: 'empty-filter' }, 'No option matches the filter.'));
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
    visited: state.visited,
    goTo: (i) => { state.step = Math.max(0, i); window.scrollTo(0, 0); saveSession(); renderSimple(); },
    selectPlayer: (i) => { state.active = i; state.step = 0; renderSimple(); },
    onOptionChange,
    onPlayerChange: () => { markChanged(); refreshPreview(); },
    exportFile,
    openAdvanced: () => setView('advanced'),
  });
}

function render() {
  if (!state.players.length) return renderEmpty();
  for (const b of $('view-switch').querySelectorAll('button')) {
    b.classList.toggle('is-on', b.dataset.view === state.view);
    b.setAttribute('aria-pressed', String(b.dataset.view === state.view));
  }
  setOptionLinks(player().gameSections.flatMap((s) => s.options));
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
        h('label', { class: 'search' }, icon('search'),
          h('input', {
            type: 'search', class: 'text', placeholder: 'Search options', value: state.search, 'aria-label': 'Search options',
            oninput: (e) => { state.search = e.target.value; renderOptions(); },
          })),
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: state.onlyModified, onchange: (e) => { state.onlyModified = e.target.checked; renderOptions(); } }),
          h('span', {}, 'Only changed options')),
      ),
      h('nav', { 'aria-label': 'Sections' }, h('ol', { class: 'index' })),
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
  t.replaceChildren(icon(bad ? 'alert-triangle' : 'circle-check'), h('span', {}, msg));
  t.className = 'toast is-on' + (bad ? ' is-bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, bad ? 6000 : 2500);
}

// Toolbar icons (labels stay visible on wide screens, become tooltips on small ones).
$('btn-open').prepend(icon('upload'));
$('btn-preview').prepend(icon('code'));
$('btn-export').prepend(icon('download'));
$('drop-overlay').firstElementChild.prepend(icon('upload'));

render();
