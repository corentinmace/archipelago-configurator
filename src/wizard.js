// Simple mode: a step-by-step wizard showing a few options at a time.
import { isModified } from './lib/options.js';
import { h, optionCard, valueSummary } from './ui.js';
import { icon } from './icons.js';

const MAX_PER_STEP = 6;
const WIZARD_KINDS = new Set(['choice', 'toggle', 'range', 'set']);
// Item/location rules, plando, item links… are left to Advanced mode.
const ADVANCED_GROUPS = new Set(['Item & Location Options']);

/** Options worth asking a newcomer about: one-value controls, outside the technical sections. */
function isWizardOption(opt) {
  if (!WIZARD_KINDS.has(opt.kind) || ADVANCED_GROUPS.has(opt.group)) return false;
  return opt.kind !== 'set' || opt.known.length > 0;
}

/** "Game Options" + "Goal Options" -> "Game & Goal Options". */
function joinTitles(names) {
  const strip = (n) => n.replace(/\s+Options$/i, '');
  if (names.length === 1) return names[0];
  const allOptions = names.every((n) => /\s+Options$/i.test(n));
  const parts = names.map(strip);
  const joined = parts.length === 2 ? parts.join(' & ') : `${parts.slice(0, -1).join(', ')} & ${parts.at(-1)}`;
  return allOptions ? `${joined} Options` : joined;
}

/**
 * Steps: small neighbouring sections are merged (up to MAX_PER_STEP options), large ones are split
 * into balanced parts, so a long template does not turn into dozens of tiny steps.
 */
export function buildSteps(player) {
  const steps = [{ type: 'player', title: 'You' }];
  const multi = player.gameSections.length > 1;
  for (const section of player.gameSections) {
    const groups = [];
    for (const o of section.options.filter(isWizardOption)) {
      const last = groups.at(-1);
      if (last && last.name === o.group) last.options.push(o);
      else groups.push({ name: o.group, options: [o] });
    }
    let pending = [];
    const flush = () => {
      if (!pending.length) return;
      const title = joinTitles(pending.map((g) => g.name));
      steps.push({ type: 'options', title: multi ? `${section.name}: ${title}` : title, groups: pending });
      pending = [];
    };
    for (const g of groups) {
      if (g.options.length > MAX_PER_STEP) {
        flush();
        const parts = Math.ceil(g.options.length / MAX_PER_STEP);
        const size = Math.ceil(g.options.length / parts);
        for (let i = 0; i < parts; i++) {
          const base = multi ? `${section.name}: ${g.name}` : g.name;
          steps.push({ type: 'options', title: `${base} (${i + 1}/${parts})`, groups: [{ name: g.name, options: g.options.slice(i * size, (i + 1) * size) }] });
        }
        continue;
      }
      const count = pending.reduce((n, p) => n + p.options.length, 0);
      if (count + g.options.length > MAX_PER_STEP) flush();
      pending.push(g);
    }
    flush();
  }
  for (const s of steps) if (s.groups) s.options = s.groups.flatMap((g) => g.options);
  steps.push({ type: 'summary', title: 'Review & export' });
  return steps;
}

export function advancedOnlyCount(player) {
  return player.gameSections.reduce((n, s) => n + s.options.filter((o) => !isWizardOption(o)).length, 0);
}

/**
 * Renders the wizard into `app`.
 * ctx: { player, players, active, step, visited:Set<title>, goTo(step), selectPlayer(i), onOptionChange,
 *        onPlayerChange, exportFile, openAdvanced }
 */
export function renderWizard(app, ctx) {
  const { player: p } = ctx;
  const steps = buildSteps(p);
  const step = Math.min(ctx.step, steps.length - 1);
  const current = steps[step];
  ctx.visited.add(current.title);

  const nav = h('ol', { class: 'index' }, steps.map((s, i) => {
    const changed = s.options ? s.options.filter(isModified).length : 0;
    const seen = ctx.visited.has(s.title) && i !== step;
    const count = s.options ? (changed ? `${changed}/${s.options.length}` : String(s.options.length)) : '';
    return h('li', {},
      h('button', {
        type: 'button',
        class: 'index-item' + (i === step ? ' is-on' : '') + (seen ? ' is-seen' : '') + (changed ? ' has-changes' : ''),
        'aria-current': i === step ? 'step' : null,
        onclick: () => ctx.goTo(i),
      },
      h('span', { class: 'index-num' }, seen ? icon('check', { label: 'Seen' }) : String(i + 1)),
      h('span', { class: 'index-title', title: s.title }, s.title),
      h('span', { class: 'index-count', title: changed ? `${changed} changed of ${s.options.length}` : null }, count)));
  }));

  let body;
  if (current.type === 'player') body = playerStep(p, ctx);
  else if (current.type === 'summary') body = summaryStep(p, steps, ctx);
  else {
    body = current.groups.map((g) => h('section', { class: 'sheet' },
      current.groups.length > 1 && h('h2', { class: 'sheet-sub' }, g.name),
      g.options.map((o) => optionCard(o, ctx.onOptionChange, { wizard: true }))));
  }

  const changedHere = current.options ? current.options.filter(isModified).length : 0;
  const isLast = step === steps.length - 1;
  const footer = h('footer', { class: 'wizard-foot' },
    h('button', { type: 'button', class: 'btn', disabled: step === 0, onclick: () => ctx.goTo(step - 1) }, icon('arrow-left'), 'Back'),
    h('span', { class: 'wizard-progress' }, `Step ${step + 1} of ${steps.length}`),
    !isLast && current.type !== 'player' && h('button', { type: 'button', class: 'link quiet', onclick: () => ctx.goTo(steps.length - 1) }, 'Skip to review'),
    !isLast && h('button', { type: 'button', class: 'btn btn-primary', onclick: () => ctx.goTo(step + 1) }, 'Next', icon('arrow-right')),
  );

  app.className = 'wizard';
  app.replaceChildren(
    h('aside', { class: 'sidebar' },
      ctx.players.length > 1 && h('div', { class: 'tabs', role: 'tablist' }, ctx.players.map((pl, i) => h('button', {
        type: 'button', role: 'tab', 'aria-selected': String(i === ctx.active), class: i === ctx.active ? 'is-on' : '', onclick: () => ctx.selectPlayer(i),
      }, pl.name || `Player ${i + 1}`))),
      h('div', { class: 'side-head' }, h('strong', {}, p.games.map((g) => g.name).join(', '))),
      h('label', { class: 'step-select' },
        h('span', {}, 'Step'),
        h('select', { class: 'select', 'aria-label': 'Go to step', onchange: (e) => ctx.goTo(+e.target.value) },
          steps.map((s, i) => h('option', { value: i, selected: i === step }, `${i + 1}. ${s.title}`)))),
      nav,
    ),
    h('section', { class: 'wizard-main' },
      h('div', { class: 'wizard-inner' },
        h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Progress', 'aria-valuemin': 1, 'aria-valuemax': steps.length, 'aria-valuenow': step + 1 },
          h('span', { style: `width:${((step + 1) / steps.length) * 100}%` })),
        h('header', { class: 'sheet-head' },
          h('span', { class: 'sheet-num' }, String(step + 1)),
          h('h1', {}, current.title),
          current.options && h('span', { class: 'sheet-count' },
            `${current.options.length} option${current.options.length > 1 ? 's' : ''}`,
            changedHere ? ` · ${changedHere} changed` : '')),
        stepIntro(current),
        body,
        footer,
      ),
    ),
  );
}

