import * as vscode from 'vscode';
import { stripAttribution } from './attribution';
import { acknowledgeDestination, providerTimeoutMs } from './commit';
import { limits } from './config';
import { KomitError } from './errors';
import { getGitAPI, type GitAPI, type GitRepository } from './git/api';
import {
	collectBranchContext,
	listBranches,
	pickRepository,
	repoLabel,
	resolveBaseBranch,
	type BasePreselection,
} from './git/repository';
import { normalize } from './normalize';
import { resolvePrPrompt } from './prompt/pr';
import { render, type TemplateVars } from './prompt/render';
import { createProvider, getActiveProfile } from './providers/registry';
import type { Provider } from './providers/types';
import { linkTokens, prTask, tasks } from './tasks';
import { runSetup } from './ui/setup';

export async function generatePr(context: vscode.ExtensionContext, rootUri: vscode.Uri | undefined): Promise<void> {
	const api = await getGitAPI();
	if (!api) {
		throw new KomitError('The built-in Git extension is not available.');
	}

	if (api.repositories.length === 0) {
		throw new KomitError('No Git repository is open.');
	}

	// Undefined here means the picker was dismissed, which is not an error.
	const repo = await pickRepository(api, rootUri);
	if (!repo) {
		return;
	}

	const cwd = repo.rootUri.fsPath;
	const name = repoLabel(api, repo);
	const prefix = name ? `[${name}] ` : '';

	const head = repo.state.HEAD?.name;
	const { suggested } = await baseChoices(context, api, repo);

	const base = await askForBase(api.git.path, cwd, suggested, head, [name, head].filter(Boolean).join(' · '));
	if (!base) {
		return;
	}

	const profile = getActiveProfile() ?? await runSetup(context.secrets);
	if (!profile) {
		return;
	}

	const provider = await createProvider(profile, context.secrets, providerTimeoutMs(), repo.rootUri);
	if (!await acknowledgeDestination(context, provider, 'branch diff and commit messages')) {
		return;
	}

	const description = await tasks.run(prTask(repo.rootUri), cancelled => vscode.window.withProgress({
		location: vscode.ProgressLocation.Notification,
		title: `${prefix}Generating PR description against ${base}…`,
		cancellable: true,
	}, async (_progress, token) => {
		const linked = linkTokens(cancelled, token);
		try {
			return await writePrDescription(context, api, repo, base, provider, linked.token);
		} finally {
			linked.dispose();
		}
	}));

	if (!description) {
		return;
	}

	await vscode.env.clipboard.writeText(description);
	const document = await vscode.workspace.openTextDocument({ content: description, language: 'markdown' });
	await vscode.window.showTextDocument(document, { preview: false });
	vscode.window.showInformationMessage(
		name
			? `Komit: PR description for ${name} copied to the clipboard.`
			: 'Komit: PR description copied to the clipboard.',
	);
}

/** Asks the provider for a title and body. Opens no picker, editor or dialog. */
export async function writePrDescription(
	context: vscode.ExtensionContext,
	api: GitAPI,
	repo: GitRepository,
	base: string,
	provider: Provider,
	token: vscode.CancellationToken,
): Promise<string | undefined> {
	const config = vscode.workspace.getConfiguration('komit');
	const branch = await collectBranchContext(api.git.path, repo, base, {
		excludeGlobs: [
			...(config.get<string[]>('excludeGlobs') ?? []),
			...(config.get<string[]>('excludeGlobs.additional') ?? []),
		],
		includeGlobs: config.get<string[]>('includeGlobs') ?? [],
		maxDiffBytes: config.get<number>('maxPrDiffBytes') ?? 120000,
	});

	if (branch.commits.length === 0) {
		const name = repoLabel(api, repo);
		throw new KomitError(`${name ? `[${name}] ` : ''}This branch has no commits that ${base} does not already have.`);
	}

	const vars: TemplateVars = {
		diff: branch.truncated
			? `${branch.diff}\n\n[Diff truncated. Rely on the file list above for overall scope.]`
			: branch.diff,
		stat: branch.stat || '(no file summary available)',
		// Shown as the style to imitate, so old attribution footers have to go
		// before the model reads them as part of the house style.
		commits: branch.commits
			.map(c => stripAttribution(c).trim())
			.filter(Boolean)
			.map(c => `- ${c.replace(/\n+/g, '\n  ')}`)
			.join('\n'),
		recentCommits: '',
		branch: branch.branch || '(unknown)',
		base,
		userHint: '',
		language: config.get<string>('language') ?? 'English',
		styleRules: '',
		ticket: '',
	};

	const instruction = render(await resolvePrPrompt(repo.rootUri, limits(repo.rootUri)), vars);
	if (token.isCancellationRequested) {
		return undefined;
	}
	const description = normalize(await provider.generate(instruction, token));
	if (token.isCancellationRequested) {
		return undefined;
	}
	if (!description) {
		throw new KomitError(`${provider.destination} returned an empty description.`);
	}

	// Only a base that produced a description is remembered, so one wrong pick
	// (which fails with "no commits") does not become the suggestion forever.
	await rememberBase(context, repo.rootUri, base);
	return description;
}

