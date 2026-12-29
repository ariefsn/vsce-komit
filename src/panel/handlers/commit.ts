import * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { commitTask, tasks } from '../../core/tasks';
import type { GitRepository } from '../../git/api';
import { commitStaged } from '../../git/commit';
import { repoName } from '../../git/repositories';
import { hasStagedChanges, unstagedChanges } from '../../git/staging';
import { getActiveProfile } from '../../providers/profiles';
import { generate, offerToStageAll } from '../../ui/generate-commit';
import { openChange, openFile, selects } from '../changes';
import type { RepoHandlers, Session } from '../session';

export const commitHandlers: RepoHandlers = {
	message(session, repo, { value }) {
		repo.inputBox.value = String(value ?? '');
		session.lastMessage = repo.inputBox.value;
	},

	async stage(_session, repo, selection) {
		// Paths are looked up among the known changes, never taken as given.
		const paths = unstagedChanges(repo).map(c => c.uri.fsPath).filter(selects(repo, selection));
		if (paths.length) {
			await repo.add(paths);
		}
	},

	async unstage(_session, repo, selection) {
		const selected = selects(repo, selection);
		const changes = repo.state.indexChanges.filter(c => selected(c.uri.fsPath));
		// Both halves of a rename are staged, so both have to come out.
		const paths = [...new Set(changes.flatMap(c => [c.uri.fsPath, (c.originalUri ?? c.uri).fsPath]))];
		if (paths.length) {
			await repo.revert(paths);
		}
	},

	open: (session, repo, message) => openChange(session.api!, repo, message),
	openFile: (_session, repo, { path }) => openFile(repo, path),
	generate: (session, repo) => generate(session.context, requireProvider(repo).rootUri),
	regenerate: (session, repo) => generate(session.context, requireProvider(repo).rootUri, true),
	cancel: (_session, repo) => tasks.cancel(commitTask(repo.rootUri)),
	commit,
};

/** The panel has its own form for adding one, so the picker the command would open stays shut. */
function requireProvider(repo: GitRepository): GitRepository {
	if (!getActiveProfile()) {
		throw new KomitError('Add a provider in the Providers tab first.');
	}
	return repo;
}

async function commit(session: Session, repo: GitRepository): Promise<void> {
	if (session.committing) {
		return;
	}
	const message = repo.inputBox.value;
	if (!message.trim()) {
		throw new KomitError('Write or generate a message first.');
	}
	if (!hasStagedChanges(repo) && !await offerToStageAll(repo)) {
		return;
	}
	session.committing = true;
	session.update();
	try {
		await commitStaged(session.api!, repo, message);
		vscode.window.setStatusBarMessage(`Komit: committed to ${repo.state.HEAD?.name ?? repoName(repo)}`, 4000);
	} finally {
		session.committing = false;
	}
}
