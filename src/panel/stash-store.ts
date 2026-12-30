import type * as vscode from 'vscode';
import { output } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { canStashStaged, listStashes, type Stash, type StashFile, stashFiles } from '../git/stash';
import { proposeStashName } from '../ui/stash';
import { fileView } from './file-view';
import { Proposals } from './proposals';
import { buildTree } from './tree';

/** More rows than this only slow the panel down. */
const MAX_FILES = 300;

function describeFiles(all: StashFile[] | undefined) {
	const files = all?.slice(0, MAX_FILES).map(({ path, letter }) => {
		const cut = path.lastIndexOf('/');
		return { path, letter, name: path.slice(cut + 1), folder: path.slice(0, Math.max(cut, 0)) };
	});
	return files && { files, total: all!.length, tree: fileView() === 'tree' ? buildTree(files) : undefined };
}

/** The stashes of each repository, read again whenever git did something there. */
export class StashStore {
	readonly names: Proposals;
	private readonly lists = new Map<string, Stash[]>();
	/** What is in a stash never changes, so it is read once. */
	private readonly contents = new Map<string, StashFile[]>();
	private readonly stale = new Set<string>();
	private readonly loading = new Set<string>();
	private staged: boolean | undefined;

	constructor(context: vscode.ExtensionContext, private readonly api: GitAPI | undefined, private readonly update: () => void) {
		this.names = new Proposals((repo, token) => proposeStashName(context, api!, repo, token), update);
	}

	/** Something may have changed. The list is only read when the panel shows it. */
	invalidate(repo: GitRepository): void {
		this.stale.add(repo.rootUri.toString());
	}

	describe(repo: GitRepository) {
		const key = repo.rootUri.toString();
		if (!this.lists.has(key) || this.stale.has(key)) {
			void this.load(repo);
		}
		return {
			canStageOnly: this.staged ?? true,
			list: (this.lists.get(key) ?? []).map(({ id, name, branch, time }) => ({ id, name, branch, time, files: describeFiles(this.contents.get(id)) })),
			...this.names.describe(repo),
		};
	}

	private async load(repo: GitRepository): Promise<void> {
		const key = repo.rootUri.toString();
		if (this.loading.has(key)) {
			return;
		}
		this.loading.add(key);
		this.stale.delete(key);
		const { path } = this.api!.git;
		try {
			this.staged ??= await canStashStaged(path, repo.rootUri.fsPath);
			this.lists.set(key, await listStashes(path, repo.rootUri.fsPath));
		} catch (error) {
			// Shown as none, and tried again when git next does something.
			this.lists.set(key, []);
			output().warn(`Could not list the stashes. ${(error as Error).message}`);
		} finally {
			this.loading.delete(key);
			this.update();
		}
	}

	/** The id comes from the webview, so it is looked up among the known ones. */
	async open(repo: GitRepository, id: string): Promise<StashFile[]> {
		if (!this.lists.get(repo.rootUri.toString())?.some(s => s.id === id)) {
			return [];
		}
		let files = this.contents.get(id);
		if (!files) {
			files = await stashFiles(this.api!.git.path, repo.rootUri.fsPath, id);
			this.contents.set(id, files);
		}
		return files;
	}
}
