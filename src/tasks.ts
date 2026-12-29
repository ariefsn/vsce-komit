import * as vscode from 'vscode';

/**
 * The generations currently running, one per key. The panel reads it to show
 * progress and to cancel a run that was started somewhere else.
 */
class Tasks {
	private readonly running = new Map<string, vscode.CancellationTokenSource>();
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;

	has(key: string): boolean {
		return this.running.has(key);
	}

	cancel(key: string): void {
		this.running.get(key)?.cancel();
	}

	/** Runs `work` unless the key is already busy, in which case it resolves to undefined. */
	async run<T>(key: string, work: (token: vscode.CancellationToken) => Thenable<T>): Promise<T | undefined> {
		if (this.running.has(key)) {
			return undefined;
		}
		const source = new vscode.CancellationTokenSource();
		this.running.set(key, source);
		this.changed.fire();
		try {
			return await work(source.token);
		} finally {
			this.running.delete(key);
			source.dispose();
			this.changed.fire();
		}
	}
}

export const tasks = new Tasks();

export const commitTask = (root: vscode.Uri) => `commit:${root.toString()}`;
export const prTask = (root: vscode.Uri) => `pr:${root.toString()}`;

/** A source that also cancels when any of the given tokens does. */
export function linkTokens(...tokens: vscode.CancellationToken[]): vscode.CancellationTokenSource {
	const source = new vscode.CancellationTokenSource();
	for (const token of tokens) {
		if (token.isCancellationRequested) {
			source.cancel();
		} else {
			token.onCancellationRequested(() => source.cancel());
		}
	}
	return source;
}
