import type * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { commitTask } from '../../core/tasks';
import { keepOwnAttribution } from '../../generate/attribution';
import { newCommit, type SplitPlan } from '../../generate/split';
import { requireGitAPI } from '../../git/api';
import { repoName } from '../../git/repositories';
import { confirmSplit } from '../../ui/confirm';
import { commitSplit, describeSplit, proposeSplit } from '../../ui/split';
import { agentPermission } from '../permission';
import type { Params, ProposedCommit, Result } from '../protocol';
import type { Drafts } from './drafts';
import { branchName, exclusive, findRepository, stillWanted } from './support';

export async function split(
	context: vscode.ExtensionContext, drafts: Drafts, params: Params, token: vscode.CancellationToken,
): Promise<Result> {
	const api = await requireGitAPI();
	const repo = await findRepository(api, params.path);
	const cwd = repo.rootUri.fsPath;
	const plan = await exclusive(commitTask(repo.rootUri), token, linked => proposeSplit(context, api, repo, linked, params.hint));
	return {
		draftId: drafts.add({ kind: 'split', root: cwd, plan }),
		repository: repoName(repo),
		branch: await branchName(api, cwd),
		commits: plan.commits.map(({ message, files }) => ({ message, files })),
		...(plan.left.length ? { leftOut: plan.left } : {}),
	};
}

/** Takes the agent's own division, as long as it uses each of the files once. */
function replaced(plan: SplitPlan, commits: ProposedCommit[]): SplitPlan {
	const free = new Set(plan.source.files.map(f => f.path));
	const written = plan.commits.map(c => c.message).join('\n');
	const list = commits.map(({ message, files }) => {
		const text = keepOwnAttribution(message, written).trim();
		if (!text || !files.length) {
			throw new KomitError('Every commit needs a message and at least one file. Nothing was committed.');
		}
		for (const file of files) {
			if (!free.delete(file)) {
				throw new KomitError(`${file} is not one of the changed files, or is in two commits. Nothing was committed.`);
			}
		}
		return newCommit(text, [...files]);
	});
	return { source: plan.source, commits: list, left: [...free] };
}

export async function commitSplitDraft(drafts: Drafts, params: Params, token: vscode.CancellationToken): Promise<Result> {
	const draft = drafts.get(params.draftId, 'split');
	const permission = agentPermission('commit');
	if (permission === 'never') {
		throw new KomitError('Commits by agents are turned off (komit.agent.commit is "never"). Give the messages to the user instead.');
	}
	if (params.message !== undefined) {
		throw new KomitError('This draft has several commits. Pass commits instead of message to change them.');
	}
	const api = await requireGitAPI();
	const repo = await findRepository(api, draft.root);
	const plan = params.commits ? replaced(draft.plan, params.commits) : draft.plan;
	if (!plan.commits.length) {
		throw new KomitError('There is nothing left to commit in this draft.');
	}
	const branch = await branchName(api, draft.root);
	if (permission === 'ask') {
		const agreed = await confirmSplit({ repo: repoName(repo), branch, commits: plan.commits.length, text: describeSplit(plan) });
		stillWanted(token, 'Nothing was committed');
		if (!agreed) {
			throw new KomitError('The user declined the commits. Nothing was committed. Ask what they want changed.');
		}
	}
	draft.plan = plan;
	// Checks before each commit that the changes and the branch are still the same.
	const commits = await commitSplit(api, repo, plan, plan.commits);
	drafts.delete(params.draftId);
	return { repository: repoName(repo), branch, commits, ...(plan.left.length ? { leftOut: plan.left } : {}) };
}
