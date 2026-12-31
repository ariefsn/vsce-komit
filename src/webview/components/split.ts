import { button, h, iconButton, select } from '../dom';
import { act, later, send, store, type CommitState } from '../store';
import { busyLine } from './common';
import { fileIcon, statusLetter } from './file-icon';

type Split = CommitState['split'];
type Plan = NonNullable<Split['plan']>;
type Commit = Plan['commits'][number];
type File = Plan['left'][number];

const UP = 'M4 10l4-4 4 4';
const DOWN = 'M4 6l4 4 4-4';
const REMOVE = 'M4 4l8 8M12 4l-8 8';

/** Takes the place of the message box while the user goes over the proposed commits. */
export function splitView({ plan, making, proposing }: Split, busy: boolean): (HTMLElement | false)[] {
	if (!plan) {
		return [proposing && busyLine('Dividing the changes…', { type: 'cancelSplit' })];
	}
	const locked = busy || proposing;
	const n = plan.commits.length;
	return [
		h('h2', {}, `Split into ${n} commit${n === 1 ? '' : 's'}`),
		...plan.commits.map((c, i) => commitCard(c, i, plan, making, locked)),
		plan.left.length > 0 && h('section', { class: 'card files', 'aria-label': 'Not in any commit' },
			h('div', { class: 'row head' }, h('h2', { class: 'grow' }, 'Not in any commit', h('span', { class: 'badge' }, String(plan.left.length)))),
			fileList(plan.left, 'left', plan, locked),
			h('p', { class: 'muted small split-note' }, 'These stay uncommitted. Move the ones you want along, such as a lock file.')),
		proposing
			? busyLine('Dividing the changes…', { type: 'cancelSplit' })
			: h('div', { class: 'row' },
				button('Split Again', { type: 'split' }, { class: 'secondary grow', disabled: locked, title: 'Ask for a different division. Your edits here are lost.' }),
				button('Cancel', { type: 'closeSplit' }, { class: 'secondary grow', disabled: locked, title: 'Nothing is committed, and your changes stay as they are' })),
		button(making !== undefined ? 'Committing…' : `Commit All (${n})`, { type: 'splitCommit' }, { id: 'split-all', class: 'primary', disabled: locked || !n }),
	];
}

/** Enough to read it without scrolling in a panel of the usual width, where longer lines wrap. */
function rowsFor(message: string): number {
	const lines = message.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 40)), 0);
	return Math.min(12, Math.max(3, lines));
}

function commitCard(commit: Commit, index: number, plan: Plan, making: number | undefined, locked: boolean): HTMLElement {
	const { id, files } = commit;
	const name = `commit ${index + 1}`;
	return h('section', { class: 'card files split-card', 'aria-label': `Commit ${index + 1}` },
		h('div', { class: 'row head' },
			h('h2', { class: 'grow' }, `Commit ${index + 1}`),
			iconButton('Move up', UP, () => act({ type: 'splitOrder', commit: id, by: -1 }), { id: `split-up-${id}`, disabled: locked || index === 0, 'aria-label': `Move ${name} up` }),
			iconButton('Move down', DOWN, () => act({ type: 'splitOrder', commit: id, by: 1 }), { id: `split-down-${id}`, disabled: locked || index === plan.commits.length - 1, 'aria-label': `Move ${name} down` }),
			iconButton('Leave out', REMOVE, () => act({ type: 'splitRemove', commit: id }), { disabled: locked, 'aria-label': `Leave ${name} out` }),
			button(making === id ? 'Committing…' : 'Commit', { type: 'splitCommit', commit: id }, { class: 'link', disabled: locked, 'aria-label': `Make ${name} only` })),
		h('div', { class: 'split-message' }, h('textarea', {
			id: `split-message-${id}`, rows: String(rowsFor(commit.message)), value: commit.message, disabled: locked,
			spellcheck: 'true', placeholder: 'What this commit does', 'aria-label': `Message of ${name}`,
			oninput: (e: Event) => {
				const { value } = e.target as HTMLTextAreaElement;
				commit.message = value;
				const root = store.state?.root;
				const seq = ++store.seq;
				later(`split-${id}`, () => root && send({ type: 'splitMessage', root, commit: id, value, seq }));
			},
		})),
		fileList(files, String(id), plan, locked));
}

function fileList(files: File[], at: string, plan: Plan, locked: boolean): HTMLElement {
	const places: [string, string][] = [
		...plan.commits.map((c, i): [string, string] => [String(c.id), `Commit ${i + 1}`]), ['new', 'New commit'], ['left', 'Not in any'],
	];
	return h('ul', { 'data-scroll': `split-${at}` }, files.map(f => h('li', { class: 'row' },
		h('span', { class: 'file grow', title: `${f.folder ? `${f.folder}/` : ''}${f.name}` },
			fileIcon(f.name),
			h('span', { class: f.letter === 'D' ? 'name gone' : 'name' }, f.name),
			h('span', { class: 'folder' }, f.folder)),
		select(places, at, to => act({ type: 'splitMove', path: f.path, to: to === 'new' || to === 'left' ? to : Number(to) }), {
			id: `split-file|${f.path}`, class: 'place', disabled: locked, 'aria-label': `Commit for ${f.name}`,
		}),
		statusLetter(f.letter))));
}
