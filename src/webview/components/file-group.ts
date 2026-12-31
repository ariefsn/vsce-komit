import type { FolderNode, Tree } from '../../panel/tree';
import { button, chevron, h, iconButton } from '../dom';
import { fileIcon, statusLetter } from './file-icon';
import { act, isOpen, remember, store, toggle, type CommitState } from '../store';

type Group = CommitState['staged'];
type File = Group['files'][number];

export const DRAWINGS = {
	list: 'M2 4h12M2 8h12M2 12h12',
	tree: 'M2 3h7M5 8h9M5 13h9M2.5 3v10H5M2.5 8H5',
	collapse: 'M4 2l4 4 4-4M4 14l4-4 4 4',
	expand: 'M4 6l4-4 4 4M4 10l4 4 4-4',
	discard: 'M3 6h6.5a3.5 3.5 0 0 1 0 7H6M6 3L3 6l3 3',
	file: 'M9 2H4v12h8V5zM9 2v3h3',
};

/** The Staged or Changes card. */
export function fileGroup(group: 'staged' | 'changes', { files, tree, total }: Group): HTMLElement {
	const staged = group === 'staged';
	const base = `${store.state?.root}|${group}|`;
	const open = isOpen(base);
	const rows = new Rows(staged, base, Boolean(tree));

	return h('section', { class: 'card files' },
		h('div', { class: 'row head' },
			h('h2', { class: 'grow' }, h('button', {
				type: 'button', class: 'toggle', id: base, 'aria-expanded': String(open), onclick: () => toggle(base),
			}, chevron(open), staged ? 'Staged' : 'Changes', h('span', { class: 'badge' }, String(total)))),
			open && tree && tree.folders.length > 0 && foldButton(group, base, tree),
			total > 0 && open && viewButton(group),
			!staged && total > 0 && iconButton('Discard all…', DRAWINGS.discard, () => act({ type: 'discard' }), { id: 'discard-all' }),
			total > 0 && button(`${rows.verb} all`, { type: rows.type }, { class: 'link' })),
		open && (total === 0
			? h('p', { class: 'muted none' }, store.state?.commit?.staged.total ? 'No other changes' : 'No changes')
			: h('ul', { 'data-scroll': group },
				tree ? rows.tree(tree, 0) : files.map(f => rows.file(f, 0)),
				total > files.length && h('li', { class: 'muted none' }, `and ${total - files.length} more in Source Control`))));
}

class Rows {
	readonly type: 'stage' | 'unstage';
	readonly verb: string;

	constructor(private readonly staged: boolean, private readonly base: string, private readonly inTree: boolean) {
		this.type = staged ? 'unstage' : 'stage';
		this.verb = staged ? 'Unstage' : 'Stage';
	}

	tree(node: Tree<File>, depth: number): HTMLElement[] {
		return [
			...node.folders.flatMap(f => this.folder(f, depth)),
			...node.files.map(f => this.file(f, depth)),
		];
	}

	file(f: File, depth: number): HTMLElement {
		return h('li', { class: `row ${indent(depth)}` },
			h('button', {
				type: 'button', class: 'file grow', id: `${this.base}file|${f.path}`,
				title: `${f.folder ? `${f.folder}/` : ''}${f.name} (${f.status})`,
				onclick: () => act({ type: 'open', path: f.path, staged: this.staged }),
			},
				fileIcon(f.name),
				h('span', { class: f.letter === 'D' ? 'name gone' : 'name' }, f.name),
				!this.inTree && h('span', { class: 'folder' }, f.folder)),
			// A deleted file has nothing left to open.
			f.letter !== 'D' && iconButton('Open File', DRAWINGS.file, () => act({ type: 'openFile', path: f.path }), {
				'aria-label': `Open file ${f.name}`,
			}),
			this.discard(f.name, { path: f.path }),
			this.move(f.name, { path: f.path }),
			statusLetter(f.letter, f.status));
	}

	private folder(folder: FolderNode<File>, depth: number): HTMLElement[] {
		const key = this.base + folder.path;
		const open = isOpen(key);
		return [
			h('li', { class: `row ${indent(depth)}` },
				h('button', {
					type: 'button', class: 'file grow', id: key, title: folder.path, 'aria-expanded': String(open), onclick: () => toggle(key),
				},
					chevron(open), h('span', { class: 'name' }, folder.name),
					!open && h('span', { class: 'muted small' }, String(folder.count))),
				this.discard(`folder ${folder.path}`, { folder: folder.path }),
				this.move(`folder ${folder.path}`, { folder: folder.path }),
				statusLetter()),
			...(open ? this.tree(folder, depth + 1) : []),
		];
	}

	/** Asks first. What is staged has to be unstaged before it can be thrown away. */
	private discard(what: string, selection: { path?: string; folder?: string }): HTMLElement | false {
		return !this.staged && iconButton('Discard…', DRAWINGS.discard, () => act({ type: 'discard', ...selection }), { 'aria-label': `Discard changes in ${what}` });
	}

	private move(what: string, selection: { path?: string; folder?: string }): HTMLElement {
		return button(this.staged ? '−' : '+', { type: this.type, ...selection }, {
			class: 'icon', title: this.verb, 'aria-label': `${this.verb} ${what}`,
		});
	}
}

export const indent = (depth: number) => `d${Math.min(depth, 8)}`;

/** Shows what clicking gives: the list icon while the tree is up, and the other way round. */
export function viewButton(group: string): HTMLElement {
	const next = store.state?.commit?.view === 'tree' ? 'list' : 'tree';
	return iconButton(`View as ${next}`, DRAWINGS[next], () => act({ type: 'fileView', value: next }), { id: `view-${group}` });
}

/** One button for both: it collapses while anything is open, and expands once nothing is. */
export function foldButton<T>(group: string, base: string, tree: Tree<T>): HTMLElement {
	const keys = folderPaths(tree).map(path => base + path);
	// With the top level closed nothing shows as open, whatever is inside.
	const anyOpen = tree.folders.some(f => isOpen(base + f.path));
	return iconButton(anyOpen ? 'Collapse all' : 'Expand all', anyOpen ? DRAWINGS.collapse : DRAWINGS.expand, () => {
		keys.forEach(key => anyOpen ? store.collapsed.add(key) : store.collapsed.delete(key));
		remember();
		store.redraw();
	}, { id: `fold-${group}` });
}

function folderPaths<T>(node: Tree<T>): string[] {
	return node.folders.flatMap(f => [f.path, ...folderPaths(f)]);
}
