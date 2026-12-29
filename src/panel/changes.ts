import { basename, dirname, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { contains } from '../core/paths';
import { type GitAPI, type GitChange, type GitRepository, GitStatus } from '../git/api';
import { gitError } from '../git/commit';
import { unstagedChanges } from '../git/staging';
import type { Selection } from './messages';

/** More rows than this only slow the panel down; Source Control still lists everything. */
const MAX_FILES = 300;

export function selects(repo: GitRepository, { path, folder }: Selection): (path: string) => boolean {
	if (path) {
		return candidate => candidate === path;
	}
	if (folder) {
		const root = join(repo.rootUri.fsPath, folder);
		return candidate => contains(root, candidate);
	}
	return () => true;
}

const LETTERS: Partial<Record<GitStatus, [string, string]>> = {
	[GitStatus.IndexModified]: ['M', 'Modified'],
	[GitStatus.IndexAdded]: ['A', 'Added'],
	[GitStatus.IndexDeleted]: ['D', 'Deleted'],
	[GitStatus.IndexRenamed]: ['R', 'Renamed'],
	[GitStatus.IndexCopied]: ['C', 'Copied'],
	[GitStatus.Modified]: ['M', 'Modified'],
	[GitStatus.Deleted]: ['D', 'Deleted'],
	[GitStatus.Untracked]: ['U', 'Untracked'],
	[GitStatus.IntentToAdd]: ['A', 'Added'],
	[GitStatus.IntentToRename]: ['R', 'Renamed'],
	[GitStatus.TypeChanged]: ['T', 'Type changed'],
};

export function describeChanges(repo: GitRepository, changes: GitChange[]) {
	return changes.slice(0, MAX_FILES).map(change => {
		const path = change.uri.fsPath;
		const folder = dirname(relative(repo.rootUri.fsPath, path));
		const [letter, status] = LETTERS[change.status] ?? ['M', 'Changed'];
		return { path, name: basename(path), folder: folder === '.' ? '' : folder.split(sep).join('/'), letter, status };
	});
}

/** Shows a change the way Source Control does: against HEAD when staged, against the index when not. */
export async function openChange(api: GitAPI, repo: GitRepository, message: { path: string; staged: boolean }): Promise<void> {
	const list = message.staged ? repo.state.indexChanges : unstagedChanges(repo);
	const change = list.find(c => c.uri.fsPath === message.path);
	if (!change) {
		return;
	}
	const { uri, status } = change;
	const before = api.toGitUri(change.originalUri ?? uri, message.staged ? 'HEAD' : '~');
	const after = message.staged ? api.toGitUri(uri, '') : uri;
	const options: vscode.TextDocumentShowOptions = { preview: true };

	try {
		switch (status) {
			case GitStatus.IndexDeleted:
			case GitStatus.Deleted:
				await vscode.commands.executeCommand('vscode.open', before, options, `${basename(uri.fsPath)} (Deleted)`);
				return;
			case GitStatus.IndexAdded:
			case GitStatus.Untracked:
			case GitStatus.IntentToAdd:
				await vscode.commands.executeCommand('vscode.open', after, options);
				return;
			default:
				await vscode.commands.executeCommand('vscode.diff', before, after,
					`${basename(uri.fsPath)} (${message.staged ? 'Index' : 'Working Tree'})`, options);
		}
	} catch (error) {
		throw gitError('Could not open the change', error);
	}
}

/** Opens the file as it is on disk, ready to edit, rather than a diff of it. */
export async function openFile(repo: GitRepository, path: string): Promise<void> {
	const known = [...repo.state.indexChanges, ...unstagedChanges(repo)].find(c => c.uri.fsPath === path);
	if (known) {
		await vscode.commands.executeCommand('vscode.open', known.uri, { preview: false });
	}
}
