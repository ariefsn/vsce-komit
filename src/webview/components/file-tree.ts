import type { Tree } from '../../panel/tree';
import { chevron, h } from '../dom';
import { isOpen, toggle } from '../store';
import { indent } from './file-group';

/** Folders that open and close, for files that are only there to look at. `base` comes before the path in their keys. */
export function fileTree<T>(node: Tree<T>, base: string, depth: number, file: (f: T, depth: number) => HTMLElement): HTMLElement[] {
	return [
		...node.folders.flatMap(folder => {
			const key = base + folder.path;
			const open = isOpen(key);
			return [
				h('li', { class: `row ${indent(depth)}` }, h('button', {
					type: 'button', class: 'file grow', id: key, title: folder.path, 'aria-expanded': String(open), onclick: () => toggle(key),
				}, chevron(open), h('span', { class: 'name' }, folder.name), !open && h('span', { class: 'muted small' }, String(folder.count)))),
				...(open ? fileTree(folder, base, depth + 1, file) : []),
			];
		}),
		...node.files.map(f => file(f, depth)),
	];
}
