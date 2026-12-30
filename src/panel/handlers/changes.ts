import { discardChanges } from '../../ui/discard';
import { abortCurrent, continueCurrent, markResolved, openConflict } from '../../ui/operation';
import { apply, drop, openStashFile, pop, stash } from '../../ui/stash';
import { selects } from '../changes';
import type { RepoHandlers } from '../session';

const WHAT = ['tracked', 'untracked', 'staged'] as const;

/** Discarding, stashing, and getting through a merge or rebase. */
export const changeHandlers: RepoHandlers = {
	discard: (session, repo, selection) => discardChanges(session.api!, repo, selects(repo, selection)),

	openConflict: (_session, repo, { path }) => openConflict(repo, path),
	resolveConflict: (session, repo, { path }) => markResolved(session.api!, repo, path),
	continueOperation: (session, repo) => continueCurrent(session.api!, repo),
	abortOperation: (session, repo) => abortCurrent(session.api!, repo),

	stash: (session, repo, { what, name }) =>
		stash(session.api!, repo, WHAT.includes(what) ? what : 'tracked', String(name ?? '')),
	applyStash: (session, repo, { id }) => apply(session.api!, repo, id),
	popStash: (session, repo, { id }) => pop(session.api!, repo, id),
	dropStash: (session, repo, { id }) => drop(session.api!, repo, id),
	dropAllStashes: (session, repo) => drop(session.api!, repo),
	async showStash(session, repo, { id }) {
		await session.stashes.open(repo, id);
	},
	async openStashFile(session, repo, { id, path }) {
		const file = (await session.stashes.open(repo, id)).find(f => f.path === path);
		if (file) {
			await openStashFile(session.api!, repo, id, file);
		}
	},
	proposeStash: (session, repo) => session.stashes.names.propose(repo),
	cancelStashProposal: (session, repo) => session.stashes.names.cancel(repo),
};
