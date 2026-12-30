import * as vscode from 'vscode';
import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from './api';
import { stoppedByHook, withoutHooks } from './hooks';
import { changeableCommit } from './last-commit';
import { changeWithGit, gitError } from './run';
import { stagedPaths } from './staging';

export interface CommitOptions {
	/** Replaces the last commit. An empty message keeps the one it has. */
	amend?: boolean;
	/** Skips every hook. Only ever set when the user asked for it, never for an agent. */
	noHooks?: boolean;
}

/** A hook refused, or is broken. The user may want to go on without it. */
export class HookFailure extends KomitError { }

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
		throw await commitFailure(gitPath, cwd, error, options.noHooks === true);
	}
	// Only a box still holding this message is done with. Text the user typed
	// while an agent was committing something else stays.
	if (repo.inputBox.value.trim() === message.trim()) {
		repo.inputBox.value = '';
	}
}

/** Tells a hook that said no from trouble of git's own. */
export async function commitFailure(gitPath: string, cwd: string, error: unknown, noHooks: boolean): Promise<KomitError> {
	const failure = gitError('git commit failed', error);
	const { stderr = '' } = error as { stderr?: string };
	return !noHooks && await stoppedByHook(gitPath, cwd, stderr)
		? new HookFailure(failure.message, failure.actions, failure.details)
		: failure;
}

/** Keeps git from making up a name and address, unless the user turned that check off in the editor. */
export function identityOptions(cwd: string): string[] {
	const strict = vscode.workspace.getConfiguration('git', vscode.Uri.file(cwd)).get<boolean>('requireGitUserConfig') ?? true;
	return strict ? ['-c', 'user.useConfigOnly=true'] : [];
}

/** The Git extension can only pass --no-verify, which still runs prepare-commit-msg. */
async function commitWithoutHooks(gitPath: string, repo: GitRepository, message: string, amend: boolean): Promise<void> {
	await withoutHooks(options => changeWithGit(gitPath, repo.rootUri.fsPath, [
		...options, ...identityOptions(repo.rootUri.fsPath),
		'commit', '--quiet', '--file=-', ...(amend ? ['--amend'] : []),
	], message));
	await repo.status();
}
