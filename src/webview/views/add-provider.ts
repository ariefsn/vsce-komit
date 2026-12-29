import { keyInput, peekKey, takeKey } from '../components/api-key';
import { h, select } from '../dom';
import { act, openTab, send, store, type State } from '../store';

const CUSTOM = 'custom';
const KEY = 'new-provider';

/** What is filled in so far, or undefined while the form is closed. */
let form: { kind: string; label: string; baseUrl: string } | undefined;

export function startAdding(): void {
	form = { kind: '', label: '', baseUrl: '' };
	send({ type: 'findPresets' });
	openTab('providers');
}

export const isAdding = () => form !== undefined;

export function addProviderForm({ presets }: State): HTMLElement | false {
	if (!form) {
		return false;
	}
	const found = presets.cli.filter(p => p.detected);
	const missing = presets.cli.filter(p => !p.detected);
	form.kind ||= found[0]?.id ?? (presets.searched ? presets.hosted[0].id : '');
	const { kind } = form;
	const preset = [...presets.cli, ...presets.hosted].find(p => p.id === kind);
	const needsKey = kind !== '' && preset?.type !== 'cli';

	const add = () => {
		store.openWhenAdded = true;
		act({ type: 'addProvider', preset: preset?.id, label: form?.label, baseUrl: form?.baseUrl, apiKey: peekKey(KEY) });
	};
	return h('section', { class: 'card details add', 'aria-label': 'Add provider' },
		h('div', { class: 'field' }, h('label', { for: 'new-kind' }, 'Provider'),
			kindSelect(kind, found, missing, presets.hosted)),
		kind === CUSTOM && textField('label', 'Name', 'My Gateway'),
		kind === CUSTOM && textField('baseUrl', 'Base URL (OpenAI-compatible)', 'https://example.com/v1'),
		preset?.type === 'cli' && h('p', { class: 'muted small' }, preset.detected
			? 'Uses the login of the CLI, so it needs no API key.'
			: `"${preset.detail}" was not found on this machine. Install it and log in before using it.`),
		needsKey && h('div', { class: 'field' }, h('label', { for: 'new-key' }, 'API key'),
			keyInput(KEY, 'new-key', /localhost/.test(preset?.detail ?? form.baseUrl) ? 'Leave empty if your server needs none' : '', add)),
		h('div', { class: 'row' },
			h('button', { type: 'button', class: 'primary grow', disabled: !kind, onclick: add }, 'Add'),
			h('button', { type: 'button', class: 'secondary grow', onclick: cancel }, 'Cancel')));
}

type Presets = State['presets']['cli'];

function kindSelect(kind: string, found: Presets, missing: Presets, hosted: Presets): HTMLElement {
	const el = select([], kind, value => {
		if (form) {
			form.kind = value;
			store.redraw();
		}
	}, { id: 'new-kind' });
	const group = (label: string, list: Presets) => list.length > 0 && h('optgroup', { label },
		list.map(p => h('option', { value: p.id, selected: p.id === kind }, p.label)));
	el.append(...[
		group('Installed on this machine', found),
		group('API providers', hosted),
		h('optgroup', { label: 'Other' }, h('option', { value: CUSTOM, selected: kind === CUSTOM }, 'Custom (OpenAI-compatible)')),
		group('CLI agents not found', missing),
	].filter(g => g !== false));
	return el;
}

function textField(field: 'label' | 'baseUrl', label: string, placeholder: string): HTMLElement {
	return h('div', { class: 'field' }, h('label', { for: `new-${field}` }, label), h('input', {
		id: `new-${field}`, type: 'text', value: form![field], placeholder,
		oninput: (e: Event) => { form![field] = (e.target as HTMLInputElement).value; },
	}));
}

function cancel(): void {
	takeKey(KEY);
	form = undefined;
	store.openWhenAdded = false;
	store.redraw();
}

/**
 * Called with each new state. The form stays up until the provider is there,
 * because a custom one can be turned down for its name or address. Then it
 * makes way for the provider itself, opened so a model can be picked.
 */
export function noticeAdded(previous: State | undefined, next: State): void {
	if (!store.openWhenAdded || !previous || next.providers.length <= previous.providers.length) {
		return;
	}
	const known = new Set(previous.providers.map(p => p.id));
	store.expanded = next.providers.find(p => !known.has(p.id))?.id ?? store.expanded;
	store.openWhenAdded = false;
	takeKey(KEY);
	form = undefined;
}
