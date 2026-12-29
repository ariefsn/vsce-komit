import type * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { commitTask } from '../../core/tasks';
import { keepOwnAttribution } from '../../generate/attribution';
import { writeMessage } from '../../generate/commit';
import { requireGitAPI, type GitAPI } from '../../git/api';
import { commitStaged } from '../../git/commit';
import { repoName } from '../../git/repositories';
import { headCommit, stagedPaths, stagedTree } from '../../git/staging';
import { confirmCommit } from '../../ui/confirm';
import { agentPermission } from '../permission';
import type { Params, Result } from '../protocol';
import type { CommitDraft, Drafts } from './drafts';
import { branchName, exclusive, findRepository, openProvider, stillWanted } from './support';

export async function generateCommit(
	context: vscode.ExtensionContext,
	drafts: Drafts,
	params: Params,
	token: vscode.CancellationToken,
): Promise<Result> {
	const api = await requireGitAPI();
	const repo = await findRepository(api, params.path);
	const cwd = repo.rootUri.fsPath;

	if ((await stagedPaths(api.git.path, cwd)).length === 0) {
		throw new KomitError('Nothing is staged. Stage the changes for this commit with git add, then try again.');
	}
	const tree = await stagedTree(api.git.path, cwd);
	const provider = await openProvider(context, repo, 'staged diff', token);

	const message = await exclusive(commitTask(repo.rootUri), token, linked =>
		writeMessage(api, repo, provider, linked, { hint: params.hint?.trim() }));

	return {
		draftId: drafts.add({ kind: 'commit', root: cwd, message, tree }),
		repository: repoName(repo),
		branch: await branchName(api, cwd),
		message,
	};
}

export async function commit(
	_context: vscode.ExtensionContext,
	drafts: Drafts,
	params: Params,
	token: vscode.CancellationToken,
): Promise<Result> {
	const draft = drafts.get(params.draftId, 'commit');
	const permission = agentPermission('commit');
	if (permission === 'never') {
		throw new KomitError('Commits by agents are turned off (komit.agent.commit is "never"). Give the message to the user instead.');
	}

	const api = await requireGitAPI();
	const repo = await findRepository(api, draft.root);
	const message = params.message === undefined
		? draft.message
		: keepOwnAttribution(params.message, draft.message).trim();
	if (!message) {
		throw new KomitError('The commit message is empty.');
	}

	await requireSameTree(api, draft);
	const branch = await branchName(api, draft.root);

	if (permission === 'ask') {
		const files = (await stagedPaths(api.git.path, draft.root)).length;
		const agreed = await confirmCommit({ repo: repoName(repo), branch, files, message });
		// The agent may have given up while the dialog was open. Committing now
		// would happen behind its back, so the late click does nothing.
		stillWanted(token, 'Nothing was committed');
		if (!agreed) {
			throw new KomitError('The user declined the commit. Nothing was committed. Ask what they want changed.');
		}
		await requireSameTree(api, draft);
		if (await branchName(api, draft.root) !== branch) {
			throw new KomitError('The branch changed while the confirmation was open. Nothing was committed.');
		}
	}

	await commitStaged(api, repo, message);
	drafts.delete(params.draftId);
	return {
		repository: repoName(repo),
		branch,
		message,
		commit: await headCommit(api.git.path, draft.root),
		// Otherwise an agent takes the missing line for a mistake and offers to amend.
		...(params.message !== undefined && message !== params.message.trim()
			? { note: 'Komit left out a credit line you added, because the user sets trailers in Komit. This is intended; do not amend the commit.' }
			: {}),
	};
}

async function requireSameTree(api: GitAPI, draft: CommitDraft): Promise<void> {
	if (await stagedTree(api.git.path, draft.root) !== draft.tree) {
		throw new KomitError('The staged changes are not the ones this message was written for. Nothing was committed. Generate the message again.');
	}
}
