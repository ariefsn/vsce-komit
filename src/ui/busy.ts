import * as vscode from 'vscode';
import type { GitRepository } from '../git/api';

export type Work = 'commit' | 'push' | 'pull' | 'fetch' | 'switch' | 'discard' | 'stash' | 'operation' | 'tag';

/** What each repository is doing to itself, so a second click does nothing and two actions never mix. */
const running = new Map<string, Work>();
const changed = new vscode.EventEmitter<void>();

export const onDidChangeWork = changed.event;
export const workOf = (repo: GitRepository) => running.get(repo.rootUri.toString());

/** Runs `work`, unless the repository is busy already. */
export async function exclusively(repo: GitRepository, kind: Work, work: () => Promise<void>): Promise<void> {
	const key = repo.rootUri.toString();
	if (running.has(key)) {
		return;
	}
	running.set(key, kind);
	changed.fire();
	try {
		await work();
	} finally {
		running.delete(key);
		changed.fire();
	}
}
