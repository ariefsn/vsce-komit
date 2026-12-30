import type { PanelMessage } from '../../panel/messages';
import { button, h, select } from '../dom';
import { act, type State } from '../store';

export function repoBar(state: State, ...below: (HTMLElement | false)[]): HTMLElement {
	return h('div', { class: 'card repo' }, h('div', { class: 'row' },
		state.repos.length > 1
			? select(state.repos.map(r => [r.root, `${[r.name, r.branch].filter(Boolean).join(' · ')} (${r.count})`] as const),
				state.root, root => act({ type: 'selectRepo', root }), { id: 'repo', class: 'grow', 'aria-label': 'Repository' })
			: h('div', { class: 'grow ellipsis' }, h('strong', {}, state.repos[0].name), state.branch && !below.length ? ` · ${state.branch}` : ''),
		state.repos.length > 1 && h('span', { class: 'badge', title: 'Changed files' },
			String(state.repos.find(r => r.root === state.root)?.count ?? 0)),
		button('Refresh', { type: 'refresh' }, { class: 'link' })),
	below);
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
