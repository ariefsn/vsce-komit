import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { KomitError } from '../core/errors';
import { changeWithGit, gitError, gitOutput, runGit } from './run';

export type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert';

/** What git leaves behind while it waits for the user. A rebase also has a CHERRY_PICK_HEAD, so it goes first. */
const MARKERS: [string, Operation][] = [
	['rebase-merge', 'rebase'],
	['rebase-apply', 'rebase'],
	['MERGE_HEAD', 'merge'],
	['CHERRY_PICK_HEAD', 'cherry-pick'],
	['REVERT_HEAD', 'revert'],
];

/** Where the markers are does not change, and the panel asks on every redraw. */
const locations = new Map<string, string[]>();

async function markerPaths(gitPath: string, cwd: string): Promise<string[]> {
	let paths = locations.get(cwd);
	if (!paths) {
		const out = await runGit(gitPath, cwd, ['rev-parse', ...MARKERS.flatMap(([name]) => ['--git-path', name])]);
		paths = out.trimEnd().split('\n').map(path => resolve(cwd, path));
		locations.set(cwd, paths);
	}
	return paths;
}

/** The operation this repository is in the middle of, if any. */
export async function currentOperation(gitPath: string, cwd: string): Promise<Operation | undefined> {
	const paths = await markerPaths(gitPath, cwd);
	for (const [index, [, operation]] of MARKERS.entries()) {
		if (await access(paths[index]).then(() => true, () => false)) {
			return operation;
		}
	}
	return undefined;
}

export async function conflictedPaths(gitPath: string, cwd: string): Promise<string[]> {
	return (await runGit(gitPath, cwd, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean);
}

/** Goes on after the conflicts are resolved. `message` is for a merge; the others keep the ones they have. */
export async function continueOperation(gitPath: string, cwd: string, message = ''): Promise<void> {
	const operation = await currentOperation(gitPath, cwd);
	if (!operation) {
		throw new KomitError('There is nothing to continue. It may have been finished elsewhere.');
	}
	const left = await conflictedPaths(gitPath, cwd);
	if (left.length) {
		throw new KomitError(`${left.length} file${left.length === 1 ? ' still has' : 's still have'} conflicts.`);
	}
	try {
		if (operation !== 'merge') {
			await changeWithGit(gitPath, cwd, [operation, '--continue']);
		} else if (message.trim()) {
			await changeWithGit(gitPath, cwd, ['commit', '--quiet', '--file=-'], message);
		} else {
			await changeWithGit(gitPath, cwd, ['commit', '--quiet', '--no-edit']);
		}
	} catch (error) {
		throw await continueError(gitPath, cwd, operation, error);
	}
}

async function continueError(gitPath: string, cwd: string, operation: Operation, error: unknown): Promise<KomitError> {
	const said = gitOutput(error).trim();
	if ((await conflictedPaths(gitPath, cwd)).length) {
		return new KomitError(`The next commit of the ${operation} has conflicts too. Resolve them and continue again.`, [], said);
	}
	if (/is now empty|No changes - did you forget/.test(said)) {
		return new KomitError(`Nothing is left of this commit, so git waits for you to skip it. Run "git ${operation} --skip" in a terminal, or abort.`, [], said);
	}
	return gitError(`Could not continue the ${operation}`, error);
}

/** Back to how it was before the operation started. */
export async function abortOperation(gitPath: string, cwd: string, operation: Operation): Promise<void> {
	if (await currentOperation(gitPath, cwd) !== operation) {
		throw new KomitError(`The ${operation} is over already. Nothing was changed.`);
	}
	try {
		await changeWithGit(gitPath, cwd, [operation, '--abort']);
	} catch (error) {
		throw gitError(`Could not abort the ${operation}`, error);
	}
}

/** Which side deleted a conflicted file that the other one changed. Undefined when both still have it. */
export async function deletedBy(gitPath: string, cwd: string, path: string): Promise<'us' | 'them' | 'both' | undefined> {
	const out = await runGit(gitPath, cwd, ['--literal-pathspecs', 'ls-files', '--unmerged', '-z', '--', path]);
	const sides = new Set(out.split('\0').filter(Boolean).map(line => line.split('\t')[0].split(' ')[2]));
	if (!sides.size || (sides.has('2') && sides.has('3'))) {
		return undefined;
	}
	return sides.has('2') ? 'them' : sides.has('3') ? 'us' : 'both';
}

export async function hasConflictMarkers(file: string): Promise<boolean> {
	const text = await readFile(file, 'utf8').catch(() => '');
	return /^<{7} /m.test(text) && /^>{7} /m.test(text);
}

/** Marks a conflict as resolved, with the file as it is now or without it. */
export async function resolveConflict(gitPath: string, cwd: string, path: string, how: 'keep' | 'delete'): Promise<void> {
	try {
		await changeWithGit(gitPath, cwd, how === 'keep'
			? ['--literal-pathspecs', 'add', '--', path]
			: ['--literal-pathspecs', 'rm', '--quiet', '--force', '--', path]);
	} catch (error) {
		throw gitError(`Could not mark ${path} as resolved`, error);
	}
}
