import { KomitError } from '../core/errors';
import { currentOperation } from './operation';
import { runGit } from './run';

export interface LastCommit {
	sha: string;
	parents: string[];
	message: string;
}

/** Undefined in a repository without commits. */
async function lastCommit(gitPath: string, cwd: string): Promise<LastCommit | undefined> {
	const sha = (await runGit(gitPath, cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim();
	if (!sha) {
		return undefined;
	}
	const out = await runGit(gitPath, cwd, ['log', '-1', '--format=%P%x00%B', sha]);
	const split = out.indexOf('\0');
	return { sha, parents: out.slice(0, split).split(' ').filter(Boolean), message: out.slice(split + 1).trim() };
}

/** The last commit, or an error that says why it has to stay as it is. */
export async function changeableCommit(gitPath: string, cwd: string, action: 'amend' | 'undo'): Promise<LastCommit> {
	const refuse = (why: string) => new KomitError(`Cannot ${action} the last commit: ${why}`);

	const operation = await currentOperation(gitPath, cwd);
	if (operation) {
		throw refuse(`a ${operation} is in progress. Finish or abort it first.`);
	}
	const last = await lastCommit(gitPath, cwd);
	if (!last) {
		throw refuse('this branch has none yet.');
	}
	if (last.parents.length > 1) {
		throw refuse('it is a merge commit.');
	}
	if (action === 'undo' && !last.parents.length) {
		throw refuse('it is the first one, so there is nothing to go back to.');
	}
	const remote = (await runGit(gitPath, cwd, [
		'for-each-ref', '--count=1', '--format=%(refname:short)', `--contains=${last.sha}`, 'refs/remotes',
	])).trim();
	if (remote) {
		throw refuse(`it is already on ${remote}. Changing it would rewrite history that others may have.`);
	}
	return last;
}

/**
 * Moves the branch back one commit. What is staged and the files stay as they
 * are, so the changes of that commit are staged again. Does nothing when another
 * commit was made in the meantime.
 */
export async function undoCommit(gitPath: string, cwd: string, commit: LastCommit): Promise<void> {
	try {
		await runGit(gitPath, cwd, ['update-ref', '-m', 'komit: undo last commit', 'HEAD', commit.parents[0], commit.sha]);
	} catch (error) {
		throw new KomitError('The last commit is another one by now, so nothing was undone. Try again.', [], (error as Error).message);
	}
}
