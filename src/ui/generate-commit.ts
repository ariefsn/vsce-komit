import * as vscode from 'vscode';
import { providerTimeoutMs } from '../core/config';
import { KomitError } from '../core/errors';
import { keys } from '../core/keys';
import { commitTask, linkTokens, tasks } from '../core/tasks';
import { writeMessage } from '../generate/commit';
import { type GitAPI, type GitRepository, requireGitAPI } from '../git/api';
import { repoLabel, resolveRepository } from '../git/repositories';
import { hasStagedChanges, unstagedChanges } from '../git/staging';
import { createProvider } from '../providers/create';
import { profileFor } from '../providers/profiles';
import { naming } from './announce';
import { acknowledgeDestination } from './privacy';
import { runSetup } from './setup';

/** The last message written for each repository, to tell it from what the user typed. */
const WRITTEN = 'komit.writtenMessages';
const written = (context: vscode.ExtensionContext) => context.workspaceState.get<Record<string, string>>(WRITTEN) ?? {};

/** Text of the user's own says what the change is for. Only a message Komit wrote can be turned down. */
export function generateAgain(context: vscode.ExtensionContext, repo: GitRepository): Promise<void> {
	return generate(context, repo.rootUri, repo.inputBox.value.trim() === written(context)[repo.rootUri.toString()]);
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
	await naming(api, repo, () => generateFor(context, api, repo, regenerate));
}

async function generateFor(context: vscode.ExtensionContext, api: GitAPI, repo: GitRepository, regenerate: boolean): Promise<void> {
	const key = commitTask(repo.rootUri);
	if (tasks.has(key)) {
		return;
	}

	if (!hasStagedChanges(repo) && !await offerToStageAll(repo)) {
		return;
	}

	const profile = profileFor('commit') ?? await runSetup(keys());
	if (!profile) {
		return;
	}

	const provider = await createProvider(profile, keys(), providerTimeoutMs(), repo.rootUri);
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
		await context.workspaceState.update(WRITTEN, { ...written(context), [repo.rootUri.toString()]: message.trim() });
	}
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
