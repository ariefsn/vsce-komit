import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from './api';
import { gitError, HookFailure } from './commit';
import { stoppedByPushHook, usesLfs, withoutHooks } from './hooks';
import { changeWithGit, gitOutput } from './run';

export interface PushTarget {
	remote: string;
	/** The local branch, or local:remote when the names differ. */
	refspec: string;
	setUpstream: boolean;
}

/** The branch on a remote that this one follows. One that follows a local branch has none. */
export function upstreamOf(repo: GitRepository): { remote: string; name: string } | undefined {
	const upstream = repo.state.HEAD?.upstream;
	return upstream && upstream.remote !== '.' ? upstream : undefined;
}

/** Sends the branch. Never forces: when the remote is ahead it stops and says so. */
export async function push(api: GitAPI, repo: GitRepository, target: PushTarget, noHooks = false): Promise<void> {
	const gitPath = api.git.path;
	const cwd = repo.rootUri.fsPath;
	const { remote, refspec, setUpstream } = target;
	try {
		if (noHooks) {
			await withoutHooks(options => changeWithGit(gitPath, cwd,
				[...options, 'push', ...(setUpstream ? ['--set-upstream'] : []), remote, refspec]));
		} else {
			await repo.push(remote, refspec, setUpstream);
		}
	} catch (error) {
		const said = gitOutput(error);
		if (/! \[rejected\]/.test(said)) {
			throw new KomitError(`${remote} has commits that you do not have. Pull first, then push again.`, [], said.trim());
		}
		const failure = pushError(error);
		if (!noHooks && await stoppedByPushHook(gitPath, cwd, said)) {
			// The pre-push hook is what uploads LFS files. Skipping it would push commits that point at nothing.
			throw await usesLfs(gitPath, cwd)
				? new KomitError(`${failure.message} It cannot be skipped, because this repository uses Git LFS and the hook uploads its files.`, [], failure.details)
				: new HookFailure(failure.message, [], failure.details);
		}
		throw failure;
	} finally {
		await repo.status();
	}
}

/** Git starts with the address it pushes to and only then says what is wrong. */
function pushError(error: unknown): KomitError {
	const said = gitOutput(error).trim();
	const lines = said.split('\n').map(l => l.trim()).filter(Boolean);
	const reason = lines.find(l => /^(fatal:|! \[|remote: (error|fatal):)/.test(l))
		?? lines.find(l => !/^(To |error: failed to push|Everything up)/.test(l));
	return reason ? new KomitError(`git push failed: ${reason}`, [], said) : gitError('git push failed', error);
}

/** Both sides have commits, and the user has never told git what to do then. */
export class Diverged extends Error { }

export async function pull(repo: GitRepository): Promise<void> {
	try {
		await repo.pull();
	} catch (error) {
		const said = gitOutput(error);
		if (/Need to specify how to reconcile|divergent branches/.test(said)) {
			throw new Diverged();
		}
		throw pullError(error);
	} finally {
		await repo.status();
	}
}

/** Brings both sides together after a pull has already fetched. */
export async function reconcile(api: GitAPI, repo: GitRepository, how: 'merge' | 'rebase'): Promise<void> {
	try {
		await changeWithGit(api.git.path, repo.rootUri.fsPath,
			how === 'merge' ? ['merge', '--no-edit', '@{upstream}'] : ['rebase', '@{upstream}']);
	} catch (error) {
		throw pullError(error);
	} finally {
		await repo.status();
	}
}

function pullError(error: unknown): KomitError {
	const said = gitOutput(error);
	const code = (error as { gitErrorCode?: string }).gitErrorCode;
	if (code === 'Conflict' || /^CONFLICT |could not apply|Automatic merge failed/m.test(said)) {
		return new KomitError('The pull stopped on conflicts. Resolve them in Source Control, then finish or abort there.', [], said.trim());
	}
	if (/Not possible to fast-forward/.test(said)) {
		return new KomitError('Both sides have new commits, and your pull.ff setting allows fast-forward only. Nothing was changed.', [], said.trim());
	}
	if (/would be overwritten by (merge|checkout)|cannot (pull with )?rebase: You have unstaged|commit your changes or stash them/.test(said)) {
		return new KomitError('The pull would overwrite changes you have not committed. Commit or stash them first.', [], said.trim());
	}
	return gitError('git pull failed', error);
}
