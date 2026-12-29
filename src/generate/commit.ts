import * as vscode from 'vscode';
import { messageChars, signature, styleOptions, ticketFor } from '../core/config';
import { KomitError, output } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { collectContext } from '../git/context';
import type { Provider } from '../providers/types';
import { fitMessage } from './fit';
import { normalize } from './normalize';
import { buildStyleRules } from './prompt/default';
import { render, type TemplateVars } from './prompt/render';
import { resolvePrompt } from './prompt/resolve';
import { appendSignature } from './signature';

export interface MessageOptions {
	/** What the user already typed, treated as intent to refine. */
	hint?: string;
	/** An earlier suggestion that was turned down. */
	rejected?: string;
}

/** Asks the provider for a message. Touches neither the commit box nor any dialog. */
export async function writeMessage(
	api: GitAPI,
	repo: GitRepository,
	provider: Provider,
	token: vscode.CancellationToken,
	options: MessageOptions = {},
): Promise<string | undefined> {
	const config = vscode.workspace.getConfiguration('komit');

	const excludeGlobs = [
		...(config.get<string[]>('excludeGlobs') ?? []),
		...(config.get<string[]>('excludeGlobs.additional') ?? []),
	];

	const staged = await collectContext(api.git.path, repo, {
		excludeGlobs,
		includeGlobs: config.get<string[]>('includeGlobs') ?? [],
		maxDiffBytes: config.get<number>('maxDiffBytes') ?? 60000,
		recentCommitCount: config.get<number>('recentCommitCount') ?? 10,
	});

	if (!staged.diff && !staged.stat) {
		throw new KomitError('Every staged file is excluded by komit.excludeGlobs, so there is nothing to describe.');
	}

	const vars: TemplateVars = {
		diff: staged.truncated
			? `${staged.diff}\n\n[Diff truncated. Rely on the file list above for overall scope.]`
			: staged.diff,
		stat: staged.stat || '(no file summary available)',
		recentCommits: staged.recentCommits.map(s => `- ${s}`).join('\n') || '(no previous commits)',
		branch: staged.branch || '(unknown)',
		userHint: options.hint || '(nothing typed yet)',
		language: config.get<string>('language') ?? 'English',
		styleRules: '',
		ticket: ticketFor(staged.branch) ?? '',
	};

	// The limit covers the message as committed, so the trailers appended
	// afterwards come out of it first. They never use styleRules, so rendering
	// them before it is filled in is safe.
	const limit = messageChars(provider.profile, repo.rootUri);
	const budget = limit > 0 ? limit - appendSignature('', signature(), vars).length : undefined;
	vars.styleRules = buildStyleRules(styleOptions(staged.branch, repo.rootUri, budget));

	let instruction = render(await resolvePrompt(repo.rootUri), vars);
	if (options.rejected) {
		instruction += `\n\nYou previously suggested the message below and it was rejected. Write a genuinely different one, taking a different angle or emphasis.\n\n${options.rejected}\n`;
	}

	if (token.isCancellationRequested) {
		return undefined;
	}

	const message = normalize(await provider.generate(instruction, token));
	if (token.isCancellationRequested) {
		return undefined;
	}
	if (!message) {
		throw new KomitError(`${provider.destination} returned an empty message.`);
	}

	if (budget === undefined) {
		return appendSignature(message, signature(), vars);
	}

	if (budget <= 0) {
		output().warn(`The signature alone is ${limit - budget} characters, over the ${limit}-character message limit. Keeping the subject and every trailer.`);
	}
	const fitted = fitMessage(message, budget);
	if (fitted !== message) {
		output().info(`Trimmed the generated message from ${message.length} to ${fitted.length} characters to fit the ${limit}-character limit.`);
	}
	return appendSignature(fitted, signature(), vars);
}
