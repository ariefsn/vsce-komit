import * as vscode from 'vscode';
import { limits } from '../core/config';
import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { collectBranchContext } from '../git/context';
import { repoLabel } from '../git/repositories';
import type { Provider } from '../providers/types';
import { stripAttribution } from './attribution';
import { rememberBase } from './base-branch';
import { normalize } from './normalize';
import { resolvePrPrompt } from './prompt/pr';
import { render, type TemplateVars } from './prompt/render';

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
