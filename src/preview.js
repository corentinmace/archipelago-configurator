// Exported YAML preview: syntax highlighting, line numbers and in-panel search (Ctrl+F).
import { h } from './ui.js';
import { icon } from './icons.js';

// ---------- Highlighter ----------

const escapeHtml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function scalarClass(v) {
  const t = v.trim();
  if (!t) return null;
  if (/^(['"]).*\1$/.test(t)) return 'str';
  if (/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(t)) return 'num';
  if (/^(true|false|yes|no|on|off)$/i.test(t)) return 'bool';
  if (/^(null|~)$/i.test(t)) return 'null';
  return 'val';
}

/** Index of an inline comment (`  # …`) outside quotes, or -1. */
function commentStart(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return i;
  }
  return -1;
}

/** Splits a flow collection (`[ a, b ]`, `{ a: 1 }`) into punctuation and scalars. */
function flowTokens(s, out) {
  const re = /([[\]{},:])|('[^']*'|"[^"]*")|([^[\]{},:'"]+)/g;
  let m;
  while ((m = re.exec(s))) {
    if (m[1]) out.push([m[1], 'punct']);
    else if (m[2]) out.push([m[2], 'str']);
    else if (!m[3].trim()) out.push([m[3], null]);
    else {
      const lead = m[3].match(/^\s*/)[0];
      const body = m[3].trimEnd();
      const trail = m[3].slice(body.length);
      if (lead) out.push([lead, null]);
      if (body.trim()) out.push([body.trim(), scalarClass(body)]);
      if (trail) out.push([trail, null]);
    }
  }
}

function valueTokens(s, out) {
  const ci = commentStart(s);
  const value = ci >= 0 ? s.slice(0, ci) : s;
  const comment = ci >= 0 ? s.slice(ci) : '';
  const trimmed = value.trim();
  if (/^[[{]/.test(trimmed)) flowTokens(value, out);
  else {
    const lead = value.match(/^\s*/)[0];
    if (lead) out.push([lead, null]);
    const body = value.slice(lead.length);
    if (body) out.push([body, scalarClass(body)]);
  }
  if (comment) out.push([comment, 'com']);
}

/** Tokenizes one YAML line into [text, class] pairs (class null = plain). */
function lineTokens(line) {
  const out = [];
  if (/^\s*#/.test(line)) return [[line, 'com']];
  if (/^(---|\.\.\.)\s*$/.test(line)) return [[line, 'doc']];
  const m = line.match(/^(\s*)((?:-\s+)*)/);
  if (m[1]) out.push([m[1], null]);
  if (m[2]) out.push([m[2], 'punct']);
  const rest = line.slice(m[0].length);
  const key = rest.match(/^('[^']*'|"[^"]*"|[^\s#'"[{][^#]*?)(\s*:)(?=\s|$)/);
  if (key) {
    out.push([key[1], 'key'], [key[2], 'punct']);
    valueTokens(rest.slice(key[0].length), out);
  } else valueTokens(rest, out);
  return out;
}

/**
 * Renders YAML to HTML. Search hits are wrapped in <mark>, even when a hit spans several tokens.
 * hits: sorted [start, end) ranges on the raw text.
 */
function renderHtml(text, hits, current) {
  const parts = [];
  let offset = 0;
  let hi = 0;
  const lines = text.split('\n');
  lines.forEach((line, li) => {
    const tokens = lineTokens(line);
    if (li < lines.length - 1) tokens.push(['\n', null]);
    for (const [tok, cls] of tokens) {
      let pos = 0;
      while (pos < tok.length) {
        const abs = offset + pos;
        while (hi < hits.length && hits[hi][1] <= abs) hi++;
        const hit = hits[hi];
        let end = tok.length;
        let mark = false;
        if (hit && hit[0] <= abs) { mark = true; end = Math.min(tok.length, hit[1] - offset); }
        else if (hit && hit[0] < offset + tok.length) end = hit[0] - offset;
        let piece = escapeHtml(tok.slice(pos, end));
        if (cls) piece = `<span class="tok-${cls}">${piece}</span>`;
        if (mark) piece = `<mark class="hit${hi === current ? ' is-current' : ''}" data-hit="${hi}">${piece}</mark>`;
        parts.push(piece);
        pos = end;
      }
      offset += tok.length;
    }
  });
  return parts.join('');
}

// ---------- Panel ----------

export function createPreview(root, { onClose, onCopy }) {
  let text = '';
  let query = '';
  let hits = [];
  let current = 0;

  const count = h('span', { class: 'find-count' });
  const input = h('input', {
    type: 'search', class: 'text find-input', placeholder: 'Find (Ctrl+F)', 'aria-label': 'Find in YAML',
    oninput: (e) => { query = e.target.value; current = 0; paint(true); },
    onkeydown: (e) => {
      if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
      if (e.key === 'Escape') { e.preventDefault(); input.value = ''; query = ''; paint(); input.blur(); }
    },
  });
  const gutter = h('pre', { class: 'preview-gutter', 'aria-hidden': 'true' });
  const code = h('pre', { class: 'preview-code' });
  const scroller = h('div', { class: 'preview-scroll' }, gutter, code);

  root.replaceChildren(
    h('div', { class: 'preview-head' },
      h('strong', {}, 'Exported file preview'),
      h('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => onCopy(text) }, icon('copy'), 'Copy'),
      h('button', { type: 'button', class: 'btn btn-small btn-ghost btn-icon', 'aria-label': 'Close preview', title: 'Close', onclick: onClose }, icon('x'))),
    h('div', { class: 'preview-find' },
      input, count,
      h('button', { type: 'button', class: 'btn btn-small btn-icon', 'aria-label': 'Previous match', title: 'Previous (Shift+Enter)', onclick: () => step(-1) }, icon('chevron-up')),
      h('button', { type: 'button', class: 'btn btn-small btn-icon', 'aria-label': 'Next match', title: 'Next (Enter)', onclick: () => step(1) }, icon('chevron-down'))),
    scroller,
  );

  function findHits() {
    hits = [];
    if (!query) return;
    const hay = text.toLowerCase();
    const needle = query.toLowerCase();
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) hits.push([i, i + needle.length]);
  }

  function paint(reveal = false) {
    findHits();
    if (current >= hits.length) current = Math.max(0, hits.length - 1);
    code.innerHTML = renderHtml(text, hits, current);
    count.textContent = query ? (hits.length ? `${current + 1}/${hits.length}` : 'No results') : '';
    count.classList.toggle('is-bad', !!query && !hits.length);
    if (reveal) revealCurrent();
  }

  function revealCurrent() {
    const el = code.querySelector('mark.is-current');
    if (!el) return;
    const box = scroller.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < box.top + 30 || r.bottom > box.bottom - 30) {
      scroller.scrollTop += r.top - box.top - box.height / 2;
    }
  }

  function step(dir) {
    if (!hits.length) return;
    current = (current + dir + hits.length) % hits.length;
    paint(true);
  }

  return {
    /** Replaces the content, keeping scroll position and the active search. */
    update(next) {
      const normalized = next.replace(/\r\n?/g, '\n');
      if (normalized === text) return;
      text = normalized;
      const lines = text.split('\n').length;
      gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n');
      paint();
    },
    focusSearch() {
      input.focus();
      input.select();
    },
  };
}
