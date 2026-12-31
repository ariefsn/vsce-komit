import { busyLine, repoBar, unavailable } from '../components/common';
import { conflictsCard } from '../components/conflicts';
import { fileGroup } from '../components/file-group';
import { splitButton } from '../components/menu';
import { providerLine } from '../components/provider-line';
import { stashesCard } from '../components/stashes';
import { splitView } from '../components/split';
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
	if (c.split.plan || c.split.proposing) {
		return [
			repoBar(state, syncBar(state)),
			conflictsCard(c, busy),
			c.staged.total > 0 && fileGroup('staged', c.staged),
			fileGroup('changes', c.changes),
			...splitView(c.split, busy),
			providerLine(state, 'commit', busy || c.split.proposing),
		];
	}
	return [
		repoBar(state, syncBar(state)),
		conflictsCard(c, busy),
		c.staged.total > 0 && fileGroup('staged', c.staged),
		fileGroup('changes', c.changes),
		stashesCard(c, busy),
		h('label', { for: 'message' }, 'Message'),
		messageBox(state, c, busy),
		c.generating
			? busyLine('Generating message…', { type: 'cancel' })
			: generateButton(c, busy || empty),
		commitButton(c, busy, empty || c.conflicts.length > 0, Boolean(state.sync?.hasRemote), Boolean(state.tasks.commit.provider)),
		providerLine(state, 'commit', busy),
	];
}

/** One button for both. With text in the box there is something to improve on or to turn down. */
function generateButton(c: CommitState, disabled: boolean): HTMLElement {
	return c.message.trim()
		? button('Regenerate', { type: 'regenerate' }, {
			id: 'generate', class: 'secondary', disabled, title: 'Asks for a different message. What you typed yourself is used as what the change is for.',
		})
		: button('Generate', { type: 'generate' }, { id: 'generate', class: 'secondary', disabled });
}

const NOTHING = 'There is nothing to commit, or a conflict to resolve first';

function commitButton(c: CommitState, busy: boolean, empty: boolean, canPush: boolean, hasProvider: boolean): HTMLElement {
	// Amend and undo would tear apart what git is in the middle of.
	const waits = c.operation && `Not while a ${c.operation} is in progress`;
	return splitButton('commit',
		button(c.committing ? 'Committing…' : 'Commit', { type: 'commit' }, { class: 'primary grow', disabled: busy || empty }),
		'More ways to commit',
		[
			{
				label: 'Commit & Push', title: empty ? NOTHING : 'Commits, then sends the branch to its remote',
				disabled: empty || !canPush, onpick: () => act({ type: 'commit', how: 'push' }),
			},
			{
				label: 'Commit (Amend)', title: waits ?? 'Adds what is staged to the last commit. An empty message keeps the one it has.', disabled: Boolean(waits),
				onpick: () => act({ type: 'commit', how: 'amend' }),
			},
			{
				label: 'Commit (No Hooks)', title: empty ? NOTHING : 'Skips every Git hook, for when one is broken',
				disabled: empty, onpick: () => act({ type: 'commit', how: 'noHooks' }),
			},
			undefined,
			{
				label: 'Split Commits…', disabled: empty || Boolean(waits) || !hasProvider,
				title: empty ? NOTHING : waits ?? (hasProvider ? 'Divides your changes into several commits, for you to go over first' : 'Add a provider first. It divides the changes and writes the messages'),
				onpick: () => act({ type: 'split' }),
			},
			{
				label: 'Undo Last Commit', title: waits ?? 'Stages its changes again and puts its message back', disabled: Boolean(waits),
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
			const other = (value.trim() === '') !== (c.message.trim() === '');
			c.message = value;
			if (other) {
				store.redraw();
			}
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
