import * as vscode from 'vscode';
import { KomitError, output, showError } from '../core/errors';
import { type GitAPI, type GitRepository, requireGitAPI } from '../git/api';
import { type CommitOptions, commitStaged, HookFailure } from '../git/commit';
import { changeableCommit, undoCommit } from '../git/last-commit';
import { repoName, resolveRepository } from '../git/repositories';
import { hasStagedChanges, headCommit, stagedTree } from '../git/staging';
import { offerToStageAll } from './generate-commit';

/** Repositories with a commit or undo under way, so a second click does nothing. */
const busy = new Set<string>();
const changed = new vscode.EventEmitter<void>();
export const onDidChangeCommitting = changed.event;
export const isCommitting = (repo: GitRepository) => busy.has(repo.rootUri.toString());

async function exclusively(repo: GitRepository, work: () => Promise<void>): Promise<void> {
	const key = repo.rootUri.toString();
	if (busy.has(key)) {
		return;
	}
	busy.add(key);
	changed.fire();
	try {
		await work();
	} finally {
		busy.delete(key);
		changed.fire();
	}
}

/** Commits with the text in the commit box. */
export function commitFromBox(api: GitAPI, repo: GitRepository, options: CommitOptions = {}): Promise<void> {
	return exclusively(repo, async () => {
		const message = repo.inputBox.value;
		if (!options.amend) {
			if (!message.trim()) {
				throw new KomitError('Write or generate a message first.');
			}
			if (!hasStagedChanges(repo) && !await offerToStageAll(repo)) {
				return;
			}
		}
		await commit(api, repo, message, options);
	});
}

async function commit(api: GitAPI, repo: GitRepository, message: string, options: CommitOptions): Promise<void> {
	try {
		await commitStaged(api, repo, message, options);
	} catch (error) {
		if (!(error instanceof HookFailure)) {
			throw error;
		}
		// Not awaited: it stays up until the user reacts, and the panel must not wait for that.
		offerWithoutHooks(api, repo, message, options, error).catch(showError);
		return;
	}
	const branch = repo.state.HEAD?.name ?? repoName(repo);
	vscode.window.setStatusBarMessage(options.amend ? `Komit: amended the last commit on ${branch}` : `Komit: committed to ${branch}`, 4000);
}

async function offerWithoutHooks(
	api: GitAPI, repo: GitRepository, message: string, options: CommitOptions, failure: HookFailure,
): Promise<void> {
	const [skip, details] = ['Commit (No Hooks)', 'Show Details'];
	const cwd = repo.rootUri.fsPath;
	const snapshot = async () => `${await stagedTree(api.git.path, cwd)} ${await headCommit(api.git.path, cwd).catch(() => '')}`;
	const before = await snapshot();
	output().error(failure.details ?? failure.message);

	const picked = await vscode.window.showErrorMessage(
		`Komit: a hook stopped the commit. ${failure.message}`, skip, ...(failure.details ? [details] : []));
	if (picked === details) {
		output().show(true);
	}
	if (picked !== skip) {
		return;
	}
	await exclusively(repo, async () => {
		if (await snapshot() !== before) {
			throw new KomitError('The staged changes or the last commit changed since the hook failed. Nothing was committed; try again.');
		}
		await commit(api, repo, message, { ...options, noHooks: true });
	});
}

/** Takes the last commit back: its changes are staged again and its message is in the box. */
export function undoLastCommit(api: GitAPI, repo: GitRepository): Promise<void> {
	return exclusively(repo, async () => {
		const cwd = repo.rootUri.fsPath;
		const last = await changeableCommit(api.git.path, cwd, 'undo');
		const typed = repo.inputBox.value.trim();
		let restore = true;
		if (typed && typed !== last.message) {
			const [replace, keep] = ['Undo and Replace Text', 'Undo and Keep Text'];
			const picked = await vscode.window.showWarningMessage(
				'The commit box already has text. Replace it with the message of the commit you undo?', { modal: true }, replace, keep);
			if (!picked) {
				return;
			}
			restore = picked === replace;
		}
		await undoCommit(api.git.path, cwd, last);
		if (restore) {
			repo.inputBox.value = last.message;
		}
		await repo.status();
		vscode.window.setStatusBarMessage(`Komit: undid ${last.sha.slice(0, 7)}. Its changes are staged`, 6000);
	});
}

/** For the Command Palette and the Source Control menu. */
export async function runOnRepository(
	rootUri: vscode.Uri | undefined, action: (api: GitAPI, repo: GitRepository) => Promise<void>,
): Promise<void> {
	const api = await requireGitAPI();
	const repo = resolveRepository(api, rootUri);
	if (!repo) {
		throw new KomitError('No Git repository is open.');
	}
	await action(api, repo);
}
