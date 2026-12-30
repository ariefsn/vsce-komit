import { busyLine, repoBar, unavailable } from '../components/common';
import { fileGroup } from '../components/file-group';
import { splitButton } from '../components/menu';
import { providerLine } from '../components/provider-line';
import { syncBar } from '../components/sync-bar';
import { button, h } from '../dom';
import { act, later, send, store, type CommitState, type State } from '../store';

export function commitView(state: State) {
	const problem = unavailable(state);
	if (problem || !state.commit) {
		return [problem];
	}
	const c = state.commit;
	const empty = c.staged.total + c.changes.total === 0;
	const busy = c.generating || Boolean(state.sync?.busy);
	return [
		repoBar(state, syncBar(state)),
		c.conflicts > 0 && h('p', { class: 'note' }, `${c.conflicts} file${c.conflicts === 1 ? ' has' : 's have'} conflicts. Resolve them in Source Control first.`),
		fileGroup('staged', c.staged),
		fileGroup('changes', c.changes),
		h('label', { for: 'message' }, 'Message'),
		messageBox(state, c, busy),
		c.generating
			? busyLine('Generating message…', { type: 'cancel' })
			: h('div', { class: 'row' },
				button('Generate', { type: 'generate' }, { class: 'secondary grow', disabled: busy || empty }),
				button('Regenerate', { type: 'regenerate' }, {
					class: 'secondary grow', disabled: busy || empty, title: 'Ask for a different take on the same changes',
				})),
		commitButton(c, busy, empty, Boolean(state.sync?.hasRemote)),
		providerLine(state, 'commit', busy),
	];
}

function commitButton(c: CommitState, busy: boolean, empty: boolean, canPush: boolean): HTMLElement {
	return splitButton('commit',
		button(c.committing ? 'Committing…' : 'Commit', { type: 'commit' }, { class: 'primary grow', disabled: busy || empty }),
		'More ways to commit',
		[
			{
				label: 'Commit & Push', title: empty ? 'There are no changes to commit' : 'Commits, then sends the branch to its remote',
				disabled: empty || !canPush, onpick: () => act({ type: 'commit', how: 'push' }),
			},
			{
				label: 'Commit (Amend)', title: 'Adds what is staged to the last commit. An empty message keeps the one it has.',
				onpick: () => act({ type: 'commit', how: 'amend' }),
			},
			{
				label: 'Commit (No Hooks)', title: empty ? 'There are no changes to commit' : 'Skips every Git hook, for when one is broken',
				disabled: empty, onpick: () => act({ type: 'commit', how: 'noHooks' }),
			},
			undefined,
			{
				label: 'Undo Last Commit', title: 'Stages its changes again and puts its message back',
				onpick: () => act({ type: 'undoCommit' }),
			},
		], busy);
}

function messageBox({ root }: State, c: CommitState, busy: boolean): HTMLElement {
	return h('textarea', {
		id: 'message', rows: '9', value: c.message, disabled: busy, spellcheck: 'true',
		placeholder: 'Generate a message, or type what the change is for and generate from that',
		oninput: (e: Event) => {
			const { value } = e.target as HTMLTextAreaElement;
			c.message = value;
			const seq = ++store.seq;
			later('message', () => send({ type: 'message', root, value, seq }));
		},
		onkeydown: (e: KeyboardEvent) => {
			if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
				act({ type: 'commit' });
			}
		},
	});
}
