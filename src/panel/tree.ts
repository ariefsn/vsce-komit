/** The parts of a changed file the tree is built from. */
export interface TreeFile {
	name: string;
	/** Relative to the repository, with forward slashes. Empty at the root. */
	folder: string;
}

export interface FolderNode<T> {
	/** Several levels in one, such as `src/agent`, when nothing else is on the way there. */
	name: string;
	/** Relative to the repository, with forward slashes. */
	path: string;
	/** Files below it, at any depth. */
	count: number;
	folders: FolderNode<T>[];
	files: T[];
}

export type Tree<T> = Pick<FolderNode<T>, 'folders' | 'files'>;

const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

/** Groups files by folder, the way the Source Control tree does. */
export function buildTree<T extends TreeFile>(files: T[]): Tree<T> {
	const root: FolderNode<T> = { name: '', path: '', count: 0, folders: [], files: [] };
	const byPath = new Map([['', root]]);

	const folderAt = (path: string): FolderNode<T> => {
		const known = byPath.get(path);
		if (known) {
			return known;
		}
		const cut = path.lastIndexOf('/');
		const node: FolderNode<T> = { name: path.slice(cut + 1), path, count: 0, folders: [], files: [] };
		byPath.set(path, node);
		folderAt(cut === -1 ? '' : path.slice(0, cut)).folders.push(node);
		return node;
	};

	for (const file of files) {
		folderAt(file.folder).files.push(file);
	}

	return {
		folders: root.folders.map(finish).sort((a, b) => compare(a.name, b.name)),
		files: root.files.sort((a, b) => compare(a.name, b.name)),
	};
}

/** Sorts, counts, and folds a folder whose only content is one other folder into it. */
function finish<T extends TreeFile>(node: FolderNode<T>): FolderNode<T> {
	const folders = node.folders.map(finish).sort((a, b) => compare(a.name, b.name));
	if (node.files.length === 0 && folders.length === 1) {
		return { ...folders[0], name: `${node.name}/${folders[0].name}` };
	}
	return {
		...node,
		folders,
		files: [...node.files].sort((a, b) => compare(a.name, b.name)),
		count: node.files.length + folders.reduce((sum, f) => sum + f.count, 0),
	};
}
