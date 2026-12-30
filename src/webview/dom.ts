import type { PanelMessage } from '../panel/messages';
import { act } from './store';

type Child = Node | string | undefined | null | false;
type Children = (Child | Child[])[];
type Listener = (event: never) => void;
type Props = Record<string, string | boolean | undefined | null | Listener>;

/** Set as properties, because the attribute only gives the initial value. */
const PROPERTIES = new Set(['value', 'checked', 'selected', 'disabled']);

/** Builds an element. Text only ever goes in as text, never as markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Children): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (value === undefined || value === null || value === false) {
			continue;
		}
		if (key === 'title') {
			// See tooltip.ts for why this is not a real title.
			el.setAttribute('data-tip', String(value));
		} else if (typeof value === 'function') {
			el.addEventListener(key.slice(2), value as EventListener);
		} else if (key === 'class') {
			el.className = String(value);
		} else if (PROPERTIES.has(key)) {
			Object.assign(el, { [key]: value });
		} else {
			el.setAttribute(key, value === true ? '' : value);
		}
	}
	el.append(...children.flat().filter(c => c !== undefined && c !== null && c !== false) as (Node | string)[]);
	return el;
}

export function button(label: string, message: PanelMessage & { root?: string }, props: Props = {}): HTMLButtonElement {
	return h('button', { type: 'button', ...props, onclick: () => act(message) }, label);
}

export function select<T extends string>(
	options: (readonly [T, string])[],
	value: string | undefined,
	onchange: (value: T) => void,
	props: Props = {},
): HTMLSelectElement {
	return h('select', { ...props, onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value as T) },
		options.map(([id, label]) => h('option', { value: id, selected: id === value }, label)));
}

const SVG = 'http://www.w3.org/2000/svg';

/** A button with a 16 by 16 line drawing. The label is its tooltip and its name. */
export function iconButton(label: string, drawing: string, onclick: () => void, props: Props = {}): HTMLButtonElement {
	const svg = document.createElementNS(SVG, 'svg');
	const path = document.createElementNS(SVG, 'path');
	svg.setAttribute('viewBox', '0 0 16 16');
	svg.setAttribute('aria-hidden', 'true');
	path.setAttribute('d', drawing);
	svg.append(path);
	const el = h('button', { type: 'button', class: 'icon', title: label, 'aria-label': label, ...props, onclick });
	el.append(svg);
	return el;
}

export const chevron = (open: boolean) => h('span', { class: 'chevron', 'aria-hidden': 'true' }, open ? '▾' : '▸');
