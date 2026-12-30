import { KomitError } from '../core/errors';
import { changeWithGit, gitError, runGit } from './run';

/** Paths are relative to the repository, with forward slashes. They go in over stdin and are taken as they are, so many files or a name with * in it cause no trouble. */
const FROM_STDIN = ['--pathspec-from-file=-', '--pathspec-file-nul'];
const list = (paths: string[]) => paths.join('\0');

/**
 * Keeps the current content of every tracked file, without touching anything.
 * Undefined when git cannot, for example before the first commit or during a merge.
 */
export async function backUpFiles(gitPath: string, cwd: string): Promise<string | undefined> {
	const id = await runGit(gitPath, cwd, ['stash', 'create', 'komit: before discarding']).catch(() => '');
	return id.trim() || undefined;
}

/** Puts files back to what is staged, or to the last commit when nothing is. */
export async function discardFiles(gitPath: string, cwd: string, paths: string[]): Promise<void> {
	try {
		await changeWithGit(gitPath, cwd, ['--literal-pathspecs', 'checkout', '--quiet', ...FROM_STDIN], list(paths));
	} catch (error) {
		throw gitError('Could not discard the changes', error);
	}
}

/** Undoes `discardFiles`. Refuses when the files were changed since, which this would overwrite. */
export async function restoreFiles(gitPath: string, cwd: string, backup: string, paths: string[]): Promise<void> {
	const changed = new Set((await runGit(gitPath, cwd, ['diff', '--name-only', '-z'])).split('\0').filter(Boolean));
	if (paths.some(path => changed.has(path))) {
		throw new KomitError('Some of these files were changed again, so nothing was brought back.', [],
			`The discarded content is still in commit ${backup}. To see it, run: git show ${backup}`);
	}
	try {
		await changeWithGit(gitPath, cwd,
			['--literal-pathspecs', 'restore', '--quiet', `--source=${backup}`, '--worktree', ...FROM_STDIN], list(paths));
	} catch (error) {
		throw gitError('Could not bring the changes back', error);
	}
}

/** For files that were only announced with `git add -N`: there is no earlier content to go back to. */
export async function forgetFiles(gitPath: string, cwd: string, paths: string[]): Promise<void> {
	await changeWithGit(gitPath, cwd, ['--literal-pathspecs', 'rm', '--quiet', '--cached', '--force', ...FROM_STDIN], list(paths));
}
