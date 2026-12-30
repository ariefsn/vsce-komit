import * as vscode from 'vscode';
import type { GitRepository } from '../git/api';

type Propose = (repo: GitRepository, token: vscode.CancellationToken) => Promise<string | undefined>;

/** Names a provider came up with, one at a time per repository. The form takes each one over once, by its id. */
export class Proposals {
	private readonly names = new Map<string, { id: number; name: string }>();
	private readonly running = new Map<string, vscode.CancellationTokenSource>();
	private count = 0;

	constructor(private readonly ask: Propose, private readonly update: () => void) { }

	describe(repo: GitRepository) {
		const key = repo.rootUri.toString();
		return { proposal: this.names.get(key), proposing: this.running.has(key) };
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
			const name = await this.ask(repo, source.token);
			if (name && !source.token.isCancellationRequested) {
				this.names.set(key, { id: ++this.count, name });
			}
		} finally {
			this.running.delete(key);
			source.dispose();
		}
	}

	cancel(repo: GitRepository): void {
		this.running.get(repo.rootUri.toString())?.cancel();
	}
}
