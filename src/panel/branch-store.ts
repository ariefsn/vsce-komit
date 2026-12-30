import type * as vscode from 'vscode';
import type { GitAPI, GitRepository } from '../git/api';
import { type Branches, switchableBranches } from '../git/switch';
import { proposeBranch } from '../ui/branch';
import { Proposals } from './proposals';

interface Listing extends Partial<Branches> {
	loading: boolean;
	problem?: string;
}

/** Branches to switch to, read when the list opens, and the name proposed for a new one. */
export class BranchStore {
	readonly names: Proposals;
	private readonly lists = new Map<string, Listing>();

	constructor(context: vscode.ExtensionContext, private readonly api: GitAPI | undefined, private readonly update: () => void) {
		this.names = new Proposals((repo, token) => proposeBranch(context, api!, repo, token), update);
	}

	describe(repo: GitRepository) {
		const { loading = false, local = [], remote = [], problem } = this.lists.get(repo.rootUri.toString()) ?? {};
		return { loading, items: [...local, ...remote], problem, ...this.names.describe(repo) };
	}

	async load(repo: GitRepository): Promise<void> {
		const key = repo.rootUri.toString();
		this.lists.set(key, { ...this.lists.get(key), loading: true, problem: undefined });
		this.update();
		try {
			this.lists.set(key, { loading: false, ...await switchableBranches(this.api!.git.path, repo.rootUri.fsPath) });
		} catch (error) {
			this.lists.set(key, { loading: false, problem: (error as Error).message });
		}
	}
}
