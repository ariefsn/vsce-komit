import { basename } from 'node:path';
import * as vscode from 'vscode';
import type { GitAPI, GitRepository } from './api';

/**
 * Resolves which repository the command applies to (FR-13): the SourceControl the
 * button was clicked in, else the sole repository, else the one owning the active
 * editor, else the first.
 */
export function resolveRepository(api: GitAPI, rootUri: vscode.Uri | undefined): GitRepository | undefined {
	const repos = api.repositories;
	if (repos.length === 0) {
		return undefined;
	}

	if (rootUri) {
		const match = repos.find(r => r.rootUri.toString() === rootUri.toString());
		if (match) {
			return match;
		}
	}

	if (repos.length === 1) {
		return repos[0];
	}

	return repoOwningActiveEditor(repos) ?? repos[0];
}

/** Longest matching root wins, so a repository nested inside another still claims its own files. */
export function repoOwningActiveEditor(repos: GitRepository[]): GitRepository | undefined {
	const active = vscode.window.activeTextEditor?.document.uri;
	if (!active) {
		return undefined;
	}

	return repos
		.filter(r => active.fsPath.startsWith(r.rootUri.fsPath))
		.sort((a, b) => b.rootUri.fsPath.length - a.rootUri.fsPath.length)[0];
}

/** Folder name of the repository, which is what people call it in conversation. */
export function repoName(repo: GitRepository): string {
	return basename(repo.rootUri.fsPath);
}

/**
 * Name to put in front of a progress or result message, so that with several
 * repositories open it is clear which one is running. Undefined for a lone
 * repository, where the name would be noise.
 */
export function repoLabel(api: GitAPI, repo: GitRepository): string | undefined {
	return api.repositories.length > 1 ? repoName(repo) : undefined;
}
