import { providerField } from '../components/provider-field';
import { apiKeyField } from '../components/api-key';
import type { ProviderTask } from '../../providers/profiles';
import { button, chevron, h, select } from '../dom';
import { act, remember, store, type ProviderState, type State } from '../store';
import { addProviderForm, isAdding, startAdding } from './add-provider';

const TYPES = { cli: 'CLI', openai: 'OpenAI-compatible', anthropic: 'Anthropic' };

export function providersView(state: State) {
	return [
		state.providers.length
			? h('ul', { class: 'cards' }, state.providers.map(p => providerCard(p, state)))
			: h('p', { class: 'empty' }, 'No providers yet. Add an AI CLI you are logged in to, or an API with a key.'),
		state.providers.length > 1 && taskProviders(state),
		isAdding() ? addProviderForm(state) : h('button', {
			type: 'button', class: state.providers.length ? 'secondary' : 'primary', onclick: startAdding,
		}, 'Add provider'),
	];
}

const TASKS: [ProviderTask, string][] = [['commit', 'Commit messages'], ['pr', 'Pull requests']];

/** A cheap model can write commits while a stronger one writes pull requests. */
function taskProviders({ providers, tasks }: State): HTMLElement {
	const options = [['', 'Same as active'] as const, ...providers.map(p => [p.id, p.label] as const)];
	return h('div', { class: 'pair' }, TASKS.map(([task, label]) => h('div', { class: 'field' },
		h('label', { for: `task-${task}` }, label),
		select(options, tasks[task].own ? tasks[task].provider : '',
			id => act({ type: 'taskProvider', task, id }), { id: `task-${task}` }))));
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
