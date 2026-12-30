import type { StashWhat } from '../../git/stash';
import { button, chevron, h, iconButton } from '../dom';
import type { Tree } from '../../panel/tree';
import { act, closedByDefault, isOpen, isOpened, store, toggle, type CommitState } from '../store';
import { busyLine } from './common';
import { indent, viewButton } from './file-group';
import { menuButton, splitButton } from './menu';

type Stashes = CommitState['stashes'];
type Stash = Stashes['list'][number];
type File = NonNullable<Stash['files']>['files'][number];

const DRAWINGS = {
	apply: 'M8 2v8M4.5 6.5L8 10l3.5-3.5M3 13.5h10',
	pop: 'M8 10V2M4.5 5.5L8 2l3.5 3.5M3 9v4.5h10V9',
	drop: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9M7 7v4M9 7v4',
};

/** Opens the form, also from the menu at the top: without a stash there is no card to start from. */
export function startStash({ proposal }: Stashes): void {
	store.stashForm = { name: '', seen: proposal?.id ?? 0 };
	store.redraw();
	document.getElementById('stash-name')?.focus();
}

/** Changes that were put away. Only there when there are any, and closed until opened. */
export function stashesCard({ stashes, staged, changes }: CommitState, busy: boolean): HTMLElement | false {
	if (!stashes.list.length && !store.stashForm) {
		return false;
	}
	const key = `${store.state?.root}|stashes`;
	const open = isOpened(key);
	const { list } = stashes;
	const nothing = staged.total + changes.total === 0;
	return h('section', { class: 'card stashes', 'aria-label': 'Stashes' },
		h('div', { class: 'row head' },
			h('h2', { class: 'grow' }, h('button', {
				type: 'button', class: 'toggle', id: key, 'aria-expanded': String(open), onclick: () => toggle(closedByDefault(key)),
			}, chevron(open), 'Stashes', h('span', { class: 'badge' }, String(list.length)))),
			open && list.length > 0 && viewButton('stashes'),
			!store.stashForm && h('button', {
				type: 'button', class: 'link', id: 'stash-start', disabled: busy || nothing, title: nothing ? 'There are no changes to stash' : undefined,
				onclick: () => startStash(stashes),
			}, 'Stash…'),
			menuButton('stashes', 'More stash actions', [
				{ label: 'Apply Latest', disabled: !list.length, onpick: () => act({ type: 'applyStash', id: list[0].id }) },
				{ label: 'Pop Latest', disabled: !list.length, onpick: () => act({ type: 'popStash', id: list[0].id }) },
				undefined,
				{ label: 'Drop All Stashes…', disabled: !list.length, onpick: () => act({ type: 'dropAllStashes' }) },
			], busy)),
		stashForm(stashes, staged.total, busy),
		open && list.length > 0 && h('ul', { class: 'stash-list', 'data-scroll': 'stashes' }, list.flatMap(s => row(s, key, busy))));
}

function stashForm(stashes: Stashes, stagedCount: number, busy: boolean): HTMLElement | false {
	const form = store.stashForm;
	if (!form) {
		return false;
	}
	const { proposal, proposing, canStageOnly } = stashes;
	if (proposal && proposal.id > form.seen) {
		Object.assign(form, { name: proposal.name, seen: proposal.id });
	}
	const close = () => {
		store.stashForm = undefined;
		store.redraw();
		(document.getElementById('stash-start') ?? document.getElementById('sync-more'))?.focus();
	};
	const save = (what: StashWhat) => {
		act({ type: 'stash', what, name: form.name.trim() });
		close();
	};
	return h('div', { class: 'field stash-form' },
		h('label', { for: 'stash-name' }, 'Name (optional)'),
		h('input', {
			id: 'stash-name', type: 'text', value: form.name, disabled: proposing, autocomplete: 'off',
			oninput: (e: Event) => { form.name = (e.target as HTMLInputElement).value; },
			onkeydown: (e: KeyboardEvent) => {
				if (e.key === 'Enter') {
					// Saving moves focus to a button, which this same key press would then click.
					e.preventDefault();
					save('tracked');
				} else if (e.key === 'Escape') {
					close();
				}
			},
		}),
		proposing
			? busyLine('Finding a name…', { type: 'cancelStashProposal' })
			: h('div', { class: 'row' },
				h('div', { class: 'grow' }, splitButton('stash',
					h('button', { type: 'button', class: 'primary grow', disabled: busy, onclick: () => save('tracked') }, 'Stash'),
					'What to stash', [
						{ label: 'Stash (Include Untracked)', title: 'New files too', onpick: () => save('untracked') },
						{
							label: 'Stash Staged', onpick: () => save('staged'), disabled: !canStageOnly || !stagedCount,
							title: canStageOnly ? stagedCount ? 'Leaves the other changes where they are' : 'Nothing is staged' : 'Needs Git 2.35 or newer',
						},
					], busy)),
				button('Generate', { type: 'proposeStash' }, { class: 'secondary', disabled: busy, title: 'Names it after your changes' }),
				h('button', { type: 'button', class: 'link', onclick: close }, 'Cancel')));
}

