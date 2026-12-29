import { providerField } from '../components/provider-field';
import { apiKeyField } from '../components/api-key';
import { button, chevron, h } from '../dom';
import { remember, store, type ProviderState, type State } from '../store';
import { addProviderForm, isAdding, startAdding } from './add-provider';

const TYPES = { cli: 'CLI', openai: 'OpenAI-compatible', anthropic: 'Anthropic' };

export function providersView(state: State) {
	return [
		state.providers.length
			? h('ul', { class: 'cards' }, state.providers.map(p => providerCard(p, state)))
			: h('p', { class: 'empty' }, 'No providers yet. Add an AI CLI you are logged in to, or an API with a key.'),
		isAdding() ? addProviderForm(state) : h('button', {
			type: 'button', class: state.providers.length ? 'secondary' : 'primary', onclick: startAdding,
		}, 'Add provider'),
	];
}

function providerCard(p: ProviderState, state: State): HTMLElement {
	const open = store.expanded === p.id;
	const detail = p.type === 'cli' ? p.command : p.values.baseUrl;
	return h('li', { class: p.active ? 'card active' : 'card' },
		h('button', {
			type: 'button', class: 'summary', id: `card-${p.id}`, 'aria-expanded': String(open),
			onclick: () => {
				store.expanded = open ? null : p.id;
				remember();
				store.redraw();
			},
		},
			chevron(open),
			h('span', { class: 'grow' },
				h('span', { class: 'title' }, p.label, p.active && h('span', { class: 'badge' }, 'Active')),
				h('span', { class: 'muted small ellipsis' }, [TYPES[p.type], p.values.model, detail].filter(Boolean).join(' · ')))),
		open && h('div', { class: 'details' },
			p.fields.flatMap(field => [
				providerField(p, field, state.defaults),
				field === 'baseUrl' && apiKeyField(p),
			]),
			h('div', { class: 'row' },
				!p.active && button('Activate', { type: 'provider', id: p.id, action: 'activate' }, { class: 'primary grow' }),
				button('Delete', { type: 'provider', id: p.id, action: 'delete' }, { class: 'secondary grow' }))));
}
