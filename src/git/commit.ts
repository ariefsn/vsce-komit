import * as vscode from 'vscode';
import { KomitError } from '../core/errors';
import { exec } from '../core/exec';
import type { GitAPI, GitRepository } from './api';
import { stoppedByHook, withoutHooks } from './hooks';
import { changeableCommit } from './last-commit';
import { stagedPaths } from './staging';

export interface CommitOptions {
	/** Replaces the last commit. An empty message keeps the one it has. */
	amend?: boolean;
	/** Skips every hook. Only ever set when the user asked for it, never for an agent. */
	noHooks?: boolean;
}

/** A hook refused, or is broken. The user may want to go on without it. */
export class HookFailure extends KomitError { }

/** Long enough for the hooks and signing prompts of a slow repository. */
const TIMEOUT_MS = 15 * 60_000;

/**
 * Commits what is staged through the built-in Git extension, so hooks, signing
 * and credentials behave exactly as they do from the Source Control view.
 */
export async function commitStaged(api: GitAPI, repo: GitRepository, text: string, options: CommitOptions = {}): Promise<void> {
	const gitPath = api.git.path;
	const cwd = repo.rootUri.fsPath;
	const last = options.amend ? await changeableCommit(gitPath, cwd, 'amend') : undefined;
	const message = text.trim() ? text : last?.message ?? '';
	if (!message.trim()) {
		throw new KomitError('The commit message is empty.');
	}
	if ((await stagedPaths(gitPath, cwd)).length === 0 && (!last || message.trim() === last.message)) {
		throw new KomitError(last
			? 'Nothing is staged and the message is the same, so there is nothing to amend.'
			: 'Nothing is staged, so there is nothing to commit.');
	}

	try {
		await (options.noHooks
			? commitWithoutHooks(gitPath, repo, message, last !== undefined)
			: last ? repo.commit(message, { amend: true }) : repo.commit(message));
	} catch (error) {
		const failure = gitError('git commit failed', error);
		const { stderr = '' } = error as { stderr?: string };
		throw !options.noHooks && await stoppedByHook(gitPath, cwd, stderr)
			? new HookFailure(failure.message, failure.actions, failure.details)
			: failure;
	}
	// Only a box still holding this message is done with. Text the user typed
	// while an agent was committing something else stays.
	if (repo.inputBox.value.trim() === message.trim()) {
		repo.inputBox.value = '';
	}
}

/** The Git extension can only pass --no-verify, which still runs prepare-commit-msg. */
async function commitWithoutHooks(gitPath: string, repo: GitRepository, message: string, amend: boolean): Promise<void> {
	const strict = vscode.workspace.getConfiguration('git', repo.rootUri).get<boolean>('requireGitUserConfig') ?? true;
	const result = await withoutHooks(options => exec(gitPath, [
		...options, ...(strict ? ['-c', 'user.useConfigOnly=true'] : []),
		'commit', '--quiet', '--file=-', ...(amend ? ['--amend'] : []),
	], { cwd: repo.rootUri.fsPath, input: message, timeoutMs: TIMEOUT_MS }));
	if (result.code !== 0) {
		throw result;
	}
	await repo.status();
}

/** The Git extension reports "Failed to execute git" and keeps the reason in stderr. */
export function gitError(prefix: string, error: unknown): KomitError {
	const { stderr, stdout, message } = (error ?? {}) as { stderr?: string; stdout?: string; message?: string };
	const text = stderr?.trim() || stdout?.trim() || message?.trim() || String(error);
	const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
	return new KomitError(`${prefix}: ${lines[0] ?? 'unknown error'}`, [], lines.length > 1 ? text : undefined);
}
