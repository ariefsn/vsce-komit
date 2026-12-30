import { basename } from 'node:path';
import * as vscode from 'vscode';
import { providerTimeoutMs } from '../core/config';
import { KomitError, showError } from '../core/errors';
import { keys } from '../core/keys';
import { suggestStashName } from '../generate/stash-name';
import type { GitAPI, GitRepository } from '../git/api';
import { gitError } from '../git/run';
import {
	applyStash, dropStash, listStashes, popStash, saveStash, type Stash, type StashFile, type StashWhat, undropStash,
} from '../git/stash';
import { createProvider } from '../providers/create';
import { profileFor } from '../providers/profiles';
import { exclusively } from './busy';
import { acknowledgeDestination } from './privacy';

const said = (text: string) => { vscode.window.setStatusBarMessage(`Komit: ${text}`, 5000); };

function change(repo: GitRepository, work: (cwd: string) => Promise<void>): Promise<void> {
	return exclusively(repo, 'stash', () => work(repo.rootUri.fsPath).finally(() => repo.status()));
}

export function stash(api: GitAPI, repo: GitRepository, what: StashWhat, name = ''): Promise<void> {
	return change(repo, async cwd => {
		if (!await saveStash(api.git.path, cwd, what, name)) {
			throw new KomitError(what === 'staged' ? 'Nothing is staged, so there is nothing to stash.'
				: what === 'tracked' ? 'There is nothing to stash. New files are only included with Stash (Include Untracked).'
					: 'There is nothing to stash.');
		}
		said('changes stashed');
	});
}

/** Leaves the stash in the list. */
export function apply(api: GitAPI, repo: GitRepository, id?: string): Promise<void> {
	return change(repo, async cwd => {
		await applyStash(api.git.path, cwd, id ?? await latest(api, cwd));
		said('stash applied');
	});
}

/** Takes the stash off the list once it is applied. */
export function pop(api: GitAPI, repo: GitRepository, id?: string): Promise<void> {
	return change(repo, async cwd => {
		await popStash(api.git.path, cwd, id ?? await latest(api, cwd));
		said('stash applied and dropped');
	});
}

async function latest(api: GitAPI, cwd: string): Promise<string> {
	const [first] = await listStashes(api.git.path, cwd);
	if (!first) {
		throw new KomitError('There are no stashes.');
	}
	return first.id;
}

/** One stash, or all that are listed now when no id is given. */
export function drop(api: GitAPI, repo: GitRepository, id?: string): Promise<void> {
	return change(repo, async cwd => {
		const all = await listStashes(api.git.path, cwd);
		const doomed = id ? all.filter(s => s.id === id) : all;
		if (!doomed.length) {
			throw new KomitError(id ? 'That stash is gone. It may have been applied or dropped elsewhere.' : 'There are no stashes.');
		}
		const accept = id ? 'Drop' : 'Drop All';
		const picked = await vscode.window.showWarningMessage(
			id ? `Drop the stash "${doomed[0].name}"?` : doomed.length === 1 ? 'Drop the only stash?' : `Drop all ${doomed.length} stashes?`,
			{ modal: true, detail: 'The changes in it are not in your files. You can undo this right after.' }, accept);
		if (picked !== accept) {
			return;
		}
		// One by one, so a stash that was added while the dialog was up survives.
		const dropped: Stash[] = [];
		try {
			for (const one of doomed) {
				await dropStash(api.git.path, cwd, one.id);
				dropped.push(one);
			}
		} finally {
			if (dropped.length) {
				offerUndo(api, repo, dropped);
			}
		}
	});
}

function offerUndo(api: GitAPI, repo: GitRepository, dropped: Stash[]): void {
	const undo = 'Undo';
	vscode.window.showInformationMessage(
		dropped.length === 1 ? `Komit: dropped the stash "${dropped[0].name}".` : `Komit: dropped ${dropped.length} stashes.`, undo,
	).then(async picked => {
		if (picked === undo) {
			await change(repo, async cwd => {
				// Each goes on top, so the oldest first.
				for (const one of [...dropped].reverse()) {
					await undropStash(api.git.path, cwd, one);
				}
			});
		}
	}).then(undefined, showError);
}

/** Shows what the stash did to a file, next to how it was before. */
export async function openStashFile(api: GitAPI, repo: GitRepository, id: string, { path, letter }: StashFile): Promise<void> {
	const uri = vscode.Uri.joinPath(repo.rootUri, ...path.split('/'));
	const at = (ref: string) => api.toGitUri(uri, ref);
	const options: vscode.TextDocumentShowOptions = { preview: true };
	const title = `${basename(path)} (Stash)`;
	try {
		if (letter === 'M') {
			await vscode.commands.executeCommand('vscode.diff', at(`${id}^1`), at(id), title, options);
		} else {
			await vscode.commands.executeCommand('vscode.open', at(letter === 'D' ? `${id}^1` : letter === 'U' ? `${id}^3` : id), options, title);
		}
	} catch (error) {
		throw gitError('Could not open the file', error);
	}
}

/** Undefined when the user did not agree to send the changes. */
export async function proposeStashName(
	context: vscode.ExtensionContext, api: GitAPI, repo: GitRepository, token: vscode.CancellationToken,
): Promise<string | undefined> {
	const profile = profileFor('commit');
	if (!profile) {
		throw new KomitError('Add a provider in the Providers tab first.');
	}
	const provider = await createProvider(profile, keys(), providerTimeoutMs(), repo.rootUri);
	return await acknowledgeDestination(context, provider, 'uncommitted changes')
		? suggestStashName(api, repo, provider, token)
		: undefined;
}

/** The Command Palette's way in. */
export async function stashWithName(api: GitAPI, repo: GitRepository): Promise<void> {
	const name = await vscode.window.showInputBox({ title: 'Komit: stash', prompt: 'A name, if you want one. New files are included.' });
	if (name !== undefined) {
		await stash(api, repo, 'untracked', name);
	}
}
