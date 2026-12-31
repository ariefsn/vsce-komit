import * as vscode from 'vscode';
import { providerTimeoutMs } from '../core/config';
import { KomitError } from '../core/errors';
import { keys } from '../core/keys';
import { suggestBranchName } from '../generate/branch-name';
import type { GitAPI, GitRepository } from '../git/api';
import { popStash, saveStash } from '../git/stash';
import { createBranch, SwitchBlocked, switchableBranches, switchBranch } from '../git/switch';
import { createProvider } from '../providers/create';
import { profileFor } from '../providers/profiles';
import { about, showErrorOf } from './announce';
import { exclusively } from './busy';
import { acknowledgeDestination } from './privacy';

export function switchTo(api: GitAPI, repo: GitRepository, branch: string): Promise<void> {
	return exclusively(repo, 'switch', async () => {
		const cwd = repo.rootUri.fsPath;
		try {
			await switchBranch(api.git.path, cwd, branch);
		} catch (error) {
			if (!(error instanceof SwitchBlocked)) {
				throw error;
			}
			await stashAndSwitch(api, repo, branch, error.untracked);
		} finally {
			await repo.status();
		}
	});
}

/** Uncommitted work is never thrown away: it goes into a stash, and comes back if switching still fails. */
async function stashAndSwitch(api: GitAPI, repo: GitRepository, branch: string, untracked: boolean): Promise<void> {
	const accept = 'Stash & Switch';
	const picked = await vscode.window.showWarningMessage(
		`Your changes are in the way of switching to ${branch}.`,
		{ modal: true, detail: 'Komit can put all of them in a stash first. You can bring them back at any time.' }, accept);
	if (picked !== accept) {
		return;
	}
	const cwd = repo.rootUri.fsPath;
	const id = await saveStash(api.git.path, cwd, untracked ? 'untracked' : 'tracked', `before switching to ${branch}`);
	try {
		await switchBranch(api.git.path, cwd, branch);
	} catch (error) {
		if (id) {
			await popStash(api.git.path, cwd, id);
		}
		throw error;
	}
	if (!id) {
		return;
	}
	const restore = 'Restore Here';
	// Not awaited: the switch is done, whatever happens to this notification.
	vscode.window.showInformationMessage(about(api, repo, `switched to ${branch}. Your changes are in a stash.`), restore).then(async choice => {
		if (choice === restore) {
			await exclusively(repo, 'switch', () => popStash(api.git.path, cwd, id).finally(() => repo.status()));
		}
	}).then(undefined, showErrorOf(api, repo));
}

export function startBranch(api: GitAPI, repo: GitRepository, name: string): Promise<void> {
	return exclusively(repo, 'switch', async () => {
		await createBranch(api.git.path, repo.rootUri.fsPath, name.trim());
		await repo.status();
	});
}

/** Asks the provider for a name that fits the changes. Undefined when the user did not agree to send them. */
export async function proposeBranch(
	context: vscode.ExtensionContext, api: GitAPI, repo: GitRepository, token: vscode.CancellationToken,
): Promise<string | undefined> {
	const profile = profileFor('commit');
	if (!profile) {
		throw new KomitError('Add a provider in the Providers tab first.');
	}
	const provider = await createProvider(profile, keys(), providerTimeoutMs(), repo.rootUri);
	return await acknowledgeDestination(context, provider, 'uncommitted changes')
		? suggestBranchName(api, repo, provider, token)
		: undefined;
}

/** The Command Palette's way in. */
export async function pickBranch(api: GitAPI, repo: GitRepository): Promise<void> {
	const { local, remote } = await switchableBranches(api.git.path, repo.rootUri.fsPath);
	const current = repo.state.HEAD?.name;
	const picked = await vscode.window.showQuickPick([
		{ label: '$(add) New branch…', create: true, name: '' },
		...local.filter(name => name !== current).map(name => ({ label: name, create: false, name })),
		...remote.map(name => ({ label: name, description: 'remote', create: false, name })),
	], { title: 'Komit: switch branch', placeHolder: current ? `Now on ${current}` : 'No branch is checked out' });
	if (!picked?.create) {
		return picked && switchTo(api, repo, picked.name);
	}
	const name = await vscode.window.showInputBox({ title: 'Komit: new branch', prompt: 'Starts at the current commit. Your changes come along.' });
	if (name?.trim()) {
		await startBranch(api, repo, name);
	}
}
