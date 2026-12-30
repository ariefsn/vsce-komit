import { KomitError } from '../core/errors';
import { gitError } from './commit';
import { currentOperation } from './operation';
import { changeWithGit, gitOutput, runGit } from './run';

export interface Branches {
	local: string[];
	/** Remote branches that have no local one yet, such as origin/fix. */
	remote: string[];
}

export async function switchableBranches(gitPath: string, cwd: string): Promise<Branches> {
	// Most recent work first. %(symref) is set for origin/HEAD, which is no branch of its own.
	const out = await runGit(gitPath, cwd, ['for-each-ref', '--sort=-committerdate',
		'--format=%(refname)%09%(symref)%09%(refname:lstrip=3)', 'refs/heads', 'refs/remotes']);
	const refs = out.split('\n').filter(Boolean).map(line => line.split('\t')).filter(([, symref]) => !symref);
	const local = refs.filter(([ref]) => ref.startsWith('refs/heads/')).map(([ref]) => ref.slice('refs/heads/'.length));
	const known = new Set(local);
	const remote = refs
		.filter(([ref, , name]) => ref.startsWith('refs/remotes/') && name && !known.has(name))
		.map(([ref]) => ref.slice('refs/remotes/'.length));
	return { local, remote };
}

/** Uncommitted changes are in the way. Nothing has been touched. */
export class SwitchBlocked extends Error {
	constructor(readonly untracked: boolean) {
		super('Uncommitted changes are in the way.');
	}
}

export async function requireNoOperation(gitPath: string, cwd: string): Promise<void> {
	const operation = await currentOperation(gitPath, cwd);
	if (operation) {
		throw new KomitError(`A ${operation} is in progress. Finish or abort it before changing branches.`);
	}
}

/** Checks out one of the branches from `switchableBranches`. A remote one gets a local branch that follows it. */
export async function switchBranch(gitPath: string, cwd: string, branch: string): Promise<void> {
	const { local, remote } = await switchableBranches(gitPath, cwd);
	if (!local.includes(branch) && !remote.includes(branch)) {
		throw new KomitError(`There is no branch ${branch} any more.`);
	}
	await requireNoOperation(gitPath, cwd);
	try {
		// The dashes keep git from taking the name for a file.
		await changeWithGit(gitPath, cwd, local.includes(branch) ? ['checkout', '-q', branch, '--'] : ['checkout', '-q', '--track', branch]);
	} catch (error) {
		const said = gitOutput(error);
		if (/would be overwritten by checkout/.test(said)) {
			throw new SwitchBlocked(/untracked working tree files/.test(said));
		}
		throw gitError(`Could not switch to ${branch}`, error);
	}
}

/** Starts a branch at the current commit. Changes come along, staged or not. */
export async function createBranch(gitPath: string, cwd: string, name: string): Promise<void> {
	const problem = await branchNameProblem(gitPath, cwd, name);
	if (problem) {
		throw new KomitError(problem);
	}
	await requireNoOperation(gitPath, cwd);
	try {
		await changeWithGit(gitPath, cwd, ['checkout', '-q', '--no-track', '-b', name]);
	} catch (error) {
		throw gitError(`Could not create ${name}`, error);
	}
}

export async function branchNameProblem(gitPath: string, cwd: string, name: string): Promise<string | undefined> {
	if (!name) {
		return 'Enter a name for the branch.';
	}
	// "@{-1}" is valid to git, and means another branch.
	const valid = !name.includes('@{') && !name.startsWith('-')
		&& await runGit(gitPath, cwd, ['check-ref-format', '--branch', name]).then(() => true, () => false);
	if (!valid) {
		return `"${name}" cannot be the name of a branch.`;
	}
	const { local } = await switchableBranches(gitPath, cwd);
	return local.includes(name) ? `There already is a branch ${name}.` : undefined;
}

/** Puts everything away and returns the id of the stash. */
export async function stashChanges(gitPath: string, cwd: string, message: string, untracked: boolean): Promise<string> {
	try {
		await changeWithGit(gitPath, cwd, ['stash', 'push', '--quiet', ...(untracked ? ['--include-untracked'] : []), '-m', message]);
	} catch (error) {
		throw gitError('Could not stash your changes', error);
	}
	return (await runGit(gitPath, cwd, ['rev-parse', 'refs/stash'])).trim();
}

/** Brings a stash back, found by its id because its number changes when others are added. */
export async function restoreStash(gitPath: string, cwd: string, id: string): Promise<void> {
	const list = (await runGit(gitPath, cwd, ['stash', 'list', '--format=%H'])).split('\n');
	const index = list.indexOf(id);
	if (index < 0) {
		throw new KomitError('That stash is gone. It may have been applied or dropped elsewhere.');
	}
	try {
		await changeWithGit(gitPath, cwd, ['stash', 'pop', '--quiet', '--index', `stash@{${index}}`]);
	} catch (error) {
		throw gitError('Your changes do not fit here, so they stay in the stash', error);
	}
}
