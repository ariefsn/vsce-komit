import type { ProfileField } from '../../providers/fields';
import { h, select } from '../dom';
import { send, store, type ProviderState, type State } from '../store';
import { modelPicker } from './model-picker';
import { leaveOnKey } from './setting-field';

type Defaults = State['defaults'];

const LABELS: Record<ProfileField, string> = {
	label: 'Name',
	baseUrl: 'Base URL',
	model: 'Model',
	maxTokens: 'Max tokens',
	reasoningEffort: 'Reasoning effort',
	messageChars: 'Message length',
};

/** Fields that fall back to a setting when left empty. */
const OPTIONAL: Partial<Record<ProfileField, { placeholder: (defaults: Defaults) => string; hint: string }>> = {
	maxTokens: {
		placeholder: d => `Default: ${d.maxTokens}`,
		hint: 'Raise it for reasoning models that run out before answering.',
	},
	messageChars: {
		placeholder: d => `Default: ${d.messageChars > 0 ? `${d.messageChars} characters` : 'no limit'}`,
		hint: 'Most characters in a commit message, trailers included. 0 for no limit.',
	},
};

const EFFORTS = [['', 'Not sent (model default)'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] as const;

export function providerField(p: ProviderState, field: ProfileField, defaults: Defaults): HTMLElement {
	const id = `p-${p.id}-${field}`;
	const value = p.values[field];
	const save = (next: string) => {
		if (next.trim() !== value) {
			store.redrawAnyway = true;
			send({ type: 'provider', id: p.id, action: 'field', field, value: next });
		}
	};

	if (field === 'model') {
		return h('div', { class: 'field' },
			h('div', { class: 'row' }, h('span', { class: 'label grow' }, LABELS.model),
				// A CLI has a model of its own to fall back to. An API needs one.
				p.type === 'cli' && value !== '' && h('button', { type: 'button', class: 'link', onclick: () => save('') }, 'Use default')),
			modelPicker(p, id));
	}
	if (field === 'reasoningEffort') {
		return h('div', { class: 'field' }, h('label', { for: id }, LABELS.reasoningEffort),
			select([...EFFORTS], value, save, { id }));
	}

	const optional = OPTIONAL[field];
	return h('div', { class: 'field' },
		h('div', { class: 'row' }, h('label', { for: id, class: 'grow' }, LABELS[field]),
			optional && value !== '' && h('button', { type: 'button', class: 'link', onclick: () => save('') }, 'Use default')),
		h('input', {
			id, type: 'text', value, placeholder: optional?.placeholder(defaults), 'data-draft': true,
			inputmode: optional ? 'numeric' : undefined,
			onchange: (e: Event) => save((e.target as HTMLInputElement).value),
			onkeydown: (e: KeyboardEvent) => leaveOnKey(e, value),
		}),
		optional && h('p', { class: 'muted small' }, optional.hint));
}
