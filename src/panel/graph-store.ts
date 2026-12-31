import * as vscode from 'vscode';
import { output } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { type CommitDetails, type GraphCommit, type Label, readCommit, readGraph, readLabels, searchCommits, unpushed } from '../git/graph';
import { type GraphRow, layOut } from '../git/lanes';
import { gitError } from '../git/run';
import { fileView } from './file-view';
import { buildTree } from './tree';

const PAGE = 200;
/** Far enough back for a panel. git log and Source Control go further. */
const MAX_COMMITS = 2000;
const MAX_FILES = 300;

/** Without a row it is a search result, which has no place in a graph. */
type ShownCommit = GraphCommit & { row?: GraphRow; labels: Label[]; unpushed: boolean };

interface Search {
	text: string;
	all: boolean;
	/** Undefined until there is an answer. */
	commits?: ShownCommit[];
	problem?: string;
}

interface Graph {
	all: boolean;
	limit: number;
	commits: ShownCommit[];
	more: boolean;
	problem?: string;
}

function describeFiles(found: CommitDetails | undefined) {
	const files = found?.files.slice(0, MAX_FILES).map(({ path, letter, from }) => {
		const cut = path.lastIndexOf('/');
		return { path, letter, from, name: path.slice(cut + 1), folder: path.slice(0, Math.max(cut, 0)) };
	});
	return { files, tree: files && fileView() === 'tree' ? buildTree(files) : undefined };
}

/** The history of each repository, read again when something moved and only while its tab shows. */
export class GraphStore {
	private readonly graphs = new Map<string, Graph>();
	private readonly wanted = new Map<string, Pick<Graph, 'all' | 'limit'>>();
	private readonly searches = new Map<string, Search>();
	private readonly open = new Map<string, string>();
	/** What a commit did never changes. */
	private readonly details = new Map<string, CommitDetails>();
	private readonly stale = new Set<string>();
	private readonly loading = new Set<string>();

	constructor(private readonly api: GitAPI | undefined, private readonly update: () => void) { }

	invalidate(repo: GitRepository): void {
		const key = repo.rootUri.toString();
		this.stale.add(key);
		const search = this.searches.get(key);
		if (search) {
			this.startSearch(repo, search.text, search.commits);
		}
	}

	private want(key: string) {
		return this.wanted.get(key) ?? { all: true, limit: PAGE };
	}

	describe(repo: GitRepository) {
		const key = repo.rootUri.toString();
		const graph = this.graphs.get(key);
		const { all, limit } = this.want(key);
		if (!graph || this.stale.has(key) || graph.all !== all || graph.limit !== limit) {
			void this.load(repo);
		}
		const id = this.open.get(key);
		const found = id ? this.details.get(id) : undefined;
		const search = this.searches.get(key);
		return {
			all,
			search: search?.text ?? '',
			...(search
				? { loading: !search.commits, problem: search.problem, commits: search.commits ?? [], more: false }
				: { loading: this.loading.has(key), problem: graph?.problem, commits: graph?.commits ?? [], more: Boolean(graph?.more) && limit < MAX_COMMITS }),
			open: id ? { id, email: found?.email ?? '', message: found?.message, total: found?.files.length ?? 0, ...describeFiles(found) } : undefined,
		};
	}

	private async load(repo: GitRepository): Promise<void> {
		const key = repo.rootUri.toString();
		if (this.loading.has(key)) {
			return;
		}
		this.loading.add(key);
		this.stale.delete(key);
		const { path } = this.api!.git;
		const cwd = repo.rootUri.fsPath;
		const { all, limit } = this.want(key);
		try {
			const [{ commits, more }, labels, waiting] = await Promise.all([
				readGraph(path, cwd, all, limit), readLabels(path, cwd), unpushed(path, cwd, all),
			]);
			const rows = layOut(commits);
			this.graphs.set(key, {
				all, limit, more,
				commits: commits.map((c, i) => ({ ...c, row: rows[i], labels: labels.get(c.id) ?? [], unpushed: waiting.has(c.id) })),
			});
		} catch (error) {
			// Tried again when git next does something.
			this.graphs.set(key, { all, limit, more: false, commits: [], problem: (error as Error).message });
			output().warn(`Could not read the history. ${(error as Error).message}`);
		} finally {
			this.loading.delete(key);
			this.update();
		}
	}

