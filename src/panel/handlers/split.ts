import type { RepoHandlers } from '../session';

export const splitHandlers: RepoHandlers = {
	split: (session, repo) => session.split.propose(repo),
	cancelSplit: (session, repo) => session.split.cancel(repo),
	closeSplit: (session, repo) => session.split.close(repo),
	splitMessage: (session, repo, { commit, value }) => session.split.setMessage(repo, commit, String(value ?? '')),
	splitMove: (session, repo, { path, to }) => session.split.move(repo, path, to),
	splitOrder: (session, repo, { commit, by }) => session.split.reorder(repo, commit, by),
	splitRemove: (session, repo, { commit }) => session.split.remove(repo, commit),
	splitCommit: (session, repo, { commit }) => session.split.commit(repo, commit),
};
