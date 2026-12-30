import * as vscode from 'vscode';
import type { GitAPI, GitRepository } from '../git/api';
import { type Branches, switchableBranches } from '../git/switch';
import { proposeBranch } from '../ui/branch';

interface Listing extends Partial<Branches> {
	loading: boolean;
	problem?: string;
}

/** Branches to switch to, read when the list opens, and the name proposed for a new one. */
export class BranchStore {
	private readonly lists = new Map<string, Listing>();
	private readonly proposals = new Map<string, { id: number; name: string }>();
	private readonly proposing = new Map<string, vscode.CancellationTokenSource>();
	private count = 0;

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly api: GitAPI | undefined,
		private readonly update: () => void,
	) { }

	describe(repo: GitRepository) {
		const key = repo.rootUri.toString();
		const { loading = false, local = [], remote = [], problem } = this.lists.get(key) ?? {};
		return { loading, items: [...local, ...remote], problem, proposal: this.proposals.get(key), proposing: this.proposing.has(key) };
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

	async propose(repo: GitRepository): Promise<void> {
		const key = repo.rootUri.toString();
		if (this.proposing.has(key)) {
			return;
		}
		const source = new vscode.CancellationTokenSource();
		this.proposing.set(key, source);
		this.update();
		try {
			const name = await proposeBranch(this.context, this.api!, repo, source.token);
			if (name && !source.token.isCancellationRequested) {
				this.proposals.set(key, { id: ++this.count, name });
			}
		} finally {
			this.proposing.delete(key);
			source.dispose();
		}
	}

	cancel(repo: GitRepository): void {
		this.proposing.get(repo.rootUri.toString())?.cancel();
	}
}