	setScope(repo: GitRepository, all: boolean): void {
		const key = repo.rootUri.toString();
		this.wanted.set(key, { all, limit: PAGE });
		this.search(repo, this.searches.get(key)?.text ?? '');
	}

	/** Looks through the whole history, not just the part that is loaded. */
	search(repo: GitRepository, text: string): void {
		if (text.trim()) {
			this.startSearch(repo, text);
		} else {
			this.searches.delete(repo.rootUri.toString());
		}
	}

	/** `before` stays up until there is an answer. */
	private startSearch(repo: GitRepository, text: string, before?: ShownCommit[]): void {
		const key = repo.rootUri.toString();
		const { all } = this.want(key);
		const search: Search = { text, all, commits: before };
		this.searches.set(key, search);
		const { path } = this.api!.git;
		const cwd = repo.rootUri.fsPath;
		Promise.all([searchCommits(path, cwd, all, text, PAGE), readLabels(path, cwd), unpushed(path, cwd, all)]).then(([commits, labels, waiting]) => {
			search.commits = commits.map(c => ({ ...c, labels: labels.get(c.id) ?? [], unpushed: waiting.has(c.id) }));
		}, error => {
			search.commits = [];
			search.problem = (error as Error).message;
		}).finally(() => {
			// The user may have typed on, and then this answer is to an old question.
			if (this.searches.get(key) === search) {
				this.update();
			}
		});
	}

	loadMore(repo: GitRepository): void {
		const key = repo.rootUri.toString();
		const { all, limit } = this.want(key);
		this.wanted.set(key, { all, limit: Math.min(limit + PAGE, MAX_COMMITS) });
	}

	/** The id comes from the webview, so it is looked up among the ones that show. Undefined when it is not there. */
	known(repo: GitRepository, id: string | undefined): string | undefined {
		const key = repo.rootUri.toString();
		return [...this.searches.get(key)?.commits ?? [], ...this.graphs.get(key)?.commits ?? []].find(c => c.id === id)?.id;
	}

	/** Opens a commit, or closes it when it is open already. */
	async toggle(repo: GitRepository, given: string): Promise<void> {
		const key = repo.rootUri.toString();
		const id = this.known(repo, given);
		if (!id || this.open.get(key) === id) {
			this.open.delete(key);
			return;
		}
		this.open.set(key, id);
		this.update();
		if (!this.details.has(id)) {
			this.details.set(id, await readCommit(this.api!.git.path, repo.rootUri.fsPath, id));
		}
	}

	/** Shows what the commit did to a file, next to how it was before. */
	async openFile(repo: GitRepository, given: string, path: string): Promise<void> {
		const commit = this.details.get(given);
		const file = commit?.files.find(f => f.path === path);
		if (!commit || !file) {
			return;
		}
		const uri = (name: string) => vscode.Uri.joinPath(repo.rootUri, ...name.split('/'));
		const before = this.api!.toGitUri(uri(file.from ?? path), commit.parents[0] ?? commit.id);
		const after = this.api!.toGitUri(uri(path), commit.id);
		const title = `${path.slice(path.lastIndexOf('/') + 1)} (${commit.id.slice(0, 7)})`;
		const options: vscode.TextDocumentShowOptions = { preview: true };
		try {
			await (file.letter === 'A' || file.letter === 'D'
				? vscode.commands.executeCommand('vscode.open', file.letter === 'A' ? after : before, options, title)
				: vscode.commands.executeCommand('vscode.diff', before, after, title, options));
		} catch (error) {
			throw gitError('Could not open the file', error);
		}
	}
}
