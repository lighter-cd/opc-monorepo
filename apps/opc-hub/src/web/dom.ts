type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

function append(node: Node, child: Child): void {
  if (child === null || child === undefined || child === false) return;
  node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
}

export function h(tag: string, props: Props = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'dataset' && typeof value === 'object') {
      Object.assign(node.dataset, value as Record<string, string>);
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign(node.style, value as Record<string, string>);
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === 'value' && node instanceof HTMLInputElement) {
      node.value = String(value);
    } else if (key === 'checked' && node instanceof HTMLInputElement) {
      node.checked = Boolean(value);
    } else if (value === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children) append(node, child);
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(tag: string, props: Record<string, string | number> = {}, ...children: SVGElement[]): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, String(value));
  for (const child of children) node.appendChild(child);
  return node;
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function badge(label: string, tone: string): HTMLSpanElement {
  return h('span', { class: `badge ${tone}` }, h('span', { class: 'bdot' }), label);
}

export function toastElement(root: HTMLElement, message: string, kind: 'ok' | 'bad' | 'info' = 'info'): void {
  root.textContent = message;
  root.className = `toast ${kind === 'info' ? '' : kind}`;
  root.hidden = false;
  const timer = window.setTimeout(() => {
    root.hidden = true;
  }, kind === 'bad' ? 7000 : 3500);
  root.dataset.timer = String(timer);
}
