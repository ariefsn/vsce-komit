import type { PanelMessage } from '../../panel/messages';
import { button, h, select } from '../dom';
import { act, type State } from '../store';

export function repoBar(state: State): HTMLElement {
	return h('div', { class: 'row card repo' },
		state.repos.length > 1
			? select(state.repos.map(r => [r.root, `${[r.name, r.branch].filter(Boolean).join(' · ')} (${r.count})`] as const),
				state.root, root => act({ type: 'selectRepo', root }), { id: 'repo', class: 'grow', 'aria-label': 'Repository' })
			: h('div', { class: 'grow ellipsis' }, h('strong', {}, state.repos[0].name), state.branch ? ` · ${state.branch}` : ''),
		button('Refresh', { type: 'refresh' }, { class: 'link' }));
}

export function providerLine({ provider }: State): HTMLElement {
	if (!provider) {
		return h('div', { class: 'row muted' }, h('span', { class: 'grow' }, 'No provider yet'),
			button('Add provider', { type: 'addProvider' }, { class: 'link' }));
	}
	return h('div', { class: 'row muted' },
		button(provider.label, { type: 'command', value: 'komit.selectProvider' }, { class: 'link ellipsis', title: 'Switch provider' }),
		h('span', {}, '·'),
		button(provider.model, { type: 'command', value: 'komit.selectModel' }, { class: 'link ellipsis', title: 'Change model' }));
}

/** Why there is nothing to work on, or undefined when there is. */
export function unavailable(state: State): HTMLElement | undefined {
	if (!state.gitAvailable) {
		return h('p', { class: 'empty' }, 'The built-in Git extension is turned off. Turn it on and reload the window.');
	}
	if (!state.repos.length) {
		return h('p', { class: 'empty' }, 'No Git repository is open. Open a folder that has one.');
	}
	return undefined;
}

export function busyLine(label: string, cancel: PanelMessage): HTMLElement {
	return h('div', { class: 'row busy', role: 'status' },
		h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { class: 'grow' }, label),
		button('Cancel', cancel, { class: 'secondary' }));
}
