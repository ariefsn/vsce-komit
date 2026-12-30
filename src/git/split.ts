import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { KomitError } from '../core/errors';
import { commitFailure, identityOptions } from './commit';
import { withoutHooks } from './hooks';
import { conflictedPaths, currentOperation } from './operation';
import { changeWithGit, gitError, runGit } from './run';

/** What a path holds in a tree. Mode 0 means it is not there. */
interface Entry {
	path: string;
	mode: string;
	id: string;
}

export interface SplitFile {
	/** Relative to the repository. A renamed file goes by its new name. */
	path: string;
	from?: string;
	letter: 'A' | 'M' | 'D' | 'R' | 'T';
	/** What has to be put in the index for this change. Two of them for a rename. */
	entries: Entry[];
}

/** The changes to divide, exactly as they were when they were read. */
export interface SplitSource {
	/** Everything uncommitted, because nothing was staged. */
	all: boolean;
	branch: string;
	/** Empty before the first commit. */
	head: string;
	tree: string;
	files: SplitFile[];
}

const GONE = '0';
const isGone = (mode: string) => /^0+$/.test(mode);

/** Reads `--raw -z`. Each change has the entries before and after. */
function parseRaw(out: string): { letter: string; before: Entry[]; after: Entry[] }[] {
	const parts = out.split('\0');
	const changes = [];
	for (let i = 0; i + 1 < parts.length;) {
		const [oldMode, mode, oldId, id, status] = parts[i++].slice(1).split(' ');
		const letter = status[0];
		const old = parts[i++];
		const path = letter === 'R' || letter === 'C' ? parts[i++] : old;
		const none = (at: string): Entry => ({ path: at, mode: GONE, id: '0'.repeat(id.length) });
		const entry = (at: string, m: string, e: string): Entry => isGone(m) ? none(at) : { path: at, mode: m, id: e };
		changes.push(path === old
			? { letter, before: [entry(path, oldMode, oldId)], after: [entry(path, mode, id)] }
			: { letter, before: [entry(old, oldMode, oldId), none(path)], after: [none(old), entry(path, mode, id)] });
	}
	return changes;
}

const input = (entries: Entry[]) => [...entries].sort((a, b) => Number(b.mode === GONE) - Number(a.mode === GONE))
	.map(({ mode, id, path }) => `${mode} ${id}\t${path}\0`).join('');

class Repository {
	constructor(readonly gitPath: string, readonly cwd: string) { }

	read(...args: string[]): Promise<string> {
		return runGit(this.gitPath, this.cwd, args);
	}

	change(args: string[], text?: string, index?: string): Promise<string> {
		return changeWithGit(this.gitPath, this.cwd, args, text, index ? { GIT_INDEX_FILE: index } : {});
	}

	async head(): Promise<string> {
		return (await this.read('rev-parse', '--verify', '--quiet', 'HEAD').catch(() => '')).trim();
	}

	async branch(): Promise<string> {
		return (await this.read('symbolic-ref', '--short', '-q', 'HEAD').catch(() => '')).trim();
	}

	/** What to compare with. A repository without commits starts from nothing. */
	async base(): Promise<string> {
		return await this.head() || (await this.change(['hash-object', '-t', 'tree', '--stdin'], '')).trim();
	}

