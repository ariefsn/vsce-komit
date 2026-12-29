import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from './api';
import { stagedPaths } from './staging';

/**
 * Commits what is staged through the built-in Git extension, so hooks, signing
 * and credentials behave exactly as they do from the Source Control view.
 */
export async function commitStaged(api: GitAPI, repo: GitRepository, message: string): Promise<void> {
	if (!message.trim()) {
		throw new KomitError('The commit message is empty.');
	}
	if ((await stagedPaths(api.git.path, repo.rootUri.fsPath)).length === 0) {
		throw new KomitError('Nothing is staged, so there is nothing to commit.');
	}

	try {
		await repo.commit(message);
	} catch (error) {
		throw gitError('git commit failed', error);
	}
	// Only a box still holding this message is done with. Text the user typed
	// while an agent was committing something else stays.
	if (repo.inputBox.value.trim() === message.trim()) {
		repo.inputBox.value = '';
	}
}

/** The Git extension reports "Failed to execute git" and keeps the reason in stderr. */
export function gitError(prefix: string, error: unknown): KomitError {
	const { stderr, stdout, message } = (error ?? {}) as { stderr?: string; stdout?: string; message?: string };
	const text = stderr?.trim() || stdout?.trim() || message?.trim() || String(error);
	const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
	return new KomitError(`${prefix}: ${lines[0] ?? 'unknown error'}`, [], lines.length > 1 ? text : undefined);
}
