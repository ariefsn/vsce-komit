import * as vscode from 'vscode';
import { addTag, pushTags, removeRemoteTag, removeTag } from '../../ui/tags';
import type { RepoHandlers } from '../session';

export const graphHandlers: RepoHandlers = {
	graphScope: (session, repo, { all }) => session.graph.setScope(repo, all === true),
	graphSearch: (session, repo, { value }) => session.graph.search(repo, String(value ?? '')),
	graphMore: (session, repo) => session.graph.loadMore(repo),
	showCommit: (session, repo, { id }) => session.graph.toggle(repo, id),
	openCommitFile: (session, repo, { id, path }) => session.graph.openFile(repo, id, path),
	async copyCommit(session, repo, { id }) {
		const known = session.graph.known(repo, id);
		if (known) {
			await vscode.env.clipboard.writeText(known);
			vscode.window.setStatusBarMessage(`Komit: copied ${known.slice(0, 7)}`, 3000);
		}
	},

	askTags: (session, repo) => session.tags.ask(repo),
	async createTag(session, repo, { name, message, id }) {
		const commit = session.graph.known(repo, id);
		// Not the last commit instead, when the one that was meant is no longer there.
		if (id && !commit) {
			return;
		}
		await addTag(session.api!, repo, String(name), String(message ?? ''), commit).finally(() => {
			session.graph.invalidate(repo);
			return session.tags.changed(repo, false);
		});
	},
	pushTag: (session, repo, { name }) => pushTags(session.api!, repo, name).finally(() => session.tags.changed(repo, true)),
	pushAllTags: (session, repo) => pushTags(session.api!, repo).finally(() => session.tags.changed(repo, true)),
	deleteTag: (session, repo, { name }) => removeTag(session.api!, repo, name).finally(() => {
		session.graph.invalidate(repo);
		return session.tags.changed(repo, false);
	}),
	deleteRemoteTag: (session, repo, { name }) => removeRemoteTag(session.api!, repo, name).finally(() => session.tags.changed(repo, true)),
	proposeTagMessage: (session, repo, { id }) => session.tags.propose(repo, session.graph.known(repo, id)),
	cancelTagMessage: (session, repo) => session.tags.messages.cancel(repo),
};
