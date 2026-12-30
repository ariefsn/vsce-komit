import { button, h } from '../dom';
import { act, store, type State } from '../store';
import { combobox } from './combobox';
import { busyLine } from './common';
import { type MenuItem, menuButton } from './menu';
import { startStash } from './stashes';

type Sync = NonNullable<State['sync']>;

const BUSY: Partial<Record<NonNullable<Sync['busy']>, string>> = {
	push: 'Pushing…', pull: 'Pulling…', fetch: 'Fetching…', switch: 'Switching…',
};

/** The branch, and what goes to and comes from its remote. Part of the repository card. */
export function syncBar(state: State): HTMLElement | false {
	const { sync } = state;
	if (!sync) {
		return false;
	}
	const busy = Boolean(sync.busy);
	return h('div', { class: 'sync' },
		combobox({
			id: 'branch',
			label: 'Branch',
			value: state.branch,
			placeholder: 'No branch checked out',
			search: 'Search, or type a new name',
			items: sync.branches.items,
			loading: sync.branches.loading,
			problem: sync.branches.problem,
			what: 'branches',
			custom: name => `Create "${name}"`,
			disabled: busy || Boolean(state.commit?.operation),
			onopen: () => act({ type: 'loadBranches' }),
			onpick: (name, known) => act({ type: known ? 'switchBranch' : 'createBranch', name }),
		}),
		sync.busy && BUSY[sync.busy]
			? h('div', { class: 'row busy', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), BUSY[sync.busy])
			: buttons(state, sync, busy),
		newBranch(sync, busy));
}

function buttons({ commit }: State, sync: Sync, busy: boolean): HTMLElement {
	const { ahead, behind, upstream, published, hasRemote } = sync;
	const changed = commit && commit.staged.total + commit.changes.total > 0;
	const items: MenuItem[] = [
		{ label: 'Fetch', title: 'Looks for new commits without changing your files', disabled: !hasRemote, onpick: () => act({ type: 'fetch' }) },
		{
			label: 'New Branch…', title: 'Starts at the current commit. Your changes come along.',
			onpick: () => {
				store.newBranch = { name: '', seen: sync.branches.proposal?.id ?? 0 };
				store.redraw();
				document.getElementById('new-branch')?.focus();
			},
		},
		{
			label: 'Stash…', title: changed ? 'Puts your changes away for later' : 'There are no changes to stash', disabled: !changed,
			onpick: () => commit && startStash(commit.stashes),
		},
	];
	return h('div', { class: 'row' },
		button(behind ? `Pull ↓${behind}` : 'Pull', { type: 'pull' }, {
			class: 'secondary grow', disabled: busy || !upstream,
			'aria-label': behind ? `Pull ${behind} commits` : 'Pull', title: upstream ? `From ${upstream}` : 'This branch is not on a remote yet',
		}),
		button(ahead ? `Push ↑${ahead}` : 'Push', { type: 'push' }, {
			class: 'secondary grow', disabled: busy || !hasRemote || !sync.branch || (published && !ahead),
			'aria-label': ahead ? `Push ${ahead} commits` : 'Push',
			title: !hasRemote ? 'This repository has no remote' : published ? ahead ? `To ${upstream}` : 'Nothing to push' : 'This branch is not on a remote yet',
		}),
		menuButton('sync', 'More branch actions', items, busy));
}

function newBranch(sync: Sync, busy: boolean): HTMLElement | false {
	const draft = store.newBranch;
	if (!draft) {
		return false;
	}
	const { proposal, proposing } = sync.branches;
	if (proposal && proposal.id > draft.seen) {
		Object.assign(draft, { name: proposal.name, seen: proposal.id });
	}
	const close = () => {
		store.newBranch = undefined;
		store.redraw();
		document.getElementById('sync-more')?.focus();
	};
	const create = () => {
		if (draft.name.trim()) {
			act({ type: 'createBranch', name: draft.name.trim() });
		}
	};
	return h('div', { class: 'field' },
		h('label', { for: 'new-branch' }, 'New branch'),
		h('input', {
			id: 'new-branch', type: 'text', value: draft.name, placeholder: 'feat/short-description', spellcheck: 'false', autocomplete: 'off',
			disabled: proposing,
			oninput: (e: Event) => { draft.name = (e.target as HTMLInputElement).value; },
			onkeydown: (e: KeyboardEvent) => {
				if (e.key === 'Enter') {
					create();
				} else if (e.key === 'Escape') {
					close();
				}
			},
		}),
		proposing
			? busyLine('Finding a name…', { type: 'cancelProposal' })
			: h('div', { class: 'row' },
				h('button', { type: 'button', class: 'primary grow', disabled: busy, onclick: create }, 'Create'),
				button('Generate', { type: 'proposeBranch' }, { class: 'secondary grow', disabled: busy, title: 'Names it after your changes' }),
				h('button', { type: 'button', class: 'link', onclick: close }, 'Cancel')));
}