	/** Runs `work` with a copy of the index, so that the real one and what is staged stay as they are. */
	async withCopy<T>(work: (index: string) => Promise<T>): Promise<T> {
		const dir = await mkdtemp(join(tmpdir(), 'komit-split-'));
		const index = join(dir, 'index');
		try {
			await copyFile(resolve(this.cwd, (await this.read('rev-parse', '--git-path', 'index')).trim()), index)
				.catch(() => this.change(['read-tree', '--empty'], undefined, index));
			return await work(index);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}

	/** The tree with every change that is to be divided. */
	async tree(all: boolean): Promise<string> {
		return (all
			? await this.withCopy(async index => {
				await this.change(['add', '-A', '--', ':/'], undefined, index);
				return this.change(['write-tree'], undefined, index);
			})
			: await this.change(['write-tree'])).trim();
	}

	async changes(from: string, to: string, ...options: string[]) {
		return parseRaw(await this.read('diff-tree', '-r', '--raw', '-z', '--no-abbrev', ...options, from, to));
	}
}

/** Reads what is staged, or everything that is not committed when nothing is. Changes nothing. */
export async function readSplitSource(gitPath: string, cwd: string): Promise<SplitSource> {
	const repo = new Repository(gitPath, cwd);
	const operation = await currentOperation(gitPath, cwd);
	if (operation || (await conflictedPaths(gitPath, cwd)).length) {
		throw new KomitError(operation
			? `A ${operation} is in progress. Finish or abort it before splitting changes.`
			: 'Some files have conflicts. Resolve them before splitting changes.');
	}
	const base = await repo.base();
	const all = !(await repo.read('diff-index', '--cached', '--name-only', '-z', '--ita-invisible-in-index', base));
	const tree = await repo.tree(all).catch(error => { throw gitError('Could not read the changes', error); });
	const files = (await repo.changes(base, tree, '-M')).map(({ letter, after }): SplitFile => {
		const { path } = after[after.length - 1];
		return { path, from: after.length > 1 ? after[0].path : undefined, letter: letter as SplitFile['letter'], entries: after };
	});
	return { all, branch: await repo.branch(), head: await repo.head(), tree, files };
}

/** The diff of each file, in the order of `source.files`. */
export async function splitDiffs(gitPath: string, cwd: string, source: SplitSource): Promise<string[]> {
	const repo = new Repository(gitPath, cwd);
	const out = await repo.read('diff-tree', '-r', '-p', '-M', '--no-color', await repo.base(), source.tree);
	const patches = out.split(/^(?=diff --git )/m).filter(p => p.startsWith('diff --git '));
	return source.files.map(({ letter }) => letter === 'T'
		// A file that became a link, or the other way round, is shown as one gone and one new.
		? patches.splice(0, 2).join('') : patches.shift() ?? '');
}

/** Paths that the given pathspecs let through. A rename needs both of its names. */
export async function matchingFiles(gitPath: string, cwd: string, source: SplitSource, ...pathspecs: string[][]): Promise<Set<string>> {
	const repo = new Repository(gitPath, cwd);
	const base = await repo.base();
	const lists = await Promise.all(pathspecs.map(specs =>
		repo.read('diff-tree', '-r', '--name-only', '-z', '--no-renames', base, source.tree, '--', ...specs)));
	const paths = new Set(lists.flatMap(list => list.split('\0')));
	return new Set(source.files.filter(f => f.entries.every(e => paths.has(e.path))).map(f => f.path));
}

export class SplitChanged extends KomitError {
	constructor() {
		super('The changes, the branch or the last commit are not the ones this was divided for. Nothing more was committed. Split them again.');
	}
}

/**
 * Commits these files with their content from `source`, and only those. The
 * commit is prepared in a copy of the index, so what is staged is safe whatever
 * happens. Returns the new commit, or undefined when an earlier one had it all.
 */
export async function commitFiles(
	gitPath: string, cwd: string, source: SplitSource, paths: string[], message: string, noHooks = false,
): Promise<string | undefined> {
	const repo = new Repository(gitPath, cwd);
	const files = source.files.filter(f => paths.includes(f.path));
	const base = await repo.base();
	if (await repo.head() !== source.head || await repo.branch() !== source.branch || await currentOperation(gitPath, cwd)) {
		throw new SplitChanged();
	}
	const now = new Map((await repo.changes(base, await repo.tree(source.all), '--no-renames'))
		.flatMap(c => c.after).map(e => [e.path, `${e.mode} ${e.id}`]));
	const wanted = files.flatMap(f => f.entries);
	const committed = new Map((await repo.changes(base, source.tree, '--no-renames')).flatMap(c => c.after).map(e => [e.path, true]));
	// What an earlier commit already took along, such as a folder in the place of a file, is no longer a change.
	if (wanted.some(e => committed.has(e.path) && now.get(e.path) !== `${e.mode} ${e.id}`)) {
		throw new SplitChanged();
	}

	const made = await repo.withCopy(async index => {
		const staged = parseRaw(await repo.read('diff-index', '--cached', '--raw', '-z', '--no-abbrev', '--no-renames', '--ita-invisible-in-index', base));
		await repo.change(['update-index', '-z', '--replace', '--index-info'], input(staged.flatMap(c => c.before)), index);
		await repo.change(['update-index', '-z', '--replace', '--index-info'], input(wanted), index);
		const tree = (await repo.change(['write-tree'], undefined, index)).trim();
		if (source.head && tree === (await repo.read('rev-parse', `${source.head}^{tree}`)).trim()) {
			return undefined;
		}
		const run = (options: string[]) => repo.change([...options, ...identityOptions(cwd), 'commit', '--quiet', '--file=-'], message, index);
		try {
			await (noHooks ? withoutHooks(run) : run([]));
		} catch (error) {
			throw await commitFailure(gitPath, cwd, error, noHooks);
		}
		return repo.head();
	});
	if (made) {
		source.head = made;
		await followCommit(repo, source, base, made, files);
	}
	return made;
}

/** Brings the real index in line with a new commit, including what a hook changed on the way. */
async function followCommit(repo: Repository, source: SplitSource, base: string, made: string, files: SplitFile[]): Promise<void> {
	const own = new Set(files.flatMap(f => f.entries.map(e => e.path)));
	const others = new Map(source.files.flatMap(f => f.entries).filter(e => !own.has(e.path)).map(e => [e.path, e]));
	const staged = new Set(parseRaw(await repo.read('diff-index', '--cached', '--raw', '-z', '--no-abbrev', '--no-renames', '--ita-invisible-in-index', base))
		.flatMap(c => c.after).map(e => e.path));
	const changed = (await repo.changes(base, made, '--no-renames')).flatMap(c => c.after);
	// Reverted by a hook: the commit does not have the change, so neither should the index.
	const dropped = files.flatMap(f => f.entries).filter(e => !changed.some(c => c.path === e.path));
	const back = dropped.length ? (await repo.changes(made, source.tree, '--no-renames')).flatMap(c => c.before).filter(e => dropped.some(d => d.path === e.path)) : [];
	const update = [...changed.filter(e => own.has(e.path) || !staged.has(e.path)), ...back];
	await repo.change(['update-index', '-z', '--replace', '--index-info'], input(update));

	// A folder that takes the place of a file removes that file as well, just as planned.
	const mixed = changed.filter(e => others.has(e.path) && (others.get(e.path)!.id !== e.id || others.get(e.path)!.mode !== e.mode)).map(e => e.path);
	if (mixed.length) {
		throw new KomitError(`The commit was made, but a hook also changed ${mixed.join(', ')}, which belongs to another commit. Split the rest again.`);
	}
}
