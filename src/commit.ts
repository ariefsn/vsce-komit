import * as vscode from 'vscode';
import { messageChars, privacyNotice, signature, styleOptions, ticketFor } from './config';
import { KomitError, output } from './errors';
import { getGitAPI, type GitAPI, type GitRepository } from './git/api';
import {
	collectContext,
	hasStagedChanges,
	repoLabel,
	resolveRepository,
	stagedPaths,
	unstagedChanges,
} from './git/repository';
import { fitMessage, normalize } from './normalize';
import { buildStyleRules } from './prompt/default';
import { render, type TemplateVars } from './prompt/render';
import { resolvePrompt } from './prompt/resolve';
import { createProvider, getActiveProfile } from './providers/registry';
import type { Provider } from './providers/types';
import { appendSignature } from './signature';
import { commitTask, linkTokens, tasks } from './tasks';
import { runSetup } from './ui/setup';

const ACKNOWLEDGED_KEY = 'komit.acknowledgedDestinations';

export async function requireGitAPI(): Promise<GitAPI> {
	const api = await getGitAPI();
	if (!api) {
		throw new KomitError('The built-in Git extension is not available.');
	}
	return api;
}

export function providerTimeoutMs(): number {
	return (vscode.workspace.getConfiguration('komit').get<number>('timeoutSeconds') ?? 90) * 1000;
}

/** Generates a message for the staged changes and puts it in the commit box. */
export async function generate(
	context: vscode.ExtensionContext,
	rootUri: vscode.Uri | undefined,
	regenerate = false,
): Promise<void> {
	const api = await requireGitAPI();
	const repo = resolveRepository(api, rootUri);
	if (!repo) {
		throw new KomitError('No Git repository is open.');
	}

	const key = commitTask(repo.rootUri);
	if (tasks.has(key)) {
		return;
	}

	if (!hasStagedChanges(repo) && !await offerToStageAll(repo)) {
		return;
	}

	const profile = getActiveProfile() ?? await runSetup(context.secrets);
	if (!profile) {
		return;
	}

	const provider = await createProvider(profile, context.secrets, providerTimeoutMs(), repo.rootUri);
	if (!await acknowledgeDestination(context, provider, 'staged diff')) {
		return;
	}

	const label = repoLabel(api, repo);

	const message = await tasks.run(key, cancelled => vscode.window.withProgress({
		location: vscode.ProgressLocation.SourceControl,
		// SourceControl progress is not scoped to one provider, so with several
		// repositories in the view the spinner has to say which one is running.
		title: `${label ? `[${label}] ` : ''}Generating commit message…`,
		cancellable: true,
	}, async (_progress, token) => {
		const existing = repo.inputBox.value.trim();
		// Regenerating always replaces, and treats what is there as the rejected
		// attempt rather than as intent to refine.
		const overwrite = regenerate
			|| (vscode.workspace.getConfiguration('komit').get<boolean>('overwriteExistingMessage') ?? false);

		const linked = linkTokens(cancelled, token);
		try {
			return await writeMessage(api, repo, provider, linked.token, {
				hint: overwrite ? '' : existing,
				rejected: regenerate ? existing : '',
			});
		} finally {
			linked.dispose();
		}
	}));

	if (message) {
		repo.inputBox.value = message;
	}
}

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

/**
 * Commits what is staged through the built-in Git extension, so hooks, signing
 * and credentials behave exactly as they do from the Source Control view.
 */
export async function commitStaged(api: GitAPI, repo: GitRepository, message: string): Promise<void> {
	if (!message.trim()) {
		throw new KomitError('The commit message is empty.');
	}
	if ((await stagedPaths(api.git.path, repo.rootUri.fsPath)).length === 0) {
		throw new KomitError('Nothing is staged, so there is nothing to commit.');
	}

	try {
		await repo.commit(message);
	} catch (error) {
		throw gitError('git commit failed', error);
	}
	// Only a box still holding this message is done with. Text the user typed
	// while an agent was committing something else stays.
	if (repo.inputBox.value.trim() === message.trim()) {
		repo.inputBox.value = '';
	}
}

/** The Git extension reports "Failed to execute git" and keeps the reason in stderr. */
export function gitError(prefix: string, error: unknown): KomitError {
	const { stderr, stdout, message } = (error ?? {}) as { stderr?: string; stdout?: string; message?: string };
	const text = stderr?.trim() || stdout?.trim() || message?.trim() || String(error);
	const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
	return new KomitError(`${prefix}: ${lines[0] ?? 'unknown error'}`, [], lines.length > 1 ? text : undefined);
}

/** FR-2: never fall back to the working tree silently. */
export async function offerToStageAll(repo: GitRepository): Promise<boolean> {
	const changes = unstagedChanges(repo);
	if (changes.length === 0) {
		throw new KomitError('Nothing is staged, and there are no changes to stage.');
	}

	const choice = await vscode.window.showWarningMessage(
		`Nothing is staged. Stage all ${changes.length} changed file${changes.length === 1 ? '' : 's'} and continue?`,
		{ modal: true },
		'Stage All and Continue',
	);

	if (choice !== 'Stage All and Continue') {
		return false;
	}

	await repo.add(changes.map(c => c.uri.fsPath));
	return true;
}

/** FR-18: name the destination once, before the first request reaches it. */
export async function acknowledgeDestination(
	context: vscode.ExtensionContext,
	provider: Provider,
	what: 'staged diff' | 'branch diff and commit messages',
): Promise<boolean> {
	const mode = privacyNotice();
	if (mode === 'never') {
		return true;
	}

	const acknowledged = context.globalState.get<string[]>(ACKNOWLEDGED_KEY) ?? [];
	if (mode === 'once' && acknowledged.includes(provider.destination)) {
		return true;
	}

	const choice = await vscode.window.showWarningMessage(
		`Komit will send your ${what} to ${provider.destination}.`,
		{
			modal: true,
			detail: 'This happens every time you generate a message. Common secret files (.env, private keys) are excluded by default, but exclusions only go so far. A secret committed inside an ordinary source file would still be sent.',
		},
		'Continue',
	);

	if (choice !== 'Continue') {
		return false;
	}

	if (!acknowledged.includes(provider.destination)) {
		await context.globalState.update(ACKNOWLEDGED_KEY, [...acknowledged, provider.destination]);
	}
	return true;
}
