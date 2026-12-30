import type { GitChange, GitRepository } from './api';
import { runGit } from './run';

export function hasStagedChanges(repo: GitRepository): boolean {
	return repo.state.indexChanges.length > 0;
}

/** Everything not staged, untracked files included. Conflicts are left out: they need resolving first. */
export function unstagedChanges(repo: GitRepository): GitChange[] {
	return [...repo.state.workingTreeChanges, ...(repo.state.untrackedChanges ?? [])];
}

/**
 * Asks git itself what is staged. repo.state trails behind when something outside
 * the editor, such as an agent's `git add`, has just changed the index.
 */
export async function stagedPaths(gitPath: string, cwd: string): Promise<string[]> {
	const out = await runGit(gitPath, cwd, ['diff', '--cached', '--name-only', '-z']);
	return out.split('\0').filter(Boolean);
}

/** Id of the tree the index would commit, so a later change to what is staged can be detected. */
export async function stagedTree(gitPath: string, cwd: string): Promise<string> {
	return (await runGit(gitPath, cwd, ['write-tree'])).trim();
}

export async function headCommit(gitPath: string, cwd: string): Promise<string> {
	return (await runGit(gitPath, cwd, ['rev-parse', '--verify', 'HEAD'])).trim();
}
