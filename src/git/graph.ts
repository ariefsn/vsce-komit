import { KomitError } from '../core/errors';
import { runGit } from './run';

export interface GraphCommit {
	id: string;
	parents: string[];
	author: string;
	/** Seconds since 1970. */
	time: number;
	subject: string;
}

export interface Label {
	kind: 'head' | 'branch' | 'remote' | 'tag';
	name: string;
}

export interface CommitFile {
	path: string;
	/** Its earlier name, when it was renamed. */
	from?: string;
	letter: 'A' | 'M' | 'D' | 'R' | 'T';
}

export interface CommitDetails extends GraphCommit {
	email: string;
	message: string;
	files: CommitFile[];
}

const hasCommits = (gitPath: string, cwd: string) =>
	runGit(gitPath, cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false);

/** Where to start from. Not --all, which has stashes and the like in it. */
const scope = (all: boolean) => all ? ['--branches', '--remotes', '--tags', 'HEAD'] : ['HEAD'];

/** The latest commits, children first. `more` says whether there are others after them. */
export async function readGraph(gitPath: string, cwd: string, all: boolean, limit: number): Promise<{ commits: GraphCommit[]; more: boolean }> {
	if (!await hasCommits(gitPath, cwd)) {
		return { commits: [], more: false };
	}
	const commits = await readLog(gitPath, cwd, ['--topo-order', `--max-count=${limit + 1}`, ...scope(all)]);
	return { commits: commits.slice(0, limit), more: commits.length > limit };
}

async function readLog(gitPath: string, cwd: string, args: string[]): Promise<GraphCommit[]> {
	const out = await runGit(gitPath, cwd, ['log', '--no-show-signature', '--no-color', '-z', '--format=%H%x1f%P%x1f%at%x1f%an%x1f%s', ...args, '--']);
	return out.split('\0').filter(Boolean).map(line => {
		const [id, parents, time, author, ...subject] = line.split('\x1f');
		return { id, parents: parents.split(' ').filter(Boolean), time: Number(time), author, subject: subject.join(' ') };
	});
}

/** Commits with this in their message or author, or with an id that starts with it. The latest first. */
export async function searchCommits(gitPath: string, cwd: string, all: boolean, text: string, limit: number): Promise<GraphCommit[]> {
	const query = text.replace(/\s+/g, ' ').trim();
	if (!query || !await hasCommits(gitPath, cwd)) {
		return [];
	}
	const id = /^[0-9a-f]{4,64}$/i.test(query)
		? (await runGit(gitPath, cwd, ['rev-parse', '--verify', '--quiet', `${query}^{commit}`]).catch(() => '')).trim()
		: '';
	// Two runs, because git takes --grep and --author together as "both".
	const find = (by: string) => readLog(gitPath, cwd, [`--max-count=${limit}`, '--regexp-ignore-case', '--fixed-strings', `${by}=${query}`, ...scope(all)]);
	const found = await Promise.all([id ? readLog(gitPath, cwd, ['-1', id]) : [], find('--grep'), find('--author')]);
	const commits = new Map(found.flat().map(c => [c.id, c]));
	return [...commits.values()].sort((a, b) => b.time - a.time).slice(0, limit);
}

/** The names that point at commits, the checked-out branch first. */
export async function readLabels(gitPath: string, cwd: string): Promise<Map<string, Label[]>> {
	const labels = new Map<string, Label[]>();
	const add = (id: string, label: Label) => labels.set(id, [...labels.get(id) ?? [], label]);
	const head = (await runGit(gitPath, cwd, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')).trim();
	const out = await runGit(gitPath, cwd, ['for-each-ref',
		'--format=%(refname)%09%(objectname)%09%(*objectname)%09%(symref)', 'refs/heads', 'refs/remotes', 'refs/tags']);
	const refs = out.split('\n').filter(Boolean).map(line => line.split('\t')).filter(([, , , symref]) => !symref);
	if (!head) {
		const id = (await runGit(gitPath, cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim();
		if (id) {
			add(id, { kind: 'head', name: 'HEAD' });
		}
	}
	for (const [ref, id, peeled] of [...refs].sort((a, b) => Number(b[0] === head) - Number(a[0] === head))) {
		const [, group, ...rest] = ref.split('/');
		const kind = ref === head ? 'head' : group === 'heads' ? 'branch' : group === 'remotes' ? 'remote' : 'tag';
		add(peeled || id, { kind, name: rest.join('/') });
	}
	return labels;
}

/** Commits that no remote has. None in a repository without remotes, where that says nothing. */
export async function unpushed(gitPath: string, cwd: string, all: boolean): Promise<Set<string>> {
	const remotes = await runGit(gitPath, cwd, ['remote']);
	if (!remotes.trim() || !await hasCommits(gitPath, cwd)) {
		return new Set();
	}
	const out = await runGit(gitPath, cwd, ['rev-list', '--max-count=2000', ...(all ? ['--branches', 'HEAD'] : ['HEAD']), '--not', '--remotes']);
	return new Set(out.split('\n').filter(Boolean));
}

/** What a commit did, compared with its first parent. */
export async function readCommit(gitPath: string, cwd: string, id: string): Promise<CommitDetails> {
	if (!/^[0-9a-f]{40,64}$/.test(id)) {
		throw new KomitError('That is not a commit.');
	}
	const out = await runGit(gitPath, cwd, ['log', '-1', '--no-show-signature', '--no-color', '--format=%P%x00%at%x00%an%x00%ae%x00%B', id, '--']);
	const [parents, time, author, email, ...rest] = out.split('\0');
	const message = rest.join('\0').trim();
	const parent = parents.split(' ').filter(Boolean);
	const raw = await runGit(gitPath, cwd, ['diff-tree', '-r', '-M', '--no-commit-id', '--name-status', '-z', ...(parent.length ? [parent[0], id] : ['--root', id])]);
	const parts = raw.split('\0');
	const files: CommitFile[] = [];
	for (let i = 0; i + 1 < parts.length;) {
		const letter = parts[i++][0] as CommitFile['letter'];
		const old = parts[i++];
		files.push(letter === 'R' ? { letter, from: old, path: parts[i++] } : { letter, path: old });
	}
	return { id, parents: parent, time: Number(time), author, email, subject: message.split('\n')[0], message, files };
}
