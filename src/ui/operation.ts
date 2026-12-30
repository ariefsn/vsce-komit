import { relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { abortOperation, continueOperation, currentOperation, deletedBy, hasConflictMarkers, resolveConflict } from '../git/operation';
import { exclusively } from './busy';

const said = (text: string) => { vscode.window.setStatusBarMessage(`Komit: ${text}`, 5000); };

/** Only files that git lists as conflicted, never a path taken as given. */
function conflict(repo: GitRepository, path: string): vscode.Uri {
	const found = repo.state.mergeChanges.find(c => c.uri.fsPath === path);
	if (!found) {
		throw new KomitError('That file has no conflict any more.');
	}
	return found.uri;
}

export async function openConflict(repo: GitRepository, path: string): Promise<void> {
	const uri = conflict(repo, path);
	const merge = vscode.workspace.getConfiguration('git', uri).get<boolean>('mergeEditor') ?? false;
	const commands = await vscode.commands.getCommands(true);
	if (merge && commands.includes('git.openMergeEditor')) {
		await vscode.commands.executeCommand('git.openMergeEditor', uri);
	} else {
		await vscode.commands.executeCommand('vscode.open', uri, { preview: false });
	}
}

/** Takes the file as it is now. Asks when that is not clearly what the user means. */
export function markResolved(api: GitAPI, repo: GitRepository, path: string): Promise<void> {
	return exclusively(repo, 'operation', async () => {
		const gitPath = api.git.path;
		const cwd = repo.rootUri.fsPath;
		const file = conflict(repo, path).fsPath;
		const name = relative(cwd, file).split(sep).join('/');

		const document = vscode.workspace.textDocuments.find(d => d.uri.fsPath === file);
		if (document?.isDirty) {
			throw new KomitError(`${name} has changes that are not saved. Save it first.`);
		}
		const deleted = await deletedBy(gitPath, cwd, name);
		let how: 'keep' | 'delete' = deleted === 'both' ? 'delete' : 'keep';
		if (deleted === 'us' || deleted === 'them') {
			const [keep, remove] = ['Keep File', 'Delete File'];
			const picked = await vscode.window.showWarningMessage(
				`${name} was changed on one side and deleted on the other. What should become of it?`, { modal: true }, keep, remove);
			if (!picked) {
				return;
			}
			how = picked === keep ? 'keep' : 'delete';
		} else if (!deleted && await hasConflictMarkers(file)) {
			const accept = 'Mark as Resolved';
			const picked = await vscode.window.showWarningMessage(
				`${name} still has conflict markers in it. Mark it as resolved anyway?`, { modal: true }, accept);
			if (picked !== accept) {
				return;
			}
		}
		await resolveConflict(gitPath, cwd, name, how).finally(() => repo.status());
	});
}

export function continueCurrent(api: GitAPI, repo: GitRepository): Promise<void> {
	return exclusively(repo, 'operation', async () => {
		const cwd = repo.rootUri.fsPath;
		const operation = await currentOperation(api.git.path, cwd);
		const message = repo.inputBox.value;
		await continueOperation(api.git.path, cwd, message).finally(() => repo.status());
		if (operation === 'merge' && repo.inputBox.value === message) {
			repo.inputBox.value = '';
		}
		said(`${operation} finished`);
	});
}

export function abortCurrent(api: GitAPI, repo: GitRepository): Promise<void> {
	return exclusively(repo, 'operation', async () => {
		const cwd = repo.rootUri.fsPath;
		const operation = await currentOperation(api.git.path, cwd);
		if (!operation) {
			throw new KomitError('There is nothing to abort.');
		}
		const accept = `Abort ${operation[0].toUpperCase()}${operation.slice(1)}`;
		const picked = await vscode.window.showWarningMessage(
			`Abort the ${operation}?`,
			{ modal: true, detail: `The branch goes back to how it was before the ${operation} started. Conflicts you have resolved so far are lost.` },
			accept,
		);
		if (picked === accept) {
			await abortOperation(api.git.path, cwd, operation).finally(() => repo.status());
			said(`${operation} aborted`);
		}
	});
}
