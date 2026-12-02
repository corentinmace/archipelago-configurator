// Option cards rendering (vanilla DOM).
import YAML from 'yaml';
import {
  isSimple, selected, selectOnly, isModified, choiceLabel, isRandomKey, isNumericKey, randomLabel,
} from './lib/options.js';

// ---------- DOM helpers ----------

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Tiny markdown for option descriptions (bold, code, links, paragraphs). */
export function richText(text) {
  if (!text) return '';
  return escapeHtml(text)
    .replace(/``(.+?)``|`(.+?)`/g, (_, a, b) => `<code>${a || b}</code>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(https?:\/\/[^\s)]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>')
    .split(/\n\s*\n/)
    .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
}

const pct = (w, total) => (total > 0 ? Math.round((w / total) * 1000) / 10 : 0);
const total = (weights) => Object.values(weights).reduce((a, b) => a + (b > 0 ? b : 0), 0);

// ---------- Controls per option kind ----------

function choiceSimple(opt, commit) {
  const current = selected(opt);
  const regular = opt.choices.filter((k) => !isRandomKey(k));
  const name = `c-${opt.uid}`;
  const list = h('div', { class: 'choice-list' },
    regular.map((k) => h('label', { class: 'choice' + (k === current ? ' is-on' : '') },
      h('input', { type: 'radio', name, checked: k === current, onchange: () => commit(() => selectOnly(opt, k)) }),
      h('span', { class: 'choice-body' },
        h('span', { class: 'choice-label' }, choiceLabel(opt, k)),
        opt.help[k] && h('span', { class: 'choice-help', html: richText(opt.help[k]) }),
      ),
    )),
  );
  const custom = opt.freeText && tagInput((v) => commit(() => selectOnly(opt, v)), 'Other value (free text), then Enter', opt.uid);
  return h('div', {}, list, custom, randomChips(opt, commit, current, ['random']));
}

function randomChips(opt, commit, current, extra = []) {
  const keys = [...new Set([...extra, ...opt.choices.filter(isRandomKey)])];
  if (!keys.length) return null;
  return h('div', { class: 'chips' },
    h('span', { class: 'chips-label' }, 'Or leave it to chance:'),
    keys.map((k) => h('button', {
      type: 'button',
      class: 'chip' + (k === current ? ' is-on' : ''),
      onclick: () => commit(() => selectOnly(opt, k)),
    }, randomLabel(k))),
  );
}

function toggleSimple(opt, commit) {
  const on = selected(opt) === 'true';
  return h('label', { class: 'switch' },
    h('input', { type: 'checkbox', role: 'switch', checked: on, onchange: (e) => commit(() => selectOnly(opt, e.target.checked ? 'true' : 'false')) }),
    h('span', { class: 'switch-track' }),
    h('span', { class: 'switch-label' }, on ? 'On' : 'Off'),
  );
}

function rangeSimple(opt, commit) {
  const cur = selected(opt);
  const fixed = cur !== undefined && isNumericKey(cur) ? +cur : opt.aliases[cur];
  const value = fixed ?? (opt.defaultValue ? +Object.keys(opt.defaultValue).find(isNumericKey) : opt.min);
  const isFixed = cur !== undefined && isNumericKey(cur);
  const out = h('output', { class: 'range-out' }, String(value));
  const setNum = (n) => {
    if (Number.isNaN(n)) return;
    commit(() => selectOnly(opt, String(Math.round(n))));
  };
  const slider = h('input', {
    type: 'range', min: opt.min, max: opt.max, value, class: 'slider' + (isFixed ? '' : ' is-dim'),
    oninput: (e) => { out.textContent = e.target.value; num.value = e.target.value; },
    onchange: (e) => setNum(+e.target.value),
  });
  const num = h('input', {
    type: 'number', class: 'num', min: opt.min, max: opt.max, value, 'data-focus': `${opt.uid}-num`,
    onchange: (e) => setNum(+e.target.value),
  });
  const warn = (value < opt.min || value > opt.max) && h('p', { class: 'warn' }, `Out of bounds (${opt.min} – ${opt.max}).`);
  const aliasChips = Object.keys(opt.aliases).length
    ? h('div', { class: 'chips' },
      h('span', { class: 'chips-label' }, 'Presets:'),
      Object.entries(opt.aliases).map(([k, n]) => h('button', {
        type: 'button', class: 'chip' + (k === cur ? ' is-on' : ''), onclick: () => commit(() => selectOnly(opt, k)),
      }, `${choiceLabel(opt, k)} (${n})`)))
    : null;
  return h('div', {},
    h('div', { class: 'range-row' },
      h('span', { class: 'range-bound' }, opt.min), slider, h('span', { class: 'range-bound' }, opt.max), num),
    !isFixed && cur !== undefined && !opt.aliases[cur] && h('p', { class: 'note' }, `Currently: ${choiceLabel(opt, cur)}. Move the slider to pick a fixed value.`),
    warn, aliasChips, randomChips(opt, commit, cur),
  );
}

function weightsEditor(opt, commit) {
  const sum = total(opt.value);
  const keys = [...new Set([...opt.choices, ...Object.keys(opt.value)])];
  const isCustom = (k) => opt.kind === 'range' && isNumericKey(k) && !(k in (opt.defaultValue || {}));
  const rows = keys.map((k) => {
    const w = opt.value[k] || 0;
    return h('div', { class: 'weight-row' + (w > 0 ? '' : ' is-zero') },
      h('span', { class: 'weight-label', title: opt.help[k] || '' }, choiceLabel(opt, k),
        isCustom(k) && h('button', {
          type: 'button', class: 'row-remove', 'aria-label': `Remove ${k}`,
          onclick: () => commit(() => { const v = { ...opt.value }; delete v[k]; opt.value = v; opt.choices = opt.choices.filter((c) => c !== k); }),
        }, '×')),
      h('input', {
        type: 'number', min: 0, class: 'num', value: w, 'data-focus': `${opt.uid}-w-${k}`, 'aria-label': `Weight of ${choiceLabel(opt, k)}`,
        onchange: (e) => commit(() => { opt.value = { ...opt.value, [k]: Math.max(0, +e.target.value || 0) }; }),
      }),
      h('span', { class: 'bar' }, h('span', { class: 'bar-fill', style: `width:${pct(w, sum)}%` })),
      h('span', { class: 'weight-pct' }, `${pct(w, sum)} %`),
    );
  });
  let adder = null;
  if (opt.kind === 'range') {
    const inp = h('input', { type: 'number', class: 'num', min: opt.min, max: opt.max, placeholder: `${opt.min}–${opt.max}` });
    adder = h('div', { class: 'adder' }, 'Add a fixed value:', inp,
      h('button', {
        type: 'button', class: 'btn btn-small',
        onclick: () => {
          if (inp.value === '') return;
          const k = String(Math.round(+inp.value));
          // A new value starts with weight 50 so it actually has a chance of being rolled.
          commit(() => { if (!opt.choices.includes(k)) opt.choices.unshift(k); opt.value = { [k]: opt.value[k] || 50, ...opt.value }; });
        },
      }, 'Add'));
  }
  return h('div', {},
    h('p', { class: 'note' }, 'Each value is rolled with a chance proportional to its weight. Weights add up, they do not replace each other: to get a single value, set the others to 0 or switch to ', h('strong', {}, 'Single'), '.'),
    h('div', { class: 'weight-row weight-head' }, h('span', {}, 'Value'), h('span', {}, 'Weight'), h('span', {}), h('span', {}, 'Chance')),
    h('div', { class: 'weights' }, rows),
    sum === 0 && h('p', { class: 'warn' }, 'All weights are 0: no value can be rolled.'),
    adder,
  );
}

function tagInput(onAdd, placeholder, uid) {
  const inp = h('input', {
    type: 'text', class: 'text', placeholder, 'data-focus': `${uid}-tag`,
    onkeydown: (e) => {
      if (e.key === 'Enter' && inp.value.trim()) { e.preventDefault(); onAdd(inp.value.trim()); }
    },
  });
  return h('div', { class: 'adder' }, inp,
    h('button', { type: 'button', class: 'btn btn-small', onclick: () => inp.value.trim() && onAdd(inp.value.trim()) }, 'Add'));
}

function setEditor(opt, commit) {
  const values = opt.value.map(String);
  const all = [...new Set([...opt.known, ...values])];
  const toggle = (k, on) => commit(() => {
    opt.value = on ? [...opt.value, k] : opt.value.filter((x) => String(x) !== k);
  });
  const parts = [];
  if (opt.known.length) {
    parts.push(h('div', { class: 'set-tools' },
      h('button', { type: 'button', class: 'link', onclick: () => commit(() => { opt.value = [...all]; }) }, 'Select all'),
      h('button', { type: 'button', class: 'link', onclick: () => commit(() => { opt.value = []; }) }, 'Clear all'),
    ));
    parts.push(h('div', { class: 'checks' }, all.map((k) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: values.includes(k), onchange: (e) => toggle(k, e.target.checked) }),
      h('span', {}, k)))));
  } else {
    parts.push(values.length
      ? h('div', { class: 'tags' }, values.map((k) => h('span', { class: 'tag' }, k,
        h('button', { type: 'button', 'aria-label': `Remove ${k}`, onclick: () => toggle(k, false) }, '×'))))
      : h('p', { class: 'note' }, 'Empty list.'));
  }
  parts.push(tagInput((v) => commit(() => { if (!values.includes(v)) opt.value = [...opt.value, v]; }), 'Exact name (item, location…), then Enter', opt.uid));
  return h('div', {}, parts);
}

function counterEditor(opt, commit) {
  const keys = [...new Set([...opt.known, ...Object.keys(opt.value)])];
  const rows = keys.map((k) => h('div', { class: 'weight-row' },
    h('span', { class: 'weight-label' }, k),
    h('input', {
      type: 'number', class: 'num', value: opt.value[k] ?? 0, 'data-focus': `${opt.uid}-n-${k}`,
      onchange: (e) => commit(() => { opt.value = { ...opt.value, [k]: +e.target.value || 0 }; }),
    }),
    !opt.known.includes(k) && h('button', {
      type: 'button', class: 'link', onclick: () => commit(() => { const v = { ...opt.value }; delete v[k]; opt.value = v; }),
    }, 'Remove'),
  ));
  return h('div', {},
    keys.length ? h('div', { class: 'weights' }, rows) : h('p', { class: 'note' }, 'No entries.'),
    tagInput((v) => commit(() => { opt.value = { ...opt.value, [v]: opt.value[v] ?? 1 }; }), 'Exact name, then Enter', opt.uid),
  );
}

function complexEditor(opt, commit) {
  const empty = opt.value === null || (Array.isArray(opt.value) && !opt.value.length) || (typeof opt.value === 'object' && !Object.keys(opt.value || {}).length);
  const text = empty ? '' : YAML.stringify(opt.value, { lineWidth: 0 });
  const err = h('p', { class: 'warn', hidden: true });
  const ta = h('textarea', {
    class: 'code', rows: Math.min(14, Math.max(3, text.split('\n').length + 1)), spellcheck: false, 'data-focus': `${opt.uid}-ta`,
    placeholder: 'Empty. Type YAML here (advanced option)',
    oninput: (e) => {
      try {
        const v = e.target.value.trim() === '' ? (Array.isArray(opt.defaultValue) ? [] : {}) : YAML.parse(e.target.value);
        err.hidden = true;
        opt.value = v;
        commit(null, false);
      } catch (ex) {
        err.hidden = false;
        err.textContent = `Invalid YAML: ${ex.message.split('\n')[0]}`;
      }
    },
  });
  ta.value = text;
  return h('div', {}, h('p', { class: 'note' }, 'Advanced option: edit the YAML directly.'), ta, err);
}

// ---------- Option card ----------

const WEIGHTED_KINDS = ['choice', 'toggle', 'range'];
const mostLikely = (opt) => Object.entries(opt.value).sort((x, y) => y[1] - x[1])[0]?.[0];

/** Short human-readable summary of an option's current value (used in the wizard recap). */
export function valueSummary(opt) {
  if (WEIGHTED_KINDS.includes(opt.kind)) {
    if (!isSimple(opt)) {
      const sum = total(opt.value);
      return Object.entries(opt.value).filter(([, w]) => w > 0)
        .map(([k, w]) => `${choiceLabel(opt, k)} (${pct(w, sum)} %)`).join(', ');
    }
    const k = selected(opt);
    if (k === undefined) return 'nothing selected';
    return opt.kind === 'range' && opt.aliases[k] !== undefined ? `${choiceLabel(opt, k)} (${opt.aliases[k]})` : choiceLabel(opt, k);
  }
  if (opt.kind === 'set') return opt.value.length ? opt.value.join(', ') : 'none';
  return 'custom';
}

/**
 * Option card. In the wizard (`wizard: true`) the raw key and the Single/Weighted switch are hidden
 * and only the one-value controls are shown.
 */
export function optionCard(opt, onChange, { wizard = false } = {}) {
  if (opt.mode === undefined) opt.mode = isSimple(opt) ? 'simple' : 'weights';
  const weighted = WEIGHTED_KINDS.includes(opt.kind);

  const commit = (mutate, rerender = true) => {
    if (mutate) mutate();
    opt.dirty = true;
    onChange(opt, rerender);
  };

  let control;
  if (weighted && wizard && !isSimple(opt)) {
    control = h('div', { class: 'notice' },
      h('p', { class: 'notice-text' }, 'This option currently picks randomly between: ', h('strong', {}, valueSummary(opt)), '.'),
      h('button', {
        type: 'button', class: 'btn btn-small',
        onclick: () => commit(() => { selectOnly(opt, mostLikely(opt)); opt.mode = 'simple'; }),
      }, 'Pick a single value instead'));
  } else if (weighted && !wizard && opt.mode === 'weights') control = weightsEditor(opt, commit);
  else if (opt.kind === 'choice') control = choiceSimple(opt, commit);
  else if (opt.kind === 'toggle') control = toggleSimple(opt, commit);
  else if (opt.kind === 'range') control = rangeSimple(opt, commit);
  else if (opt.kind === 'set') control = setEditor(opt, commit);
  else if (opt.kind === 'counter') control = counterEditor(opt, commit);
  else control = complexEditor(opt, commit);

  const modified = isModified(opt);
  const desc = opt.description ? h('div', { class: 'desc', html: richText(opt.description) }) : null;
  if (desc && opt.description.length > 320) {
    desc.classList.add('is-clamped');
    desc.append(h('button', { type: 'button', class: 'link more', onclick: () => desc.classList.toggle('is-clamped') }, 'Read more'));
  }

  return h('article', { class: 'card' + (modified ? ' is-modified' : '') + (wizard ? ' is-wizard' : ''), id: `opt-${opt.uid}`, 'data-uid': opt.uid },
    h('header', { class: 'card-head' },
      h('div', {},
        h('h3', {}, opt.label),
        !wizard && h('code', { class: 'key' }, opt.key),
        modified && h('span', { class: 'badge badge-mod' }, 'changed'),
      ),
      h('div', { class: 'card-actions' },
        weighted && !wizard && h('div', { class: 'seg', role: 'group', 'aria-label': 'Editing mode' },
          h('button', { type: 'button', class: opt.mode === 'simple' ? 'is-on' : '', title: 'Pick one value', onclick: () => {
            if (opt.mode === 'simple') return;
            // Back to a single value: keep the most likely one.
            opt.mode = 'simple';
            if (!isSimple(opt)) selectOnly(opt, mostLikely(opt));
            commit();
          } }, 'Single'),
          h('button', { type: 'button', class: opt.mode === 'weights' ? 'is-on' : '', title: 'Random between several values', onclick: () => { opt.mode = 'weights'; onChange(opt, true); } }, 'Weighted'),
        ),
        opt.defaultValue !== undefined && modified && h('button', {
          type: 'button', class: 'link', title: 'Back to the value from your file',
          onclick: () => { opt.value = structuredClone(opt.defaultValue); opt.mode = isSimple(opt) ? 'simple' : 'weights'; commit(); },
        }, 'Reset'),
      ),
    ),
    desc,
    h('div', { class: 'control' }, control),
  );
}

/** Replaces an element while keeping focus and caret position. */
export function replaceKeepFocus(oldEl, newEl) {
  const active = document.activeElement;
  const id = active && oldEl.contains(active) ? active.getAttribute('data-focus') : null;
  const sel = id && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  oldEl.replaceWith(newEl);
  if (id) {
    const el = newEl.querySelector(`[data-focus="${CSS.escape(id)}"]`);
    if (el) {
      el.focus();
      try { if (sel) el.setSelectionRange(...sel); } catch { /* type number */ }
    }
  }
}
