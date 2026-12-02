// Regen Icons (MIT, github.com/kazdenc/regen-icons): outline set on a 24px grid, stroke = currentColor.
const svgs = import.meta.glob('./icons/*.svg', { query: '?raw', import: 'default', eager: true });

/** Returns an inline SVG icon element. Decorative by default; pass `label` when the icon stands alone. */
export function icon(name, { label } = {}) {
  const svg = svgs[`./icons/${name}.svg`];
  if (!svg) throw new Error(`Unknown icon: ${name}`);
  const el = document.createElement('span');
  el.className = `icon icon-${name}`;
  el.innerHTML = svg;
  if (label) {
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', label);
  }
  return el;
}
