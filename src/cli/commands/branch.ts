import { KomitError } from '../../core/errors';
import { conflictedPaths, currentOperation } from '../../git/operation';
import { runGit } from '../../git/run';
import { switchableBranches } from '../../git/switch';
import { startBranch, switchTo } from '../../ui/branch';
import { undoLastCommit } from '../../ui/commit';
import { fetchBranches, pullBranch, pushBranch } from '../../ui/sync';
import { note, result } from '../print';
import { chooseFrom } from '../read-line';
import { session } from '../session';
import { dialogsClosed } from '../vscode/window';
import { type Desk, Stopped } from './shared';

/** `komit undo`. Prints the message, as there is no commit box to put it back in. */
export async function undoCommand({ api, repo, json }: Desk): Promise<void> {
	await undoLastCommit(api, repo);
	const message = repo.inputBox.value;
	result(json ? JSON.stringify({ message }, null, 2) : message);
}

/** The dialogs of the editor just return after a no. A command has to say so, and end with 1. */
function stopIfDeclined(what: string): void {
	if (session().declined) {
		throw new Stopped(what);
	}
}

/** `komit push` */
export async function pushCommand({ api, repo }: Desk): Promise<void> {
	await pushBranch(api, repo);
	stopIfDeclined('Nothing was pushed.');
}

/** `komit fetch` */
export async function fetchCommand({ api, repo }: Desk): Promise<void> {
	await fetchBranches(api, repo);
}

/** `komit pull` */
export async function pullCommand({ api, repo }: Desk): Promise<void> {
	const cwd = repo.rootUri.fsPath;
	const before = await currentOperation(api.git.path, cwd);
	if (before) {
		throw new KomitError(`A ${before} is in progress. Finish it with "git ${before} --continue", or go back with "git ${before} --abort".`);
	}
	try {
		await pullBranch(api, repo);
	} catch (error) {
		const operation = await currentOperation(api.git.path, cwd);
		const paths = await conflictedPaths(api.git.path, cwd);
		throw operation && paths.length
			? new KomitError(`The pull stopped on conflicts in ${paths.join(', ')}. Resolve them, stage the files with git add, and run "git ${operation} --continue". To go back: "git ${operation} --abort".`)
			: error;
	}
	stopIfDeclined('Nothing was pulled in. The commits are fetched, and your files are as they were.');
}

/** `komit switch` */
export async function switchCommand({ api, repo }: Desk, name: string | undefined, create: string | undefined): Promise<void> {
	const cwd = repo.rootUri.fsPath;
	if (create !== undefined) {
		if (name) {
			throw new KomitError('A new branch starts at the current commit, so --create takes only its name.');
		}
		await startBranch(api, repo, create);
		note(`Created ${create.trim()} and switched to it.`);
		return;
	}

	const { local, remote } = await switchableBranches(api.git.path, cwd);
	const current = repo.state.HEAD?.name;
	let branch: string | undefined;
	if (name === undefined) {
		const others = [...local.filter(b => b !== current), ...remote];
		if (!others.length) {
			throw new KomitError('There is no other branch. Create one with "komit switch --create <name>".');
		}
		branch = await chooseFrom('Which branch?', others.map(b => ({ id: b, label: b })));
		if (!branch) {
			throw new Stopped(`Still on ${current ?? 'the same commit'}.`);
		}
	} else if (name === '-') {
		branch = (await runGit(api.git.path, cwd, ['rev-parse', '--abbrev-ref', '@{-1}']).catch(() => '')).trim();
		if (!local.includes(branch)) {
			throw new KomitError('There is no earlier branch to go back to.');
		}
	} else {
		branch = findBranch(name, local, remote);
	}
	if (branch === current) {
		note(`Already on ${branch}.`);
		return;
	}
	await switchTo(api, repo, branch);
	stopIfDeclined(`Still on ${current ?? 'the same commit'}. Nothing was changed.`);
	note(`Switched to ${repo.state.HEAD?.name ?? branch}.`);
	await dialogsClosed();
}

/** Like git, takes `fix` for origin/fix when only one remote has it. */
function findBranch(name: string, local: string[], remote: string[]): string {
	if (local.includes(name) || remote.includes(name)) {
		return name;
	}
	// origin/fix is not listed when there is a local fix already.
	const own = local.find(b => name.endsWith(`/${b}`) && !name.slice(0, -b.length - 1).includes('/'));
	const same = remote.filter(b => b.slice(b.indexOf('/') + 1) === name);
	if (same.length === 1) {
		return same[0];
	}
	throw new KomitError(same.length
		? `${name} is on several remotes: ${same.join(', ')}. Say which one.`
		: own ? `You already have ${own}, which is the local branch for ${name}. Switch to that one.`
			: `There is no branch ${name}. Create it with "komit switch --create ${name}", or run "komit fetch" first.`);
}