function stepIntro(step) {
  if (step.type === 'player') return h('p', { class: 'lead' }, 'A few options at a time. Every option keeps the value from your file: change only what you care about.');
  if (step.type === 'summary') return h('p', { class: 'lead' }, 'Everything you changed, next to its original value. Export the file and send it to whoever hosts the game.');
  return null;
}

function playerStep(p, ctx) {
  const count = h('span', { class: 'count' + (p.name.length > 16 ? ' is-bad' : '') }, `${p.name.length}/16`);
  return h('section', { class: 'sheet' },
    h('div', { class: 'param' },
      h('div', { class: 'param-meta' },
        h('h3', { class: 'param-name' }, h('label', { for: 'player-name' }, 'Player name')),
        h('div', { class: 'desc' }, h('p', {}, 'The name other players see, 16 characters at most. ', h('code', {}, '{number}'), ' becomes a number when several players share a name.'))),
      h('div', { class: 'param-control' },
        h('div', { class: 'field-row' },
          h('input', {
            id: 'player-name', type: 'text', class: 'text text-lg', value: p.name, maxlength: 64, autocomplete: 'off',
            oninput: (e) => {
              p.name = e.target.value;
              count.textContent = `${p.name.length}/16`;
              count.classList.toggle('is-bad', p.name.length > 16);
              ctx.onPlayerChange();
            },
          }),
          count),
        p.name.length > 16 && h('p', { class: 'warn' }, icon('alert-triangle'), 'Archipelago cuts names longer than 16 characters.'))),
    h('div', { class: 'param' },
      h('div', { class: 'param-meta' }, h('h3', { class: 'param-name' }, p.games.length > 1 ? 'Games' : 'Game'),
        h('div', { class: 'desc' }, h('p', {}, 'Read from your file.'))),
      h('div', { class: 'param-control' }, h('p', { class: 'value-text' }, p.games.map((g) => g.name).join(', ')))),
  );
}

function summaryStep(p, steps, ctx) {
  const rows = [];
  steps.forEach((s, i) => {
    if (!s.options) return;
    for (const o of s.options.filter(isModified)) {
      rows.push(h('tr', {},
        h('th', { scope: 'row' }, h('span', { class: 'recap-name' }, h('span', { class: 'mark', role: 'img', 'aria-label': 'Changed' }), h('button', { type: 'button', class: 'opt-link', onclick: () => ctx.goTo(i) }, o.label))),
        h('td', { class: 'now' }, valueSummary(o)),
        h('td', { class: 'was' }, valueSummary(o, o.defaultValue))));
    }
  });
  const extra = advancedOnlyCount(p);
  return h('section', { class: 'sheet' },
    h('dl', { class: 'facts' },
      h('div', {}, h('dt', {}, 'Player'), h('dd', {}, p.name || '(no name)')),
      h('div', {}, h('dt', {}, 'Game'), h('dd', {}, p.games.map((g) => g.name).join(', '))),
      h('div', {}, h('dt', {}, 'Changed'), h('dd', {}, String(rows.length)))),
    rows.length
      ? h('table', { class: 'recap' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Option'), h('th', { scope: 'col' }, 'Now'), h('th', { scope: 'col' }, 'Was'))),
        h('tbody', {}, rows))
      : h('p', { class: 'note' }, 'You kept every value from your file.'),
    h('div', { class: 'recap-actions' },
      h('button', { type: 'button', class: 'btn btn-primary btn-lg', onclick: ctx.exportFile }, icon('download'), 'Export my YAML'),
      h('button', { type: 'button', class: 'link quiet', onclick: ctx.openAdvanced }, 'Fine-tune everything in Advanced mode')),
    extra > 0 && h('p', { class: 'note' }, `${extra} technical options (item rules, plando, item links…) are only shown in Advanced mode.`),
  );
}
