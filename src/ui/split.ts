import * as vscode from 'vscode';
import { maxOutputTokens, providerTimeoutMs } from '../core/config';
import { KomitError, output } from '../core/errors';
import { keys } from '../core/keys';
import { type SplitCommit, type SplitPlan, writeSplit } from '../generate/split';
import type { GitAPI, GitRepository } from '../git/api';
import { HookFailure } from '../git/commit';
import { commitFiles, readSplitSource } from '../git/split';
import { createProvider } from '../providers/create';
import { profileFor } from '../providers/profiles';
import type { Provider, ProviderProfile } from '../providers/types';
import { about, announce, showErrorOf } from './announce';
import { exclusively } from './busy';
import { acknowledgeDestination } from './privacy';
import { pushBranch } from './sync';

/** Longer titles would push the rest of a notification out of sight. */
const MAX_SUBJECT = 60;

/** Several messages in one answer do not fit in what is enough for a single one. */
const MIN_TOKENS = 4096;

export async function splitProvider(profile: ProviderProfile, repo: GitRepository): Promise<Provider> {
	const maxTokens = Math.max(MIN_TOKENS, maxOutputTokens(profile, repo.rootUri));
	return createProvider({ ...profile, maxTokens }, keys(), providerTimeoutMs(), repo.rootUri);
}

/** Asks the provider to divide the changes. Undefined when it was cancelled or not agreed to. */
export async function proposeSplit(
	context: vscode.ExtensionContext, api: GitAPI, repo: GitRepository, token: vscode.CancellationToken, hint = '',
): Promise<SplitPlan | undefined> {
	const profile = profileFor('commit');
	if (!profile) {
		throw new KomitError('Komit has no AI provider yet. Add one in the Komit panel, under Providers, or with "komit provider add" in a terminal.');
	}
	const source = await readSplitSource(api.git.path, repo.rootUri.fsPath);
	const provider = await splitProvider(profile, repo);
	return await acknowledgeDestination(context, provider, source.all ? 'uncommitted changes' : 'staged diff')
		? writeSplit(api, repo, source, provider, token, hint)
		: undefined;
}

export interface MadeCommit {
	commit: string;
	message: string;
}

/** Says how far it got, as the commits before the one that failed are there to stay. */
export class SplitStopped extends KomitError {
	constructor(readonly made: MadeCommit[], total: number, readonly failed: SplitCommit, readonly reason: Error) {
		super(`${made.length ? `Made ${made.length} of ${total} commits. ` : ''}"${failed.message.split('\n')[0]}" was not committed. ${reason.message}`,
			[], (reason as KomitError).details);
	}
}

/** Commits these in turn, and takes each off the plan as soon as it is made. */
export async function commitSplit(
	api: GitAPI, repo: GitRepository, plan: SplitPlan, commits: SplitCommit[],
	{ noHooks = false, onProgress = () => { } }: { noHooks?: boolean; onProgress?: (commit: SplitCommit) => void } = {},
): Promise<MadeCommit[]> {
	const empty = commits.find(c => !c.message.trim());
	if (empty) {
		throw new KomitError('Every commit needs a message.');
	}
	const total = commits.length;
	const made: MadeCommit[] = [];
	try {
		for (const commit of [...commits]) {
			onProgress(commit);
			const head = plan.source.head;
			try {
				const id = await commitFiles(api.git.path, repo.rootUri.fsPath, plan.source, commit.files, commit.message, noHooks);
				if (id) {
					made.push({ commit: id, message: commit.message });
				}
				plan.commits = plan.commits.filter(c => c !== commit);
			} catch (error) {
				if (plan.source.head !== head) {
					// The commit is there; what went wrong came after it.
					made.push({ commit: plan.source.head, message: commit.message });
					plan.commits = plan.commits.filter(c => c !== commit);
				}
				throw new SplitStopped(made, total, commit, error as Error);
			}
		}
	} finally {
		await repo.status();
	}
	return made;
}

/** For the panel: reports in notifications, and offers to go on without a hook that says no. */
export async function commitFromPlan(
	api: GitAPI, repo: GitRepository, plan: SplitPlan, only: number | undefined, onProgress: (commit?: SplitCommit) => void, noHooks = false,
): Promise<void> {
	let made: MadeCommit[] = [];
	await exclusively(repo, 'commit', async () => {
		const commits = only === undefined ? plan.commits : plan.commits.filter(c => c.id === only);
		if (!commits.length) {
			throw new KomitError('There is no commit left to make.');
		}
		try {
			made = await commitSplit(api, repo, plan, commits, { noHooks, onProgress });
		} catch (error) {
			if (!(error instanceof SplitStopped && error.reason instanceof HookFailure)) {
				throw error;
			}
			// Not awaited: it stays up until the user reacts, and the panel must not wait for that.
			offerWithoutHooks(api, repo, error, () => commitFromPlan(api, repo, plan, only, onProgress, true), only === undefined && plan.commits.length > 1).catch(showErrorOf(api, repo));
		} finally {
			onProgress();
		}
	});
	// Only now, as its button cannot do anything while the repository is still busy.
	if (made.length) {
		announceMade(api, repo, made, !plan.commits.length);
	}
}

/** Names the commit when there is one. Offers to push once the last commit of the plan is there. */
function announceMade(api: GitAPI, repo: GitRepository, made: MadeCommit[], done: boolean): void {
	const branch = repo.state.HEAD?.name;
	const subject = made[0]?.message.split('\n')[0] ?? '';
	const what = made.length === 1 ? `committed "${subject.length > MAX_SUBJECT ? `${subject.slice(0, MAX_SUBJECT).trimEnd()}…` : subject}"` : `made ${made.length} commits`;
	const text = `${what}${branch ? made.length === 1 ? ` to ${branch}` : ` on ${branch}` : ''}`;
	if (!done || !branch || !repo.state.remotes?.length) {
		announce(api, repo, text);
		return;
	}
	vscode.window.showInformationMessage(about(api, repo, text), 'Push').then(async picked => {
		if (picked) {
			await pushBranch(api, repo);
		}
	}).then(undefined, showErrorOf(api, repo));
}

async function offerWithoutHooks(
	api: GitAPI, repo: GitRepository, failure: SplitStopped, again: () => Promise<void>, several: boolean,
): Promise<void> {
	const [skip, details] = [several ? 'Commit All (No Hooks)' : 'Commit (No Hooks)', 'Show Details'];
	output().error(failure.details ?? failure.message);
	const picked = await vscode.window.showErrorMessage(about(api, repo, `a hook stopped the commit. ${failure.message}`), skip, ...(failure.details ? [details] : []));
	if (picked === details) {
		output().show(true);
	} else if (picked === skip) {
		await again();
	}
}

/** All of it as text, for a dialog or a terminal. */
export function describeSplit({ commits, left }: Pick<SplitPlan, 'commits' | 'left'>): string {
	return [
		...commits.map((c, i) => `${i + 1}. ${c.message}\n\n${c.files.map(f => `   ${f}`).join('\n')}`),
		...(left.length ? [`Not in any commit:\n${left.map(f => `   ${f}`).join('\n')}`] : []),
	].join('\n\n');
}
