import { KomitError } from '../core/errors';
import { conflictedPaths } from './operation';
import { changeWithGit, gitError, gitOutput, runGit } from './run';

export interface Stash {
	/** Its commit. The number in stash@{n} moves whenever a stash is added or dropped, so it is never kept. */
	id: string;
	name: string;
	/** Where it was made, when git noted it. */
	branch: string;
	/** Seconds since 1970. */
	time: number;
	/** The line git keeps for it, needed to put a dropped one back. */
	subject: string;
}

export interface StashFile {
	/** Relative to the repository, with forward slashes. */
	path: string;
	letter: 'A' | 'M' | 'D' | 'U';
}

export type StashWhat = 'tracked' | 'untracked' | 'staged';

export async function listStashes(gitPath: string, cwd: string): Promise<Stash[]> {
	const out = await runGit(gitPath, cwd, ['stash', 'list', '-z', '--format=%H%x09%ct%x09%gs']);
	return out.split('\0').filter(Boolean).map(line => {
		const [id, time, ...rest] = line.split('\t');
		return { id, time: Number(time), subject: rest.join('\t'), ...parseSubject(rest.join('\t')) };
	});
}

/** "On main: name" when it was given one, else "WIP on main: 1a2b3c4 subject of the commit". */
export function parseSubject(subject: string): Pick<Stash, 'name' | 'branch'> {
	const match = /^(WIP on|On) (.+?): (.*)$/s.exec(subject);
	if (!match) {
		return { name: subject || 'Stash', branch: '' };
	}
	const [, kind, branch, text] = match;
	return {
		name: kind === 'On' ? text : `After ${text.replace(/^[0-9a-f]+ /, '')}`,
		branch: branch === '(no branch)' ? '' : branch,
	};
}

/** Puts changes away. Undefined when there was nothing to put away. */
export async function saveStash(gitPath: string, cwd: string, what: StashWhat, name = ''): Promise<string | undefined> {
	const top = async () => (await runGit(gitPath, cwd, ['rev-parse', '--verify', '--quiet', 'refs/stash']).catch(() => '')).trim();
	const before = await top();
	const which = { tracked: [], untracked: ['--include-untracked'], staged: ['--staged'] }[what];
	try {
		await changeWithGit(gitPath, cwd, ['stash', 'push', '--quiet', ...which, ...(name.trim() ? ['-m', name.trim()] : [])]);
	} catch (error) {
		throw gitError('Could not stash your changes', error);
	}
	const after = await top();
	return after === before ? undefined : after;
}

/** `git stash push --staged` came with Git 2.35. */
export async function canStashStaged(gitPath: string, cwd: string): Promise<boolean> {
	const [, major, minor] = /(\d+)\.(\d+)/.exec(await runGit(gitPath, cwd, ['version'])) ?? [];
	return Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 35);
}

async function positionOf(gitPath: string, cwd: string, id: string): Promise<number> {
	const index = (await listStashes(gitPath, cwd)).findIndex(s => s.id === id);
	if (index < 0) {
		throw new KomitError('That stash is gone. It may have been applied or dropped elsewhere.');
	}
	return index;
}

/** Brings the changes back, staged ones staged again if that still fits. The stash itself stays. */
export async function applyStash(gitPath: string, cwd: string, id: string): Promise<void> {
	await positionOf(gitPath, cwd, id);
	const apply = (...options: string[]) => changeWithGit(gitPath, cwd, ['stash', 'apply', '--quiet', ...options, id]);
	try {
		await apply('--index').catch(error => {
			// Refused before anything was touched, only because of what is staged.
			if (/without --index/.test(gitOutput(error))) {
				return apply();
			}
			throw error;
		});
	} catch (error) {
		// Read from the files, because git does not always say so.
		if ((await conflictedPaths(gitPath, cwd)).length) {
			throw new KomitError('The stash was applied, but some files have conflicts. Resolve them under Conflicts. The stash was kept.', [], gitOutput(error).trim());
		}
		throw applyError(error);
	}
}

function applyError(error: unknown): KomitError {
	const said = gitOutput(error).trim();
	if (/would be overwritten by/.test(said)) {
		return new KomitError('The stash touches files that you have changed since. Commit or stash those first. Nothing was applied.', [], said);
	}
	if (/already exists, no checkout|could not restore untracked/.test(said)) {
		return new KomitError('New files from the stash already exist here, so they were not brought back. The stash was kept.', [], said);
	}
	return gitError('Could not apply the stash', error);
}

/** Applies first and drops only once that worked, so nothing is lost when it does not fit. */
export async function popStash(gitPath: string, cwd: string, id: string): Promise<void> {
	await applyStash(gitPath, cwd, id);
	await dropStash(gitPath, cwd, id);
}

export async function dropStash(gitPath: string, cwd: string, id: string): Promise<void> {
	const index = await positionOf(gitPath, cwd, id);
	try {
		await changeWithGit(gitPath, cwd, ['stash', 'drop', '--quiet', `stash@{${index}}`]);
	} catch (error) {
		throw gitError('Could not drop the stash', error);
	}
}

/** Lists a dropped stash again. Git keeps its commit for a while. */
export async function undropStash(gitPath: string, cwd: string, { id, subject }: Stash): Promise<void> {
	try {
		await changeWithGit(gitPath, cwd, ['stash', 'store', '--quiet', '-m', subject, id]);
	} catch (error) {
		throw gitError('Could not bring the stash back', error);
	}
}

const LETTERS = new Set(['A', 'M', 'D']);

export async function stashFiles(gitPath: string, cwd: string, id: string): Promise<StashFile[]> {
	const out = await runGit(gitPath, cwd, ['diff', '--name-status', '--no-renames', '-z', `${id}^1`, id]);
	const parts = out.split('\0');
	const files: StashFile[] = [];
	for (let i = 0; i + 1 < parts.length; i += 2) {
		const letter = LETTERS.has(parts[i]) ? parts[i] as 'A' | 'M' | 'D' : 'M';
		files.push({ letter, path: parts[i + 1] });
	}
	// New files are in a third parent, which is only there when they were included.
	const added = await runGit(gitPath, cwd, ['ls-tree', '-r', '--name-only', '-z', `${id}^3`]).catch(() => '');
	return [...files, ...added.split('\0').filter(Boolean).map(path => ({ letter: 'U' as const, path }))];
}
