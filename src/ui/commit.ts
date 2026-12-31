import * as vscode from 'vscode';
import { KomitError, output } from '../core/errors';
import { type GitAPI, type GitRepository, requireGitAPI } from '../git/api';
import { type CommitOptions, commitStaged, HookFailure } from '../git/commit';
import { changeableCommit, undoCommit } from '../git/last-commit';
import { repoName, resolveRepository } from '../git/repositories';
import { hasStagedChanges, headCommit, stagedTree } from '../git/staging';
import { about, announce, announcePush, naming, said, showErrorOf } from './announce';
import { exclusively } from './busy';
import { offerToStageAll } from './generate-commit';
import { pushNow } from './sync';

export interface BoxOptions extends CommitOptions {
	/** Pushes once the commit is made. */
	push?: boolean;
}

/** Commits with the text in the commit box. */
export function commitFromBox(api: GitAPI, repo: GitRepository, options: BoxOptions = {}): Promise<void> {
	return exclusively(repo, 'commit', async () => {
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

async function commit(api: GitAPI, repo: GitRepository, message: string, options: BoxOptions): Promise<void> {
	try {
		await commitStaged(api, repo, message, options);
	} catch (error) {
		if (!(error instanceof HookFailure)) {
			throw error;
		}
		// Not awaited: it stays up until the user reacts, and the panel must not wait for that.
		offerWithoutHooks(api, repo, message, options, error).catch(showErrorOf(api, repo));
		return;
	}
	const branch = repo.state.HEAD?.name ?? repoName(repo);
	const done = options.amend ? `amended the last commit on ${branch}` : `committed to ${branch}`;
	if (!options.push) {
		announce(api, repo, done);
		return;
	}
	const pushed = await pushNow(api, repo).catch(error => {
		// The commit is made either way, which the error alone would leave in doubt.
		throw error instanceof KomitError ? new KomitError(`Committed, but not pushed. ${error.message}`, error.actions, error.details) : error;
	});
	if (pushed.state === 'pushed') {
		await announcePush(api, repo, pushed.remote, `committed and pushed ${pushed.branch} to ${pushed.remote}`);
	} else {
		announce(api, repo, pushed.state === 'declined' ? `${done}, but did not push` : done);
	}
}

async function offerWithoutHooks(
	api: GitAPI, repo: GitRepository, message: string, options: BoxOptions, failure: HookFailure,
): Promise<void> {
	const [skip, details] = ['Commit (No Hooks)', 'Show Details'];
	const cwd = repo.rootUri.fsPath;
	const snapshot = async () => `${await stagedTree(api.git.path, cwd)} ${await headCommit(api.git.path, cwd).catch(() => '')}`;
	const before = await snapshot();
	output().error(failure.details ?? failure.message);

	const picked = await vscode.window.showErrorMessage(
		about(api, repo, `a hook stopped the commit. ${failure.message}`), skip, ...(failure.details ? [details] : []));
	if (picked === details) {
		output().show(true);
	}
	if (picked !== skip) {
		return;
	}
	await exclusively(repo, 'commit', async () => {
		if (await snapshot() !== before) {
			throw new KomitError('The staged changes or the last commit changed since the hook failed. Nothing was committed; try again.');
		}
		await commit(api, repo, message, { ...options, noHooks: true });
	});
}

/** Takes the last commit back: its changes are staged again and its message is in the box. */
export function undoLastCommit(api: GitAPI, repo: GitRepository): Promise<void> {
	return exclusively(repo, 'commit', async () => {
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
		said(api, repo, `undid ${last.sha.slice(0, 7)}. Its changes are staged`);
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
	await naming(api, repo, () => action(api, repo));
}
