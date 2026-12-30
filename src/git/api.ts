import * as vscode from 'vscode';
import { KomitError } from '../core/errors';

/** Minimal shape of the built-in Git extension API (vscode.git), typed locally to avoid a dependency. */

export interface GitChange {
	readonly uri: vscode.Uri;
	/** Differs from `uri` only for a rename or copy. */
	readonly originalUri: vscode.Uri;
	readonly status: GitStatus;
}

/** The members of vscode.git's Status enum that Komit tells apart. */
export enum GitStatus {
	IndexModified = 0,
	IndexAdded = 1,
	IndexDeleted = 2,
	IndexRenamed = 3,
	IndexCopied = 4,
	Modified = 5,
	Deleted = 6,
	Untracked = 7,
	Ignored = 8,
	IntentToAdd = 9,
	IntentToRename = 10,
	TypeChanged = 11,
}

export interface GitRepositoryState {
	readonly indexChanges: GitChange[];
	readonly workingTreeChanges: GitChange[];
	/** Conflicted files during a merge or rebase. */
	readonly mergeChanges: GitChange[];
	/** Only filled when git.untrackedChanges is "separate"; otherwise they are in workingTreeChanges. */
	readonly untrackedChanges?: GitChange[];
	readonly HEAD: {
		readonly name?: string;
		readonly commit?: string;
		/** Commits only here, and only on the upstream, as of the last fetch. */
		readonly ahead?: number;
		readonly behind?: number;
		/** The remote is "." when the branch follows another local one. */
		readonly upstream?: { readonly remote: string; readonly name: string };
	} | undefined;
	readonly remotes?: { readonly name: string }[];
	readonly onDidChange: vscode.Event<void>;
}

export interface GitRepository {
	readonly rootUri: vscode.Uri;
	readonly inputBox: { value: string };
	readonly state: GitRepositoryState;
	add(paths: string[]): Promise<void>;
	/** Unstages, despite the name: `git reset HEAD -- <paths>`. */
	revert(paths: string[]): Promise<void>;
	/** While a rebase waits, this continues it instead of making a commit of its own. */
	commit(message: string, options?: { amend?: boolean }): Promise<void>;
	status(): Promise<void>;
	/** From the upstream, the way pull.rebase and pull.ff say. */
	pull(): Promise<void>;
	fetch(): Promise<void>;
	push(remote: string, branch: string, setUpstream: boolean): Promise<void>;
}

export interface GitAPI {
	readonly git: { readonly path: string };
	readonly repositories: GitRepository[];
	readonly onDidOpenRepository: vscode.Event<GitRepository>;
	readonly onDidCloseRepository: vscode.Event<GitRepository>;
	openRepository?(root: vscode.Uri): Promise<GitRepository | null>;
	toGitUri(uri: vscode.Uri, ref: string): vscode.Uri;
}

interface GitExtension {
	readonly enabled: boolean;
	readonly onDidChangeEnablement: vscode.Event<boolean>;
	getAPI(version: 1): GitAPI;
}

export async function getGitAPI(): Promise<GitAPI | undefined> {
	const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
	if (!extension) {
		return undefined;
	}

	const exports = extension.isActive ? extension.exports : await extension.activate();
	return exports.enabled ? exports.getAPI(1) : undefined;
}

export async function requireGitAPI(): Promise<GitAPI> {
	const api = await getGitAPI();
	if (!api) {
		throw new KomitError('The built-in Git extension is not available.');
	}
	return api;
}
