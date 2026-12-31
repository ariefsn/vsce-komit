import { startBranch, switchTo } from '../../ui/branch';
import { fetchBranches, pullBranch, pushBranch } from '../../ui/sync';
import type { RepoHandlers } from '../session';

export const syncHandlers: RepoHandlers = {
	push: (session, repo) => pushBranch(session.api!, repo),
	pull: (session, repo) => pullBranch(session.api!, repo),
	fetch: (session, repo) => fetchBranches(session.api!, repo),
	loadBranches: (session, repo) => session.branches.load(repo),
	switchBranch: (session, repo, { name }) => switchTo(session.api!, repo, String(name)),
	createBranch: (session, repo, { name }) => startBranch(session.api!, repo, String(name)),
	proposeBranch: (session, repo) => session.branches.names.propose(repo),
	cancelProposal: (session, repo) => session.branches.names.cancel(repo),
};
