import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runGit } from './run';

/** The hooks that can stop a commit. */
const COMMIT_HOOKS = ['pre-commit', 'prepare-commit-msg', 'commit-msg'];

async function hasHook(gitPath: string, cwd: string, names: string[]): Promise<boolean> {
	const files = await readdir(await hookFolder(gitPath, cwd)).catch((): string[] => []);
	return names.some(hook => files.includes(hook));
}

async function hookFolder(gitPath: string, cwd: string): Promise<string> {
	return resolve(cwd, (await runGit(gitPath, cwd, ['rev-parse', '--git-path', 'hooks'])).trim());
}

/** Git's own trouble, except for a hook that cannot even start. */
const gitGaveUp = (stderr: string) => /^fatal: /m.test(stderr) && !/cannot (exec|run|spawn) /.test(stderr);

/**
 * Whether a hook is what stopped the commit. When a hook says no, git exits with
 * 1 and adds nothing of its own. For its own problems it says "fatal", and that
 * includes a hook that cannot even start.
 */
export async function stoppedByHook(gitPath: string, cwd: string, stderr: string): Promise<boolean> {
	return !gitGaveUp(stderr) && await hasHook(gitPath, cwd, COMMIT_HOOKS);
}

/** The same for a push. A line with "! [" means the hook let it through and the server refused. */
export async function stoppedByPushHook(gitPath: string, cwd: string, stderr: string): Promise<boolean> {
	return !gitGaveUp(stderr) && !/^ ! \[/m.test(stderr) && await hasHook(gitPath, cwd, ['pre-push']);
}

/** Whether files here are kept in Git LFS, which uploads them from the pre-push hook. */
export async function usesLfs(gitPath: string, cwd: string): Promise<boolean> {
	const hook = await readFile(join(await hookFolder(gitPath, cwd), 'pre-push'), 'utf8').catch(() => '');
	return /git[ -]lfs/.test(hook)
		|| await runGit(gitPath, cwd, ['grep', '-q', 'filter=lfs', '--', ':(glob)**/.gitattributes']).then(() => true, () => false);
}

/** Runs `work` with git options that make it find no hooks at all, whatever tool installed them. */
export async function withoutHooks<T>(work: (options: string[]) => Promise<T>): Promise<T> {
	const empty = await mkdtemp(join(tmpdir(), 'komit-no-hooks-'));
	try {
		return await work(['-c', `core.hooksPath=${empty}`]);
	} finally {
		await rm(empty, { recursive: true, force: true });
	}
}
