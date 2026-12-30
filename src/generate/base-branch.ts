import * as vscode from 'vscode';
import type { GitAPI, GitRepository } from '../git/api';
import { type BasePreselection, listBranches, resolveBaseBranch } from '../git/branches';

/** The branches a PR could target, with the best guess. */
export async function baseChoices(
	context: vscode.ExtensionContext,
	api: GitAPI,
	repo: GitRepository,
): Promise<{ suggested: BasePreselection | undefined; branches: string[] }> {
	const cwd = repo.rootUri.fsPath;
	const head = repo.state.HEAD?.name;
	const configured = vscode.workspace.getConfiguration('komit').get<string>('baseBranch') ?? '';
	const [suggested, branches] = await Promise.all([
		resolveBaseBranch(api.git.path, cwd, configured, lastBase(context, repo.rootUri), head),
		listBranches(api.git.path, cwd, head),
	]);
	return { suggested, branches };
}

const LAST_BASE_KEY = 'komit.lastBaseBranch';

function lastBase(context: vscode.ExtensionContext, rootUri: vscode.Uri): string | undefined {
	return context.workspaceState.get<Record<string, string>>(LAST_BASE_KEY)?.[rootUri.toString()];
}

/** Keyed per repository, so repositories with different bases do not fight. */
export function rememberBase(context: vscode.ExtensionContext, rootUri: vscode.Uri, base: string): Thenable<void> {
	const stored = context.workspaceState.get<Record<string, string>>(LAST_BASE_KEY) ?? {};
	return context.workspaceState.update(LAST_BASE_KEY, { ...stored, [rootUri.toString()]: base });
}
