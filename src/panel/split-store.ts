import * as vscode from 'vscode';
import { newCommit, type SplitPlan } from '../generate/split';
import type { GitAPI, GitRepository } from '../git/api';
import { commitFromPlan, proposeSplit } from '../ui/split';
import { buildTree } from './tree';

/** The commits proposed for each repository, while the user goes over them. */
export class SplitStore {
	private readonly plans = new Map<string, SplitPlan>();
	private readonly running = new Map<string, vscode.CancellationTokenSource>();
	/** The commit being made right now. */
	private readonly making = new Map<string, number>();

	constructor(private readonly context: vscode.ExtensionContext, private readonly api: GitAPI | undefined, private readonly update: () => void) { }

	describe(repo: GitRepository) {
		const key = repo.rootUri.toString();
		const plan = this.plans.get(key);
		const letters = new Map(plan?.source.files.map(f => [f.path, f.letter]));
		const describe = (path: string) => {
			const cut = path.lastIndexOf('/');
			return { path, name: path.slice(cut + 1), folder: path.slice(0, Math.max(cut, 0)), letter: letters.get(path) ?? 'M' };
		};
		const describeAll = (paths: string[]) => {
			const files = paths.map(describe);
			return { files, tree: buildTree(files) };
		};
		return {
			proposing: this.running.has(key),
			making: this.making.get(key),
			plan: plan && {
				commits: plan.commits.map(({ id, message, files }) => ({ id, message, ...describeAll(files) })),
				left: describeAll(plan.left),
			},
		};
	}

	async propose(repo: GitRepository): Promise<void> {
		const key = repo.rootUri.toString();
		if (this.running.has(key)) {
			return;
		}
		const source = new vscode.CancellationTokenSource();
		this.running.set(key, source);
		this.update();
		try {
			const plan = await proposeSplit(this.context, this.api!, repo, source.token, repo.inputBox.value);
			if (plan) {
				this.plans.set(key, plan);
			}
		} finally {
			this.running.delete(key);
			source.dispose();
		}
	}

	cancel(repo: GitRepository): void {
		this.running.get(repo.rootUri.toString())?.cancel();
	}

	close(repo: GitRepository): void {
		this.plans.delete(repo.rootUri.toString());
	}

	/** Nothing in the plan may move while its commits are being made. */
	private editable(repo: GitRepository): SplitPlan | undefined {
		const key = repo.rootUri.toString();
		return this.making.has(key) ? undefined : this.plans.get(key);
	}

	setMessage(repo: GitRepository, id: number, message: string): void {
		const commit = this.editable(repo)?.commits.find(c => c.id === id);
		if (commit) {
			commit.message = message;
		}
	}

	/** To another commit by its id, to a new one, or out of all of them. */
	move(repo: GitRepository, path: string, to: number | 'new' | 'left'): void {
		const plan = this.editable(repo);
		const target = plan?.commits.find(c => c.id === to);
		if (!plan?.source.files.some(f => f.path === path) || (typeof to === 'number' && !target)) {
			return;
		}
		plan.commits.forEach(c => { c.files = c.files.filter(f => f !== path); });
		plan.left = plan.left.filter(f => f !== path);
		if (to === 'left') {
			plan.left.push(path);
		} else if (target) {
			target.files.push(path);
		} else {
			plan.commits.push(newCommit('', [path]));
		}
		plan.commits = plan.commits.filter(c => c.files.length);
	}

	reorder(repo: GitRepository, id: number, by: number): void {
		const commits = this.editable(repo)?.commits ?? [];
		const from = commits.findIndex(c => c.id === id);
		const to = from + Math.sign(by);
		if (from >= 0 && commits[to]) {
			[commits[from], commits[to]] = [commits[to], commits[from]];
		}
	}

	remove(repo: GitRepository, id: number): void {
		const plan = this.editable(repo);
		const commit = plan?.commits.find(c => c.id === id);
		if (plan && commit) {
			plan.left.push(...commit.files);
			plan.commits = plan.commits.filter(c => c !== commit);
		}
	}

	async commit(repo: GitRepository, only?: number): Promise<void> {
		const key = repo.rootUri.toString();
		const plan = this.editable(repo);
		if (!plan) {
			return;
		}
		try {
			await commitFromPlan(this.api!, repo, plan, only, commit => {
				if (commit) {
					this.making.set(key, commit.id);
				} else {
					this.making.delete(key);
					// Also after the button in a notification, when nobody waits here any more.
					if (!plan.commits.length && this.plans.get(key) === plan) {
						this.plans.delete(key);
					}
				}
				this.update();
			});
		} finally {
			this.making.delete(key);
		}
	}
}
