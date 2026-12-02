// Option rows rendering (vanilla DOM). Each option reads like a datasheet parameter:
// name, help and the file's original value on the left, the control on the right.
import YAML from 'yaml';
import {
  isSimple, selected, selectOnly, isModified, choiceLabel, isRandomKey, isNumericKey, randomLabel,
} from './lib/options.js';
import { icon } from './icons.js';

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

// Option keys of the current player, so descriptions can link to the options they mention.
let optionLinks = new Map();
export function setOptionLinks(options) {
  optionLinks = new Map(options.map((o) => [o.key, o]));
}

/** Tiny markdown for option descriptions (bold, code, links, paragraphs, references to other options). */
export function richText(text) {
  if (!text) return '';
  const ref = (key, raw) => {
    const o = optionLinks.get(key);
    return o ? `<button type="button" class="opt-link" data-goto="${o.uid}">${escapeHtml(o.label)}</button>` : raw;
  };
  return escapeHtml(text)
    .replace(/(&#39;|&quot;|`)([A-Za-z0-9_]+)\1/g, (raw, _q, key) => ref(key, raw))
    .replace(/``(.+?)``|`(.+?)`/g, (_, a, b) => `<code>${a || b}</code>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(https?:\/\/[^\s)<]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>')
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
  const list = h('div', { class: 'choice-list', role: 'radiogroup', 'aria-label': opt.label },
    regular.map((k) => h('label', { class: 'choice' + (k === current ? ' is-on' : '') },
      h('input', { type: 'radio', name, checked: k === current, onchange: () => commit(() => selectOnly(opt, k)) }),
      h('span', { class: 'choice-body' },
        h('span', { class: 'choice-label' }, choiceLabel(opt, k)),
        opt.help[k] && h('span', { class: 'choice-help', html: richText(opt.help[k]) }),
      ),
    )),
  );
  const custom = opt.freeText && tagInput((v) => commit(() => selectOnly(opt, v)), 'Other value (free text), then Enter', opt.uid);
  return h('div', { class: 'stack' }, list, custom, randomPicker(opt, commit, current, ['random']));
}

/** One "Random" control instead of a row of chips: a select listing every random variant. */
function randomPicker(opt, commit, current, extra = []) {
  const keys = [...new Set([...extra, ...opt.choices.filter(isRandomKey)])];
  if (!keys.length) return null;
  const isOn = keys.includes(current);
  const select = h('select', {
    class: 'select' + (isOn ? ' is-on' : ''), 'aria-label': `Random value for ${opt.label}`, 'data-focus': `${opt.uid}-rnd`,
    onchange: (e) => e.target.value && commit(() => selectOnly(opt, e.target.value)),
  },
  h('option', { value: '', selected: !isOn }, isOn ? 'Random' : 'Pick at random…'),
  keys.map((k) => h('option', { value: k, selected: k === current }, randomLabel(k))));
  return h('div', { class: 'random-row' }, select);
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
  const isFixed = cur !== undefined && (isNumericKey(cur) || opt.aliases[cur] !== undefined);
  const setNum = (n) => {
    if (Number.isNaN(n)) return;
    commit(() => selectOnly(opt, String(Math.round(n))));
  };
  const num = h('input', {
    type: 'number', class: 'num', min: opt.min, max: opt.max, value, 'data-focus': `${opt.uid}-num`, 'aria-label': opt.label,
    onchange: (e) => setNum(+e.target.value),
  });
  const slider = h('input', {
    type: 'range', min: opt.min, max: opt.max, value, class: 'slider' + (isFixed ? '' : ' is-dim'), 'aria-label': `${opt.label} slider`,
    oninput: (e) => { num.value = e.target.value; },
    onchange: (e) => setNum(+e.target.value),
  });
  const presets = Object.keys(opt.aliases).length
    ? h('div', { class: 'presets', role: 'group', 'aria-label': 'Presets' },
      Object.entries(opt.aliases).map(([k, n]) => h('button', {
        type: 'button', class: 'preset' + (k === cur ? ' is-on' : ''), 'aria-pressed': String(k === cur),
        onclick: () => commit(() => selectOnly(opt, k)),
      }, choiceLabel(opt, k), h('span', { class: 'preset-num' }, n))))
    : null;
  return h('div', { class: 'stack' },
    h('div', { class: 'range-row' },
      num, h('span', { class: 'range-bound' }, opt.min), slider, h('span', { class: 'range-bound' }, opt.max)),
    (value < opt.min || value > opt.max) && h('p', { class: 'warn' }, icon('alert-triangle'), `Out of bounds (${opt.min} to ${opt.max}).`),
    presets,
    randomPicker(opt, commit, cur),
  );
}

function weightsEditor(opt, commit) {
  const sum = total(opt.value);
  const keys = [...new Set([...opt.choices, ...Object.keys(opt.value)])];
  const isCustom = (k) => opt.kind === 'range' && isNumericKey(k) && !(k in (opt.defaultValue || {}));
  const rows = keys.map((k) => {
    const w = opt.value[k] || 0;
    return h('tr', { class: w > 0 ? '' : 'is-zero' },
      h('th', { scope: 'row' }, choiceLabel(opt, k),
        isCustom(k) && h('button', {
          type: 'button', class: 'row-remove', 'aria-label': `Remove ${k}`,
          onclick: () => commit(() => { const v = { ...opt.value }; delete v[k]; opt.value = v; opt.choices = opt.choices.filter((c) => c !== k); }),
        }, icon('x'))),
      h('td', {}, h('input', {
        type: 'number', min: 0, class: 'num', value: w, 'data-focus': `${opt.uid}-w-${k}`, 'aria-label': `Weight of ${choiceLabel(opt, k)}`,
        onchange: (e) => commit(() => { opt.value = { ...opt.value, [k]: Math.max(0, +e.target.value || 0) }; }),
      })),
      h('td', { class: 'w-bar' }, h('span', { class: 'bar' }, h('span', { class: 'bar-fill', style: `width:${pct(w, sum)}%` }))),
      h('td', { class: 'w-pct' }, `${pct(w, sum)}%`),
    );
  });
  let adder = null;
  if (opt.kind === 'range') {
    const inp = h('input', { type: 'number', class: 'num', min: opt.min, max: opt.max, placeholder: `${opt.min} to ${opt.max}`, 'aria-label': 'Fixed value to add' });
    adder = h('div', { class: 'adder' }, h('span', {}, 'Add a fixed value'), inp,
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
  return h('div', { class: 'stack' },
    h('p', { class: 'note' }, 'Each value is rolled with a chance proportional to its weight. Weights add up: set the others to 0 to keep a single value.'),
    h('table', { class: 'weights' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Value'), h('th', { scope: 'col' }, 'Weight'), h('th', { scope: 'col', class: 'w-bar' }, h('span', { class: 'sr-only' }, 'Share')), h('th', { scope: 'col', class: 'w-pct' }, 'Chance'))),
      h('tbody', {}, rows)),
    sum === 0 && h('p', { class: 'warn' }, icon('alert-triangle'), 'All weights are 0: no value can be rolled.'),
    adder,
  );
}

function tagInput(onAdd, placeholder, uid) {
  const inp = h('input', {
    type: 'text', class: 'text', placeholder, 'data-focus': `${uid}-tag`, 'aria-label': placeholder,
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
      h('span', { class: 'note' }, `${values.length} of ${all.length} selected`),
      h('button', { type: 'button', class: 'link', onclick: () => commit(() => { opt.value = [...all]; }) }, 'Select all'),
      h('button', { type: 'button', class: 'link', onclick: () => commit(() => { opt.value = []; }) }, 'Clear'),
    ));
    parts.push(h('div', { class: 'checks' }, all.map((k) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: values.includes(k), onchange: (e) => toggle(k, e.target.checked) }),
      h('span', {}, k)))));
  } else {
    parts.push(values.length
      ? h('div', { class: 'tags' }, values.map((k) => h('span', { class: 'tag' }, k,
        h('button', { type: 'button', 'aria-label': `Remove ${k}`, onclick: () => toggle(k, false) }, icon('x')))))
      : h('p', { class: 'note' }, 'Empty list.'));
  }
  parts.push(tagInput((v) => commit(() => { if (!values.includes(v)) opt.value = [...opt.value, v]; }), 'Exact name (item, location…), then Enter', opt.uid));
  return h('div', { class: 'stack' }, parts);
}

function counterEditor(opt, commit) {
  const keys = [...new Set([...opt.known, ...Object.keys(opt.value)])];
  const rows = keys.map((k) => h('tr', {},
    h('th', { scope: 'row' }, k),
    h('td', {}, h('input', {
      type: 'number', class: 'num', value: opt.value[k] ?? 0, 'data-focus': `${opt.uid}-n-${k}`, 'aria-label': `Amount of ${k}`,
      onchange: (e) => commit(() => { opt.value = { ...opt.value, [k]: +e.target.value || 0 }; }),
    })),
    h('td', { class: 'w-pct' }, !opt.known.includes(k) && h('button', {
      type: 'button', class: 'row-remove', 'aria-label': `Remove ${k}`,
      onclick: () => commit(() => { const v = { ...opt.value }; delete v[k]; opt.value = v; }),
    }, icon('x'))),
  ));
  return h('div', { class: 'stack' },
    keys.length ? h('table', { class: 'weights' }, h('tbody', {}, rows)) : h('p', { class: 'note' }, 'No entries.'),
    tagInput((v) => commit(() => { opt.value = { ...opt.value, [v]: opt.value[v] ?? 1 }; }), 'Exact name, then Enter', opt.uid),
  );
}

function complexEditor(opt, commit) {
  const empty = opt.value === null || (Array.isArray(opt.value) && !opt.value.length) || (typeof opt.value === 'object' && !Object.keys(opt.value || {}).length);
  const text = empty ? '' : YAML.stringify(opt.value, { lineWidth: 0 });
  const err = h('p', { class: 'warn', hidden: true });
  const ta = h('textarea', {
    class: 'code', rows: Math.min(14, Math.max(3, text.split('\n').length + 1)), spellcheck: false, 'data-focus': `${opt.uid}-ta`,
    placeholder: 'Empty. Type YAML here (advanced option)', 'aria-label': `${opt.label} (YAML)`,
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
  return h('div', { class: 'stack' }, ta, err);
}

// ---------- Parameter row ----------

const WEIGHTED_KINDS = ['choice', 'toggle', 'range'];
const mostLikely = (opt) => Object.entries(opt.value).sort((x, y) => y[1] - x[1])[0]?.[0];

/** Short human-readable summary of a value of this option (current value by default). */
export function valueSummary(opt, value = opt.value) {
  if (value === undefined) return '';
  if (WEIGHTED_KINDS.includes(opt.kind)) {
    const live = Object.entries(value).filter(([, w]) => w > 0);
    if (live.length > 1) {
      const sum = total(value);
      return live.map(([k, w]) => `${choiceLabel(opt, k)} ${pct(w, sum)}%`).join(', ');
    }
    const k = live[0]?.[0];
    if (k === undefined) return 'nothing selected';
    return opt.kind === 'range' && opt.aliases[k] !== undefined ? `${choiceLabel(opt, k)} (${opt.aliases[k]})` : choiceLabel(opt, k);
  }
  if (opt.kind === 'set') return value.length ? value.join(', ') : 'none';
  if (opt.kind === 'counter') {
    const entries = Object.entries(value || {});
    return entries.length ? entries.map(([k, n]) => `${k} ×${n}`).join(', ') : 'none';
  }
  return 'custom YAML';
}

/**
 * One option as a datasheet parameter row. In the wizard (`wizard: true`) the raw key and the
 * weighted editor are hidden and only one-value controls are shown.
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
      icon('info-circle'),
      h('div', { class: 'notice-text' },
        h('p', {}, 'Picks randomly between: ', h('strong', {}, valueSummary(opt)), '.'),
        h('button', {
          type: 'button', class: 'btn btn-small',
          onclick: () => commit(() => { selectOnly(opt, mostLikely(opt)); opt.mode = 'simple'; }),
        }, 'Use a single value')));
  } else if (weighted && !wizard && opt.mode === 'weights') control = weightsEditor(opt, commit);
  else if (opt.kind === 'choice') control = choiceSimple(opt, commit);
  else if (opt.kind === 'toggle') control = toggleSimple(opt, commit);
  else if (opt.kind === 'range') control = rangeSimple(opt, commit);
  else if (opt.kind === 'set') control = setEditor(opt, commit);
  else if (opt.kind === 'counter') control = counterEditor(opt, commit);
  else control = complexEditor(opt, commit);

  const modified = isModified(opt);
  const desc = opt.description ? h('div', { class: 'desc', html: richText(opt.description) }) : null;
  if (desc && opt.description.length > 280) {
    desc.classList.add('is-clamped');
    desc.append(h('button', { type: 'button', class: 'link more', 'aria-expanded': 'false', onclick: (e) => {
      const open = desc.classList.toggle('is-clamped') === false;
      e.currentTarget.setAttribute('aria-expanded', String(open));
      e.currentTarget.textContent = open ? 'Show less' : 'Read more';
    } }, 'Read more'));
  }

  const original = opt.defaultValue !== undefined && opt.kind !== 'complex' ? valueSummary(opt, opt.defaultValue) : null;
  const modeToggle = weighted && !wizard && h('button', {
    type: 'button', class: 'link',
    onclick: () => {
      if (opt.mode === 'weights') {
        // Back to a single value: keep the most likely one.
        opt.mode = 'simple';
        if (!isSimple(opt)) selectOnly(opt, mostLikely(opt));
        commit();
      } else {
        opt.mode = 'weights';
        onChange(opt, true);
      }
    },
  }, opt.mode === 'weights' ? 'Use a single value' : 'Use weighted random');

  return h('article', { class: 'param' + (modified ? ' is-modified' : ''), id: `opt-${opt.uid}`, 'data-uid': opt.uid },
    h('div', { class: 'param-meta' },
      h('h3', { class: 'param-name' },
        modified && h('span', { class: 'mark', role: 'img', 'aria-label': 'Changed' }),
        opt.label),
      !wizard && h('code', { class: 'key' }, opt.key),
      desc,
      h('div', { class: 'param-foot' },
        modified && original !== null && h('span', { class: 'original' }, 'Was ', h('span', { class: 'original-value' }, original)),
        modified && opt.defaultValue !== undefined && h('button', {
          type: 'button', class: 'link quiet', title: 'Back to the value from your file',
          onclick: () => { opt.value = structuredClone(opt.defaultValue); opt.mode = isSimple(opt) ? 'simple' : 'weights'; commit(); },
        }, icon('undo'), 'Reset'),
        modeToggle,
      ),
    ),
    h('div', { class: 'param-control' }, control),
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