export interface PrText {
	title: string;
	body: string;
}

/** The first line is the title. Models sometimes dress it up as a heading or a label. */
export function splitPr(description: string): PrText {
	const [first = '', ...rest] = description.trim().split('\n');
	return {
		title: first.replace(/^#+\s*/, '').replace(/^(?:pr )?title:\s*/i, '').replace(/^\*\*(.*)\*\*$/, '$1').trim(),
		body: rest.join('\n').trim(),
	};
}

export function joinPr({ title, body }: PrText): string {
	return body ? `${title}\n\n${body}` : title;
}

/** The branches a PR could target, with the best guess. */
export async function baseChoices(
	context: vscode.ExtensionContext,
	api: GitAPI,
	repo: GitRepository,
): Promise<{ suggested: BasePreselection | undefined; branches: string[] }> {
	const cwd = repo.rootUri.fsPath;
	const head = repo.state.HEAD?.name;
	const configured = vscode.workspace.getConfiguration('komit').get<string>('baseBranch') ?? '';
	const [suggested, branches] = await Promise.all([
		resolveBaseBranch(api.git.path, cwd, configured, lastBase(context, repo.rootUri), head),
		listBranches(api.git.path, cwd, head),
	]);
	return { suggested, branches };
}

interface BranchItem extends vscode.QuickPickItem {
	branch: string;
}

/**
 * Confirms the base on every run. A wrong base quietly describes somebody else's
 * work, and the suggestion is only ever a guess, so it goes in front of the user
 * as the first item: Enter accepts it, typing retargets it.
 */
async function askForBase(
	gitPath: string,
	cwd: string,
	suggested: BasePreselection | undefined,
	head: string | undefined,
	from: string,
): Promise<string | undefined> {
	const branches = await listBranches(gitPath, cwd, head);
	if (branches.length === 0) {
		throw new KomitError('Could not work out which branch to compare against. Set komit.baseBranch.');
	}

	const rest: BranchItem[] = branches
		.filter(b => b !== suggested?.branch)
		.map(branch => ({ label: `$(git-branch) ${branch}`, branch }));

	const items: BranchItem[] = suggested
		? [
			{ label: `$(check) ${suggested.branch}`, description: suggested.source, branch: suggested.branch },
			{ label: '', kind: vscode.QuickPickItemKind.Separator, branch: '' },
			...rest,
		]
		: rest;

	const picked = await vscode.window.showQuickPick(items, {
		title: from ? `Base branch for the PR from ${from}` : 'Base branch for the pull request',
		placeHolder: 'Enter accepts the suggestion, or pick another branch',
		matchOnDescription: true,
	});

	return picked?.branch;
}

const LAST_BASE_KEY = 'komit.lastBaseBranch';

function lastBase(context: vscode.ExtensionContext, rootUri: vscode.Uri): string | undefined {
	return context.workspaceState.get<Record<string, string>>(LAST_BASE_KEY)?.[rootUri.toString()];
}

/** Keyed per repository, so repositories with different bases do not fight. */
function rememberBase(context: vscode.ExtensionContext, rootUri: vscode.Uri, base: string): Thenable<void> {
	const stored = context.workspaceState.get<Record<string, string>>(LAST_BASE_KEY) ?? {};
	return context.workspaceState.update(LAST_BASE_KEY, { ...stored, [rootUri.toString()]: base });
}
