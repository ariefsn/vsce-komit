import { KomitError } from '../../core/errors';
import { commitTask, tasks } from '../../core/tasks';
import type { GitRepository } from '../../git/api';
import { unstagedChanges } from '../../git/staging';
import { profileFor } from '../../providers/profiles';
import { commitFromBox, undoLastCommit } from '../../ui/commit';
import { generate, generateAgain } from '../../ui/generate-commit';
import { openChange, openFile, selects } from '../changes';
import type { RepoHandlers } from '../session';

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
	regenerate: (session, repo) => generateAgain(session.context, requireProvider(repo)),
	cancel: (_session, repo) => tasks.cancel(commitTask(repo.rootUri)),
	// Anything but the known words is a plain commit.
	commit: (session, repo, { how }) => commitFromBox(session.api!, repo, { amend: how === 'amend', noHooks: how === 'noHooks', push: how === 'push' }),
	undoCommit: (session, repo) => undoLastCommit(session.api!, repo),
};

/** The panel has its own form for adding one, so the picker the command would open stays shut. */
function requireProvider(repo: GitRepository): GitRepository {
	if (!profileFor('commit')) {
		throw new KomitError('Add a provider in the Providers tab first.');
	}
	return repo;
}
