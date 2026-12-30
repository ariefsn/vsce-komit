import { h } from '../dom';
import { store } from '../store';

interface Options {
	id: string;
	label: string;
	value: string;
	/** Shown while nothing is chosen. */
	placeholder: string;
	items: string[];
	loading?: boolean;
	problem?: string;
	disabled?: boolean;
	/** Shown in the empty search box. */
	search?: string;
	/** What the list holds, for its messages. */
	what?: string;
	/** How the choice for something typed that is not in the list reads. */
	custom?: (typed: string) => string;
	/** Asked to fetch the items, each time the list opens. */
	onopen: () => void;
	/** `known` is false for something typed that is not in the list. */
	onpick: (value: string, known: boolean) => void;
}

/** The one list that is open. Kept here, because every redraw builds new elements. */
let open: { id: string; query: string; active: number } | undefined;

/** Enough to scroll through. Typing narrows a longer list down. */
const MAX_SHOWN = 100;

/** A dropdown that can be searched, and that takes a value the list does not have. */
export function combobox(o: Options): HTMLElement {
	if (open?.id !== o.id || o.disabled) {
		return h('button', {
			type: 'button', id: o.id, class: 'combo', disabled: o.disabled, role: 'combobox', 'aria-expanded': 'false',
			'aria-haspopup': 'listbox', 'aria-label': `${o.label}: ${o.value || o.placeholder}`,
			onclick: () => show(o),
			onkeydown: (e: KeyboardEvent) => {
				if (e.key === 'ArrowDown') {
					e.preventDefault();
					show(o);
				}
			},
		}, h('span', { class: o.value ? 'ellipsis' : 'ellipsis muted' }, o.value || o.placeholder));
	}

	const { query } = open;
	const choices = narrow(o.items, query);
	const active = Math.min(open.active, choices.length - 1);
	const listId = `${o.id}-list`;
	return h('div', { class: 'combo-open' },
		h('input', {
			id: o.id, type: 'text', value: query, placeholder: o.search ?? 'Search, or type a name', role: 'combobox', autocomplete: 'off',
			'aria-label': o.label, 'aria-expanded': 'true', 'aria-controls': listId,
			'aria-activedescendant': active >= 0 ? `${listId}-${active}` : undefined,
			oninput: (e: Event) => {
				open = { id: o.id, query: (e.target as HTMLInputElement).value, active: 0 };
				store.redraw();
			},
			onkeydown: (e: KeyboardEvent) => onKey(e, o, choices, active),
			onblur: (e: FocusEvent) => {
				// Replacing the element during a redraw also blurs it. Only a real move away closes the list.
				if ((e.target as HTMLElement).isConnected && document.hasFocus()) {
					setTimeout(() => {
						if (open?.id === o.id && document.activeElement?.id !== o.id) {
							close();
						}
					});
				}
			},
		}),
		h('ul', { class: 'combo-list', role: 'listbox', id: listId, 'aria-label': o.label, 'data-scroll': listId },
			choices.map((choice, i) => h('li', {
				id: `${listId}-${i}`, role: 'option', 'aria-selected': String(choice === o.value), class: i === active ? 'active' : '',
				// Before the blur that a click would cause.
				onmousedown: (e: Event) => {
					e.preventDefault();
					pick(o, choice);
				},
			}, o.items.includes(choice) ? choice : o.custom?.(choice) ?? `Use "${choice}"`)),
			note(o, choices.length)));
}

function narrow(items: string[], query: string): string[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const found = items.filter(item => words.every(w => item.toLowerCase().includes(w))).slice(0, MAX_SHOWN);
	const typed = query.trim();
	return typed && !items.includes(typed) ? [...found, typed] : found;
}

function note(o: Options, shown: number): HTMLElement | false {
	const text = o.loading ? `Loading ${o.what ?? 'models'}…`
		: o.problem ? `Could not load the list: ${o.problem} You can still type a name.`
			: shown === 0 ? 'No list available. Type a name and press Enter.' : '';
	return text !== '' && h('li', { class: 'muted small note-row', role: 'presentation' }, text);
}

function onKey(e: KeyboardEvent, o: Options, choices: string[], active: number): void {
	const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
	if (step && open && choices.length) {
		e.preventDefault();
		open.active = (active + step + choices.length) % choices.length;
		store.redraw();
		document.getElementById(`${o.id}-list-${open.active}`)?.scrollIntoView({ block: 'nearest' });
	} else if (e.key === 'Enter' && choices[active]) {
		e.preventDefault();
		pick(o, choices[active]);
	} else if (e.key === 'Escape') {
		e.preventDefault();
		close();
		document.getElementById(o.id)?.focus();
	}
}

function show(o: Options): void {
	open = { id: o.id, query: '', active: 0 };
	o.onopen();
	store.redraw();
	document.getElementById(o.id)?.focus();
}

function pick(o: Options, value: string): void {
	open = undefined;
	if (value !== o.value) {
		o.onpick(value, o.items.includes(value));
	}
	store.redraw();
	document.getElementById(o.id)?.focus();
}

function close(): void {
	open = undefined;
	store.redraw();
}