function row(stash: Stash, base: string, busy: boolean): HTMLElement[] {
	const key = `${base}|${stash.id}`;
	const open = isOpened(key);
	const icon = (label: string, drawing: string, type: 'applyStash' | 'popStash' | 'dropStash', title: string) =>
		iconButton(title, drawing, () => act({ type, id: stash.id }), { disabled: busy, 'aria-label': `${label} ${stash.name}`, id: `${type}|${stash.id}` });
	return [
		h('li', { class: 'row' },
			h('button', {
				type: 'button', class: 'file grow', id: key, 'aria-expanded': String(open), title: stash.name,
				onclick: () => {
					if (!open) {
						act({ type: 'showStash', id: stash.id });
					}
					toggle(closedByDefault(key));
				},
			},
				chevron(open),
				h('span', { class: 'grow' }, h('span', { class: 'name block' }, stash.name),
					h('span', { class: 'muted small name block' }, [stash.branch, ago(stash.time)].filter(Boolean).join(' · ')))),
			icon('Apply', DRAWINGS.apply, 'applyStash', 'Apply and keep it'),
			icon('Pop', DRAWINGS.pop, 'popStash', 'Pop: apply and drop it'),
			icon('Drop', DRAWINGS.drop, 'dropStash', 'Drop')),
		...(open ? contents(stash, key) : []),
	];
}

function contents({ id, files: found }: Stash, key: string): HTMLElement[] {
	if (!found) {
		return [h('li', { class: 'row muted d1' }, 'Loading…')];
	}
	const { files, tree, total } = found;
	const file = (f: File, depth: number) => h('li', { class: `row ${indent(depth)}` }, h('button', {
		type: 'button', class: 'file grow', id: `${key}|file|${f.path}`, title: f.path,
		onclick: () => act({ type: 'openStashFile', id, path: f.path }),
	}, h('span', { class: `letter s-${f.letter}` }, f.letter), h('span', { class: 'name' }, f.name), !tree && h('span', { class: 'folder' }, f.folder)));
	const branch = (node: Tree<File>, depth: number): HTMLElement[] => [
		...node.folders.flatMap(folder => {
			const at = `${key}|${folder.path}`;
			const open = isOpen(at);
			return [
				h('li', { class: `row ${indent(depth)}` }, h('button', {
					type: 'button', class: 'file grow', id: at, title: folder.path, 'aria-expanded': String(open), onclick: () => toggle(at),
				}, chevron(open), h('span', { class: 'name' }, folder.name), !open && h('span', { class: 'muted small' }, String(folder.count)))),
				...(open ? branch(folder, depth + 1) : []),
			];
		}),
		...node.files.map(f => file(f, depth)),
	];
	return [
		...(tree ? branch(tree, 1) : files.map(f => file(f, 1))),
		...(total > files.length ? [h('li', { class: 'row muted d1' }, `and ${total - files.length} more`)] : []),
	];
}

const UNITS = [['day', 86_400], ['hour', 3600], ['minute', 60]] as const;

function ago(time: number): string {
	const seconds = Date.now() / 1000 - time;
	const [unit, size] = UNITS.find(([, s]) => seconds >= s) ?? [];
	if (!unit || !size) {
		return 'just now';
	}
	const n = Math.floor(seconds / size);
	return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}
