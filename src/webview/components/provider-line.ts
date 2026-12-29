import { h, select } from '../dom';
import { act, type State } from '../store';
import { startAdding } from '../views/add-provider';
import { modelPicker } from './model-picker';

/** Which provider and model write the text, below the main button of a tab. */
export function providerLine({ providers }: State, busy: boolean): HTMLElement {
	const active = providers.find(p => p.active);
	if (!providers.length) {
		return h('div', { class: 'row muted' }, h('span', { class: 'grow' }, 'No provider yet'),
			h('button', { type: 'button', class: 'link', onclick: startAdding }, 'Add provider'));
	}
	const options = providers.map(p => [p.id, p.label] as const);
	return h('div', { class: 'pair' },
		h('div', { class: 'field' }, h('label', { for: 'use-provider' }, 'Provider'),
			select(active ? options : [['', 'Pick one'] as const, ...options], active?.id ?? '',
				id => id && act({ type: 'provider', id, action: 'activate' }), { id: 'use-provider', disabled: busy })),
		active && h('div', { class: 'field' }, h('span', { class: 'label' }, 'Model'), modelPicker(active, 'use-model', busy)));
}
