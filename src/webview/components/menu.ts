import { h } from '../dom';
import { store } from '../store';

export interface MenuItem {
	label: string;
	title?: string;
	disabled?: boolean;
	onpick: () => void;
}

/** A main button with a second one beside it that opens more choices. Undefined draws a line. */
export function splitButton(id: string, main: HTMLButtonElement, label: string, items: (MenuItem | undefined)[], disabled: boolean): HTMLElement {
	return withMenu(id, 'split', 'primary more', '▾', label, items, disabled, main);
}

/** A small button of its own that opens a menu. */
export function menuButton(id: string, label: string, items: (MenuItem | undefined)[], disabled: boolean): HTMLElement {
	return withMenu(id, 'menu-button', 'icon', '⋯', label, items, disabled);
}

function withMenu(
	id: string, wrapper: string, look: string, sign: string, label: string, items: (MenuItem | undefined)[], disabled: boolean, main?: HTMLElement,
): HTMLElement {
	const open = store.menu === id && !disabled;
	const toggleId = `${id}-more`;
	const close = () => show(undefined, toggleId);
	return h('div', { class: wrapper, 'data-menu': open },
		main,
		h('button', {
			type: 'button', id: toggleId, class: look, disabled, 'aria-label': label, title: label,
			'aria-haspopup': 'menu', 'aria-expanded': String(open),
			onclick: () => open ? close() : show(id, `${id}-item-0`),
			onkeydown: (e: KeyboardEvent) => {
				if (e.key === 'ArrowDown' && !open) {
					e.preventDefault();
					show(id, `${id}-item-0`);
				}
			},
		}, sign),
		open && h('div', { class: 'menu', role: 'menu', 'aria-label': label, onkeydown: (e: KeyboardEvent) => move(e, close) },
			items.map((item, index) => item
				? h('button', {
					type: 'button', role: 'menuitem', id: `${id}-item-${index}`, tabindex: '-1', title: item.title,
					// Not `disabled`, so it can still be reached and say why.
					'aria-disabled': item.disabled ? 'true' : undefined,
					onclick: () => {
						if (!item.disabled) {
							close();
							item.onpick();
						}
					},
				}, item.label)
				: h('div', { class: 'line', role: 'separator' }))));
}

function show(id: string | undefined, focus: string): void {
	store.menu = id;
	store.redraw();
	document.getElementById(focus)?.focus();
}

function move(event: KeyboardEvent, close: () => void): void {
	const items = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="menuitem"]')];
	const at = items.indexOf(document.activeElement as HTMLElement);
	const to = { ArrowDown: at + 1, ArrowUp: at - 1 + items.length, Home: 0, End: items.length - 1 }[event.key];
	if (to !== undefined) {
		event.preventDefault();
		items[to % items.length].focus();
	} else if (event.key === 'Escape' || event.key === 'Tab') {
		event.preventDefault();
		close();
	}
}

/** A click anywhere else closes the menu, and so does leaving the panel. */
export function startMenus(): void {
	const leave = () => {
		if (store.menu) {
			store.menu = undefined;
			store.redraw();
		}
	};
	// While the click is on its way, so what was clicked still gets it.
	document.addEventListener('click', e => {
		if (!(e.target instanceof Element && e.target.closest('[data-menu]'))) {
			leave();
		}
	}, true);
	window.addEventListener('blur', leave);
}
