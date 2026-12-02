// Simple mode: a step-by-step wizard showing a few options at a time.
import { isModified } from './lib/options.js';
import { h, optionCard, valueSummary } from './ui.js';

const PER_STEP = 5;
const WIZARD_KINDS = new Set(['choice', 'toggle', 'range', 'set']);
// Item/location rules, plando, item links… are left to Advanced mode.
const ADVANCED_GROUPS = new Set(['Item & Location Options']);

/** Options worth asking a newcomer about: one-value controls, outside the technical sections. */
function isWizardOption(opt) {
  if (!WIZARD_KINDS.has(opt.kind) || ADVANCED_GROUPS.has(opt.group)) return false;
  return opt.kind !== 'set' || opt.known.length > 0;
}

export function buildSteps(player) {
  const steps = [{ type: 'player', title: 'You' }];
  const multi = player.gameSections.length > 1;
  for (const section of player.gameSections) {
    const groups = new Map();
    for (const o of section.options.filter(isWizardOption)) {
      if (!groups.has(o.group)) groups.set(o.group, []);
      groups.get(o.group).push(o);
    }
    for (const [group, opts] of groups) {
      const parts = Math.ceil(opts.length / PER_STEP);
      for (let i = 0; i < parts; i++) {
        const base = multi ? `${section.name} · ${group}` : group;
        steps.push({
          type: 'options',
          title: parts > 1 ? `${base} (${i + 1}/${parts})` : base,
          options: opts.slice(i * PER_STEP, (i + 1) * PER_STEP),
        });
      }
    }
  }
  steps.push({ type: 'summary', title: 'Review & export' });
  return steps;
}

export function advancedOnlyCount(player) {
  return player.gameSections.reduce((n, s) => n + s.options.filter((o) => !isWizardOption(o)).length, 0);
}

/**
 * Renders the wizard into `app`.
 * ctx: { player, players, active, step, goTo(step), selectPlayer(i), onOptionChange, onPlayerChange, exportFile, openAdvanced }
 */
export function renderWizard(app, ctx) {
  const { player: p } = ctx;
  const steps = buildSteps(p);
  const step = Math.min(ctx.step, steps.length - 1);
  const current = steps[step];

  const nav = h('ol', { class: 'steps' }, steps.map((s, i) => {
    const changed = s.type === 'options' ? s.options.filter(isModified).length : 0;
    return h('li', {},
      h('button', {
        type: 'button',
        class: 'step-link' + (i === step ? ' is-on' : '') + (i < step ? ' is-done' : ''),
        'aria-current': i === step ? 'step' : null,
        onclick: () => ctx.goTo(i),
      },
      h('span', { class: 'step-num' }, i < step ? '✓' : String(i + 1)),
      h('span', { class: 'step-title' }, s.title),
      changed ? h('span', { class: 'badge badge-mod' }, String(changed)) : null));
  }));

  let body;
  if (current.type === 'player') body = playerStep(p, ctx);
  else if (current.type === 'summary') body = summaryStep(p, steps, ctx);
  else {
    body = h('div', { class: 'wizard-cards' },
      current.options.map((o) => optionCard(o, ctx.onOptionChange, { wizard: true })));
  }

  const isLast = step === steps.length - 1;
  const footer = h('footer', { class: 'wizard-foot' },
    h('button', { type: 'button', class: 'btn', disabled: step === 0, onclick: () => ctx.goTo(step - 1) }, '← Back'),
    h('span', { class: 'wizard-progress' }, `Step ${step + 1} of ${steps.length}`),
    !isLast && current.type !== 'player' && h('button', { type: 'button', class: 'link', onclick: () => ctx.goTo(steps.length - 1) }, 'Keep defaults for the rest'),
    !isLast && h('button', { type: 'button', class: 'btn btn-primary', onclick: () => ctx.goTo(step + 1) }, 'Next →'),
  );

  app.className = 'wizard';
  app.replaceChildren(
    h('aside', { class: 'sidebar' },
      ctx.players.length > 1 && h('div', { class: 'tabs' }, ctx.players.map((pl, i) => h('button', {
        type: 'button', class: i === ctx.active ? 'is-on' : '', onclick: () => ctx.selectPlayer(i),
      }, pl.name || `Player ${i + 1}`))),
      h('div', { class: 'wizard-game' }, h('span', {}, p.games.length > 1 ? 'Games' : 'Game'), h('strong', {}, p.games.map((g) => g.name).join(', '))),
      nav,
    ),
    h('section', { class: 'wizard-main' },
      h('div', { class: 'wizard-inner' },
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 1, 'aria-valuemax': steps.length, 'aria-valuenow': step + 1 },
          h('span', { style: `width:${((step + 1) / steps.length) * 100}%` })),
        h('h1', { class: 'wizard-title' }, current.title),
        stepIntro(current),
        body,
        footer,
      ),
    ),
  );
}

function stepIntro(step) {
  if (step.type === 'player') return h('p', { class: 'wizard-lead' }, 'Let’s set up your game, a few options at a time. Every option keeps the value from your file: change only what you care about.');
  if (step.type === 'summary') return h('p', { class: 'wizard-lead' }, 'Here is what you changed. Export the file and send it to whoever hosts the game.');
  return null;
}

function playerStep(p, ctx) {
  const count = h('span', { class: 'count' + (p.name.length > 16 ? ' is-bad' : '') }, `${p.name.length}/16`);
  return h('div', { class: 'card is-wizard' },
    h('label', { class: 'field' },
      h('span', {}, 'Your player name ', count),
      h('input', {
        type: 'text', class: 'text text-lg', value: p.name, maxlength: 64,
        oninput: (e) => {
          p.name = e.target.value;
          count.textContent = `${p.name.length}/16`;
          count.classList.toggle('is-bad', p.name.length > 16);
          ctx.onPlayerChange();
        },
      }),
      h('small', {}, 'This is the name other players will see. 16 characters max. {number} is replaced by a number if several players share the same name.'),
    ),
  );
}

function summaryStep(p, steps, ctx) {
  const rows = [];
  steps.forEach((s, i) => {
    if (s.type !== 'options') return;
    for (const o of s.options.filter(isModified)) {
      rows.push(h('li', {},
        h('button', { type: 'button', class: 'recap-item', onclick: () => ctx.goTo(i) },
          h('span', { class: 'recap-label' }, o.label),
          h('span', { class: 'recap-value' }, valueSummary(o)))));
    }
  });
  const extra = advancedOnlyCount(p);
  return h('div', { class: 'card is-wizard' },
    h('dl', { class: 'recap-head' },
      h('dt', {}, 'Player'), h('dd', {}, p.name || '(no name)'),
      h('dt', {}, 'Game'), h('dd', {}, p.games.map((g) => g.name).join(', '))),
    rows.length
      ? h('ul', { class: 'recap' }, rows)
      : h('p', { class: 'note' }, 'You kept all the default values.'),
    h('div', { class: 'recap-actions' },
      h('button', { type: 'button', class: 'btn btn-primary', onclick: ctx.exportFile }, 'Export my YAML'),
      h('button', { type: 'button', class: 'link', onclick: ctx.openAdvanced }, 'Fine-tune everything in Advanced mode')),
    extra > 0 && h('p', { class: 'note' }, `${extra} technical options (item rules, plando, item links…) are only shown in Advanced mode.`),
  );
}
