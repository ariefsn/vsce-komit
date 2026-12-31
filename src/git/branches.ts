import { runGit } from './run';

export interface BasePreselection {
	branch: string;
	/** Where the suggestion came from, shown next to it in the picker. */
	source: string;
}

/**
 * Suggests the branch a PR would target. A wrong base quietly produces a
 * description of somebody else's work, so this only pre-selects and the user
 * confirms. Every candidate is checked against this repository, which is what
 * lets one workspace hold repositories with different bases: a `komit.baseBranch`
 * of `dev` simply does not apply to a repository that has no `dev`.
 */
export async function resolveBaseBranch(
	gitPath: string,
	cwd: string,
	configured: string,
	lastUsed: string | undefined,
	head: string | undefined,
): Promise<BasePreselection | undefined> {
	// The last-used base is remembered per repository, not per branch, so it
	// can be the branch now checked out. A branch is never its own base.
	const own = await ownBranchNames(gitPath, cwd, head);
	const usable = async (ref: string | undefined) =>
		!!ref?.trim() && !own.has(ref.trim()) && await refExists(gitPath, cwd, ref.trim());

	if (await usable(lastUsed)) {
		return { branch: lastUsed!.trim(), source: 'last used' };
	}

	if (await usable(configured)) {
		return { branch: configured.trim(), source: 'from komit.baseBranch' };
	}

	const remoteHead = (await runGit(gitPath, cwd, ['symbolic-ref', 'refs/remotes/origin/HEAD'])
		.catch(() => '')).trim().replace('refs/remotes/', '');
	if (remoteHead && !own.has(remoteHead)) {
		return { branch: remoteHead, source: 'detected' };
	}

	for (const candidate of ['main', 'master', 'develop']) {
		if (await usable(candidate)) {
			return { branch: candidate, source: 'detected' };
		}
	}

	return undefined;
}

/** Whether this is the branch others merge into, so it has no pull request of its own. */
export async function isBaseBranch(gitPath: string, cwd: string, configured: string, remote: string, branch: string): Promise<boolean> {
	if ([branch, `${remote}/${branch}`].includes(configured.trim())) {
		return true;
	}
	const head = (await runGit(gitPath, cwd, ['symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`]).catch(() => '')).trim();
	return head ? head === `refs/remotes/${remote}/${branch}` : ['main', 'master', 'develop'].includes(branch);
}

function refExists(gitPath: string, cwd: string, ref: string): Promise<boolean> {
	return runGit(gitPath, cwd, ['rev-parse', '--verify', '--quiet', ref])
		.then(() => true)
		.catch(() => false);
}

/**
 * Local and remote branches. Remotes have to be in here: the detected base is
 * usually `origin/main`, which `git branch` alone would never list.
 */
export async function listBranches(gitPath: string, cwd: string, head?: string): Promise<string[]> {
	// %(symref) is set for origin/HEAD, which newer Git shortens to plain
	// "origin", so filtering on a "/HEAD" suffix is not enough.
	const out = await runGit(gitPath, cwd, [
		'for-each-ref', '--format=%(refname:short)%09%(symref)', 'refs/heads', 'refs/remotes',
	]).catch(() => '');
	const own = await ownBranchNames(gitPath, cwd, head);

	return out.split('\n')
		.map(l => l.split('\t'))
		.filter(([name, symref]) => name?.trim() && !symref?.trim() && !name.endsWith('/HEAD'))
		.map(([name]) => name.trim())
		.filter(name => !own.has(name));
}

/**
 * The checked-out branch and its remote-tracking copies (origin/<head>, …).
 * None of them can be a PR's base.
 */
export async function ownBranchNames(gitPath: string, cwd: string, head: string | undefined): Promise<Set<string>> {
	if (!head) {
		return new Set();
	}
	const remotes = (await runGit(gitPath, cwd, ['remote']).catch(() => ''))
		.split('\n').map(r => r.trim()).filter(Boolean);
	return new Set([head, ...remotes.map(r => `${r}/${head}`)]);
}
