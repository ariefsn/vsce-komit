import * as vscode from 'vscode';
import type { GitAPI, GitRepository } from '../git/api';
import { repoName, repoOwningActiveEditor } from '../git/repositories';
import { hasStagedChanges } from '../git/staging';

interface RepoItem extends vscode.QuickPickItem {
	repo: GitRepository;
}

/**
 * Resolves the repository, asking when there is real ambiguity. VS Code exposes
 * no way to read which Source Control section has focus, so a command invoked
 * from the palette in a multi-repository workspace has to ask rather than guess.
 * A command invoked from a repository's own SCM menu carries its rootUri and
 * never prompts.
 */
export async function pickRepository(
	api: GitAPI,
	rootUri: vscode.Uri | undefined,
): Promise<GitRepository | undefined> {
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

	// Only the editor owner earns the check. resolveRepository's last resort is
	// "whichever came first", which is exactly the guess this picker exists to
	// stop making, so it must not be dressed up as a recommendation.
	const guess = repoOwningActiveEditor(repos);
	const ordered = [...repos].sort((a, b) => rank(a, guess) - rank(b, guess));

	// detail always renders on a second row, so the check goes in the label.
	const items: RepoItem[] = ordered.map(repo => ({
		label: repo === guess ? `$(check) ${repoName(repo)}` : `$(repo) ${repoName(repo)}`,
		description: [repo.state.HEAD?.name, repo === guess ? 'active editor' : undefined]
			.filter(Boolean).join(' · '),
		detail: vscode.workspace.asRelativePath(repo.rootUri, true),
		repo,
	}));

	const picked = await vscode.window.showQuickPick(items, {
		title: 'Komit: which repository?',
		placeHolder: 'Pick the repository to work on',
		matchOnDetail: true,
	});

	return picked?.repo;
}

/** Best guess first, then repositories with staged changes, then the rest. */
function rank(repo: GitRepository, guess: GitRepository | undefined): number {
	if (repo === guess) {
		return 0;
	}
	return hasStagedChanges(repo) ? 1 : 2;
}
