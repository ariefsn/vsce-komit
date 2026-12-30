import * as vscode from 'vscode';
import { providerTimeoutMs } from '../../core/config';
import { KomitError } from '../../core/errors';
import { keys } from '../../core/keys';
import { realPath } from '../../core/paths';
import { linkTokens, tasks } from '../../core/tasks';
import type { GitAPI, GitRepository } from '../../git/api';
import { runGit } from '../../git/run';
import { createProvider } from '../../providers/create';
import { profileFor, type ProviderTask } from '../../providers/profiles';
import type { Provider } from '../../providers/types';
import { acknowledgeDestination } from '../../ui/privacy';

/**
 * Finds the repository a path belongs to, going by git rather than by folder
 * names: a worktree or nested repository inside an open folder is its own
 * repository and must not be mistaken for the one around it.
 */
export async function findRepository(api: GitAPI, path: string | undefined): Promise<GitRepository> {
	if (!path) {
		throw new KomitError('No repository path was given.');
	}
	const top = (await runGit(api.git.path, path, ['rev-parse', '--show-toplevel']).catch(() => '')).trim();
	if (!top) {
		throw new KomitError(`${path} is not inside a Git repository.`);
	}
	const root = realPath(top);
	const find = () => api.repositories.find(r => realPath(r.rootUri.fsPath) === root);

	const repo = find() ?? await api.openRepository?.(vscode.Uri.file(top)).catch(() => null) ?? find();
	if (!repo) {
		throw new KomitError(`${root} is not open in the editor's Source Control view. Open it there and try again.`);
	}
	return repo;
}

export async function openProvider(
	context: vscode.ExtensionContext,
	repo: GitRepository,
	task: ProviderTask,
	token: vscode.CancellationToken,
): Promise<Provider> {
	const profile = profileFor(task);
	if (!profile) {
		throw new KomitError('Komit has no AI provider yet. Ask the user to add one in the Komit panel, under Providers, or with "komit provider add" in a terminal.');
	}
	const provider = await createProvider(profile, keys(), providerTimeoutMs(), repo.rootUri);
	if (!await acknowledgeDestination(context, provider, task === 'pr' ? 'branch diff and commit messages' : 'staged diff')) {
		throw new KomitError(`The user did not agree to send the changes to ${provider.destination}.`);
	}
	stillWanted(token, 'Nothing was sent');
	return provider;
}

export async function exclusive(
	key: string,
	token: vscode.CancellationToken,
	work: (token: vscode.CancellationToken) => Promise<string | undefined>,
): Promise<string> {
	if (tasks.has(key)) {
		throw new KomitError('Komit is already generating for this repository. Wait for it to finish, then try again.');
	}
	const text = await tasks.run(key, async cancelled => {
		const linked = linkTokens(token, cancelled);
		try {
			return await work(linked.token);
		} finally {
			linked.dispose();
		}
	});
	if (!text) {
		throw new KomitError('The user cancelled the generation.');
	}
	return text;
}

export async function branchName(api: GitAPI, cwd: string): Promise<string> {
	return (await runGit(api.git.path, cwd, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim() || '(detached HEAD)';
}

export function stillWanted(token: vscode.CancellationToken, outcome: string): void {
	if (token.isCancellationRequested) {
		vscode.window.showWarningMessage(`Komit: the agent stopped waiting. ${outcome}.`);
		throw new vscode.CancellationError();
	}
}
