import type * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { prTask } from '../../core/tasks';
import { createPr as createOnForge } from '../../forge/create';
import { planPr } from '../../forge/plan';
import { keepOwnAttribution } from '../../generate/attribution';
import { baseChoices } from '../../generate/base-branch';
import { splitPr, writePrDescription } from '../../generate/pr';
import { requireGitAPI, type GitAPI, type GitRepository } from '../../git/api';
import { repoName } from '../../git/repositories';
import { headCommit } from '../../git/staging';
import { confirmPr } from '../../ui/confirm';
import { agentPermission } from '../permission';
import type { Params, Result } from '../protocol';
import type { Drafts } from './drafts';
import { branchName, exclusive, findRepository, openProvider, stillWanted } from './support';

export async function generatePr(
	context: vscode.ExtensionContext,
	drafts: Drafts,
	params: Params,
	token: vscode.CancellationToken,
): Promise<Result> {
	const api = await requireGitAPI();
	const repo = await findRepository(api, params.path);
	const cwd = repo.rootUri.fsPath;
	const base = await chooseBase(context, api, repo, params.base);
	const head = await headCommit(api.git.path, cwd);
	const provider = await openProvider(context, repo, 'branch diff and commit messages', token);

	const text = await exclusive(prTask(repo.rootUri), token, linked =>
		writePrDescription(context, api, repo, base, provider, linked));

	return {
		draftId: drafts.add({ kind: 'pr', root: cwd, text, base, head }),
		repository: repoName(repo),
		branch: await branchName(api, cwd),
		base,
		...splitPr(text),
	};
}

export async function createPr(
	_context: vscode.ExtensionContext,
	drafts: Drafts,
	params: Params,
	token: vscode.CancellationToken,
): Promise<Result> {
	const draft = drafts.get(params.draftId, 'pr');
	const permission = agentPermission('createPr');
	if (permission === 'never') {
		throw new KomitError('Pull requests by agents are turned off (komit.agent.createPr is "never"). Give the title and description to the user instead.');
	}

	const api = await requireGitAPI();
	const repo = await findRepository(api, draft.root);
	if (await headCommit(api.git.path, draft.root) !== draft.head) {
		throw new KomitError('The branch has new commits since this description was written. Generate it again.');
	}

	const written = splitPr(draft.text);
	const plan = await planPr(api, repo, {
		title: params.title ?? written.title,
		body: params.body === undefined ? written.body : keepOwnAttribution(params.body, draft.text),
		base: draft.base,
		draft: params.draft === true,
	});
	const { noun } = plan.forge;
	if (plan.existing) {
		return { url: plan.existing, note: `This branch already has an open ${noun}, so no new one was created.` };
	}

	if (permission === 'ask') {
		const agreed = await confirmPr(plan, true);
		stillWanted(token, 'Nothing was pushed or created');
		if (!agreed) {
			throw new KomitError(`The user declined the ${noun}. Nothing was pushed or created. Ask what they want changed.`);
		}
	}

	const url = await createOnForge(api, repo, plan);
	drafts.delete(params.draftId);
	return { url, title: plan.title, base: plan.base, branch: plan.head };
}

async function chooseBase(context: vscode.ExtensionContext, api: GitAPI, repo: GitRepository, wanted: string | undefined): Promise<string> {
	const { suggested, branches } = await baseChoices(context, api, repo);
	if (!wanted?.trim()) {
		if (!suggested) {
			throw new KomitError('Could not work out which branch to compare against. Pass base.');
		}
		return suggested.branch;
	}
	// Only a branch git listed is accepted, so the value can never act as an option.
	const name = wanted.trim();
	const match = branches.find(b => b === name) ?? branches.find(b => b === `origin/${name}`);
	if (!match) {
		throw new KomitError(`There is no branch called "${name}" to compare against.`);
	}
	return match;
}
