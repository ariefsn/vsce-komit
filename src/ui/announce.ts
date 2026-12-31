import * as vscode from 'vscode';
import { nameRepository, showError } from '../core/errors';
import { nounFor } from '../forge/cli';
import { parseRemoteUrl } from '../forge/remote-url';
import type { GitAPI, GitRepository } from '../git/api';
import { isBaseBranch } from '../git/branches';
import { repoLabel } from '../git/repositories';
import { runGit } from '../git/run';

/** A result as the user reads it. With several repositories open it says which one this is about. */
export function about(api: GitAPI, repo: GitRepository, text: string): string {
	const name = repoLabel(api, repo);
	return `Komit: ${name ? `[${name}] ` : ''}${text}`;
}

/** Lets an error of `work` say which repository it is about. */
export async function naming<T>(api: GitAPI, repo: GitRepository, work: () => T | PromiseLike<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		nameRepository(error, repoLabel(api, repo));
		throw error;
	}
}

/** For what nobody waits for, such as the button of a notification. */
export const showErrorOf = (api: GitAPI, repo: GitRepository) => (error: unknown): Promise<void> => {
	nameRepository(error, repoLabel(api, repo));
	return showError(error);
};

/** Says that something worked, wherever the user is by now. Never waits for the notification to close. */
export function announce(api: GitAPI, repo: GitRepository, text: string): void {
	void vscode.window.showInformationMessage(about(api, repo, text));
}

/** For what the user is watching anyway. */
export function said(api: GitAPI, repo: GitRepository, text: string): void {
	vscode.window.setStatusBarMessage(about(api, repo, text), 5000);
}

/** The same for a push, with the way to a pull request unless the branch is one that others merge into. */
export async function announcePush(api: GitAPI, repo: GitRepository, remote: string, text: string): Promise<void> {
	const noun = await requestNoun(api, repo, remote).catch(() => undefined);
	const create = noun && `Create ${noun}`;
	vscode.window.showInformationMessage(about(api, repo, text), ...(create ? [create] : [])).then(async picked => {
		if (picked && picked === create) {
			await vscode.commands.executeCommand('komit.showPr', repo.rootUri.toString());
		}
	}).then(undefined, showErrorOf(api, repo));
}

async function requestNoun(api: GitAPI, repo: GitRepository, remote: string): Promise<'PR' | 'MR' | undefined> {
	const cwd = repo.rootUri.fsPath;
	const branch = repo.state.HEAD?.name;
	const location = parseRemoteUrl(await runGit(api.git.path, cwd, ['remote', 'get-url', remote]));
	const configured = vscode.workspace.getConfiguration('komit', repo.rootUri).get<string>('baseBranch') ?? '';
	if (!branch || !location || await isBaseBranch(api.git.path, cwd, configured, remote, branch)) {
		return undefined;
	}
	return nounFor(/(^|\.)gitlab\./.test(location.host) ? 'gitlab' : 'github');
}
