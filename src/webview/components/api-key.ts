import { h } from '../dom';
import { send, store, type ProviderState } from '../store';

/** Keys being typed. In memory only: never in the saved state, and gone once sent. */
const typed = new Map<string, string>();

export const peekKey = (id: string) => typed.get(id)?.trim() ?? '';

/** Reads a key and forgets it. */
export const takeKey = (id: string) => {
	const key = peekKey(id);
	typed.delete(id);
	return key;
};

export function keyInput(id: string, elementId: string, placeholder: string, onenter: () => void): HTMLInputElement {
	return h('input', {
		id: elementId, type: 'password', value: typed.get(id) ?? '', placeholder, autocomplete: 'off', spellcheck: 'false',
		oninput: (e: Event) => typed.set(id, (e.target as HTMLInputElement).value),
		onkeydown: (e: KeyboardEvent) => {
			if (e.key === 'Enter') {
				onenter();
			}
		},
	});
}

export function apiKeyField(p: ProviderState): HTMLElement {
	const id = `p-${p.id}-key`;
	const isSet = p.key === 'set';
	const save = () => {
		const value = takeKey(p.id);
		if (value) {
			send({ type: 'provider', id: p.id, action: 'saveKey', value });
		}
		store.redraw();
	};
	return h('div', { class: 'field' },
		h('div', { class: 'row' }, h('label', { for: id, class: 'grow' }, 'API key'),
			isSet && h('button', {
				type: 'button', class: 'link', 'aria-label': `Remove API key of ${p.label}`,
				onclick: () => send({ type: 'provider', id: p.id, action: 'removeKey' }),
			}, 'Remove')),
		h('div', { class: 'row' },
			keyInput(p.id, id, isSet ? 'Set. Type to replace' : 'Not set', save),
			h('button', { type: 'button', class: 'secondary', 'aria-label': `Save API key of ${p.label}`, onclick: save }, 'Save')),
		h('p', { class: 'muted small' }, 'Stored in the OS keychain, never in settings.json.'));
}
