import * as vscode from 'vscode';
import { KomitError, output, showError } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { HookFailure } from '../git/commit';
import { gitError } from '../git/run';
import { headCommit } from '../git/staging';
import { Diverged, pull, push, type PushTarget, reconcile, upstreamOf } from '../git/sync';
import { exclusively } from './busy';

const commits = (n: number) => `${n} commit${n === 1 ? '' : 's'}`;
const said = (text: string) => { vscode.window.setStatusBarMessage(`Komit: ${text}`, 5000); };

export function pushBranch(api: GitAPI, repo: GitRepository): Promise<void> {
	return exclusively(repo, 'push', () => pushNow(api, repo));
}

/** For a caller that already has the repository to itself. */
export async function pushNow(api: GitAPI, repo: GitRepository): Promise<void> {
	// What is on record here can trail behind a commit made in a terminal.
	await repo.status();
	const upstream = upstreamOf(repo);
	const { ahead, behind } = repo.state.HEAD ?? {};
	if (upstream && upstream.name === repo.state.HEAD?.name) {
		if (behind) {
			throw new KomitError(`${upstream.remote}/${upstream.name} has ${commits(behind)} that you do not have. Pull first, then push again.`);
		}
		if (ahead === 0) {
			said('nothing to push');
			return;
		}
	}
	const target = await chooseTarget(repo);
	if (target) {
		await send(api, repo, target);
	}
}

/** Where the branch goes. Asks when it is new there, or when it would land on a branch with another name. */
async function chooseTarget(repo: GitRepository): Promise<PushTarget | undefined> {
	const branch = repo.state.HEAD?.name;
	if (!branch) {
		throw new KomitError('No branch is checked out, so there is nothing to push.');
	}
	const remotes = (repo.state.remotes ?? []).map(r => r.name);
	if (!remotes.length) {
		throw new KomitError('This repository has no remote to push to. Add one first.');
	}
	const upstream = upstreamOf(repo);
	if (upstream?.name === branch) {
		return { remote: upstream.remote, refspec: branch, setUpstream: false };
	}

	const targets = new Map<string, PushTarget>();
	// Typical for a branch that was started from origin/main: git set it to follow main.
	const ordered = upstream ? [upstream.remote, ...remotes.filter(r => r !== upstream.remote)] : remotes;
	for (const remote of ordered) {
		targets.set(`Push to ${remote}/${branch}`, { remote, refspec: branch, setUpstream: true });
	}
	if (upstream) {
		targets.set(`Push to ${upstream.remote}/${upstream.name}`, {
			remote: upstream.remote, refspec: `${branch}:${upstream.name}`, setUpstream: false,
		});
	}
	const picked = await vscode.window.showWarningMessage(
		upstream ? `${branch} follows ${upstream.remote}/${upstream.name}, which has another name. Where should it go?` : `Publish ${branch}?`,
		{ modal: true, detail: upstream ? undefined : 'This branch is not on a remote yet. Others with access to it will see your commits.' },
		...targets.keys(),
	);
	return picked === undefined ? undefined : targets.get(picked);
}

async function send(api: GitAPI, repo: GitRepository, target: PushTarget, noHooks = false): Promise<void> {
	try {
		await push(api, repo, target, noHooks);
	} catch (error) {
		if (!(error instanceof HookFailure)) {
			throw error;
		}
		offerWithoutHooks(api, repo, target, error).catch(showError);
		return;
	}
	said(`pushed ${target.refspec.split(':')[0]} to ${target.remote}`);
}

async function offerWithoutHooks(api: GitAPI, repo: GitRepository, target: PushTarget, failure: HookFailure): Promise<void> {
	const [skip, details] = ['Push (No Hooks)', 'Show Details'];
	const head = () => headCommit(api.git.path, repo.rootUri.fsPath);
	const before = await head();
	output().error(failure.details ?? failure.message);
	const picked = await vscode.window.showErrorMessage(
		`Komit: the pre-push hook stopped the push. ${failure.message}`, skip, ...(failure.details ? [details] : []));
	if (picked === details) {
		output().show(true);
	} else if (picked === skip) {
		await exclusively(repo, 'push', async () => {
			if (await head() !== before) {
				throw new KomitError('There are new commits since the hook failed. Nothing was pushed; try again.');
			}
			await send(api, repo, target, true);
		});
	}
}

export function pullBranch(api: GitAPI, repo: GitRepository): Promise<void> {
	return exclusively(repo, 'pull', async () => {
		const upstream = upstreamOf(repo);
		if (!upstream) {
			throw new KomitError('This branch does not follow one on a remote, so there is nothing to pull.');
		}
		const head = () => headCommit(api.git.path, repo.rootUri.fsPath).catch(() => '');
		const before = await head();
		try {
			await pull(repo);
		} catch (error) {
			if (!(error instanceof Diverged)) {
				throw error;
			}
			const [merge, rebase] = ['Merge', 'Rebase'];
			const picked = await vscode.window.showWarningMessage(
				`You and ${upstream.remote}/${upstream.name} both have new commits. How should they come together?`,
				{ modal: true, detail: 'Merge keeps your commits and adds one that joins both sides. Rebase puts your commits on top of theirs, as new commits.\n\nTo stop being asked, set pull.rebase in Git.' },
				merge, rebase,
			);
			if (!picked) {
				return;
			}
			await reconcile(api, repo, picked === rebase ? 'rebase' : 'merge');
		}
		said(await head() === before ? 'already up to date' : `pulled from ${upstream.remote}/${upstream.name}`);
	});
}

export function fetchBranches(repo: GitRepository): Promise<void> {
	return exclusively(repo, 'fetch', async () => {
		if (!repo.state.remotes?.length) {
			throw new KomitError('This repository has no remote to fetch from.');
		}
		try {
			await repo.fetch();
		} catch (error) {
			throw gitError('git fetch failed', error);
		}
		await repo.status();
		const { behind } = repo.state.HEAD ?? {};
		said(behind ? `fetched, ${commits(behind)} to pull` : 'fetched, nothing new for this branch');
	});
}
