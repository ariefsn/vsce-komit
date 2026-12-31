import { relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { KomitError, output } from '../core/errors';
import { type GitAPI, type GitChange, type GitRepository, GitStatus } from '../git/api';
import { backUpFiles, discardFiles, forgetFiles, restoreFiles } from '../git/discard';
import { unstagedChanges } from '../git/staging';
import { about, showErrorOf } from './announce';
import { exclusively } from './busy';

const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;

/**
 * Throws away changes that are not staged, after asking. New files go to the
 * Trash. Changes to the others can be brought back from the notification.
 */
export function discardChanges(api: GitAPI, repo: GitRepository, selected: (path: string) => boolean): Promise<void> {
	return exclusively(repo, 'discard', async () => {
		await repo.status();
		const changes = unstagedChanges(repo).filter(c => selected(c.uri.fsPath));
		if (!changes.length) {
			throw new KomitError('There are no changes to discard.');
		}
		const isNew = ({ status }: GitChange) => status === GitStatus.Untracked || status === GitStatus.IntentToAdd;
		const added = changes.filter(isNew);
		const edited = changes.filter(c => !isNew(c));

		if (!await confirmDiscard(api, repo, edited, added)) {
			return;
		}
		try {
			await throwAway(api, repo, edited, added);
		} finally {
			await repo.status();
		}
	});
}

export async function confirmDiscard(api: GitAPI, repo: GitRepository, edited: GitChange[], added: GitChange[]): Promise<boolean> {
	const accept = 'Discard';
	const undoable = !edited.length || await backUpFiles(api.git.path, repo.rootUri.fsPath) !== undefined;
	const all = [...edited, ...added];
	const names = all.slice(0, 8).map(c => pathIn(repo, c));
	const picked = await vscode.window.showWarningMessage(
		`Discard the changes in ${all.length === 1 ? names[0] : files(all.length)}?`,
		{
			modal: true,
			detail: [
				...(all.length > 1 ? [[...names, ...(all.length > names.length ? [`and ${all.length - names.length} more`] : [])].join('\n')] : []),
				...(edited.length ? [undoable ? 'You can undo this right after.' : 'This cannot be undone.'] : []),
				...(added.length ? [`${added.length === 1 && all.length === 1 ? 'It is new, so it' : `${files(added.length)} that ${added.length === 1 ? 'is' : 'are'} new`} will go to the Trash.`] : []),
				'What is staged stays as it is.',
			].join('\n\n'),
		},
		accept,
	);
	return picked === accept;
}

async function throwAway(api: GitAPI, repo: GitRepository, edited: GitChange[], added: GitChange[]): Promise<void> {
	const gitPath = api.git.path;
	const cwd = repo.rootUri.fsPath;
	const paths = edited.map(c => pathIn(repo, c));
	if (paths.length) {
		// Taken now, not when asking: the files may have changed while the dialog was up.
		const backup = await backUpFiles(gitPath, cwd);
		await discardFiles(gitPath, cwd, paths);
		if (backup) {
			offerUndo(api, repo, backup, paths);
		}
	}

	const kept: string[] = [];
	for (const change of added) {
		try {
			await trash(change);
			if (change.status === GitStatus.IntentToAdd) {
				await forgetFiles(gitPath, cwd, [pathIn(repo, change)]);
			}
		} catch (error) {
			output().warn(`${change.uri.fsPath}: ${(error as Error).message}`);
			kept.push(pathIn(repo, change));
		}
	}
	if (kept.length) {
		throw new KomitError(`${files(kept.length)} could not be moved to the Trash and ${kept.length === 1 ? 'was' : 'were'} left in place.`, [], kept.join('\n'));
	}
}

/** Replaced in tests, which must not fill up the real one. */
export const bin = { put: async (uri: vscode.Uri): Promise<void> => vscode.workspace.fs.delete(uri, { useTrash: true }) };

async function trash({ uri }: GitChange): Promise<void> {
	const { type } = await vscode.workspace.fs.stat(uri);
	if (type === vscode.FileType.Directory) {
		// Git lists a folder as one entry when it is a repository of its own, with a history to lose.
		throw new Error('This is another repository.');
	}
	await bin.put(uri);
}

function offerUndo(api: GitAPI, repo: GitRepository, backup: string, paths: string[]): void {
	const undo = 'Undo';
	vscode.window.showInformationMessage(about(api, repo, `discarded the changes in ${paths.length === 1 ? paths[0] : files(paths.length)}.`), undo).then(async picked => {
		if (picked === undo) {
			await exclusively(repo, 'discard', () =>
				restoreFiles(api.git.path, repo.rootUri.fsPath, backup, paths).finally(() => repo.status()));
		}
	}).then(undefined, showErrorOf(api, repo));
}

function pathIn(repo: GitRepository, { uri }: GitChange): string {
	return relative(repo.rootUri.fsPath, uri.fsPath).split(sep).join('/');
}
