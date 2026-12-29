import * as vscode from 'vscode';
import type { GitAPI, GitRepository } from '../git/api';
import { hasStagedChanges } from '../git/staging';

const STAGED_CONTEXT_KEY = 'komit.hasStagedChanges';

/**
 * Drives the enablement context key. Keys are window-global with no per-input-box
 * scoping, so this is true when ANY repository has staged changes; FR-2's
 * confirmation is the per-repository backstop.
 */
export function watchStagedChanges(api: GitAPI, subscriptions: vscode.Disposable[]): void {
	const perRepo = new Map<string, vscode.Disposable>();

	const refresh = () => {
		const anyStaged = api.repositories.some(hasStagedChanges);
		vscode.commands.executeCommand('setContext', STAGED_CONTEXT_KEY, anyStaged);
	};

	const attach = (repo: GitRepository) => {
		perRepo.get(repo.rootUri.toString())?.dispose();
		perRepo.set(repo.rootUri.toString(), repo.state.onDidChange(refresh));
		refresh();
	};

	api.repositories.forEach(attach);
	subscriptions.push(
		api.onDidOpenRepository(attach),
		api.onDidCloseRepository(repo => {
			perRepo.get(repo.rootUri.toString())?.dispose();
			perRepo.delete(repo.rootUri.toString());
			refresh();
		}),
		new vscode.Disposable(() => perRepo.forEach(d => d.dispose())),
	);

	refresh();
}
