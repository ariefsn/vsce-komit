import type * as vscode from 'vscode';
import { type GitAPI, type GitChange, type GitRepository, type GitRepositoryState, GitStatus } from '../git/api';
import { changeWithGit, runGit } from '../git/run';
import { EventEmitter } from './vscode/events';
import { Uri } from './vscode/uri';

const INDEX: Record<string, GitStatus> = {
	M: GitStatus.IndexModified, A: GitStatus.IndexAdded, D: GitStatus.IndexDeleted,
	R: GitStatus.IndexRenamed, C: GitStatus.IndexCopied, T: GitStatus.TypeChanged,
};
const FILES: Record<string, GitStatus> = {
	M: GitStatus.Modified, D: GitStatus.Deleted, T: GitStatus.TypeChanged,
	A: GitStatus.IntentToAdd, R: GitStatus.IntentToRename, C: GitStatus.IntentToRename,
};
/** How many fields come before the path, by the kind of line. */
const FIELDS: Record<string, number> = { 1: 8, 2: 9, u: 10 };

const never = new EventEmitter<never>().event as unknown as vscode.Event<never>;

type State = { -readonly [K in keyof GitRepositoryState]: GitRepositoryState[K] };

/** Reads `git status --porcelain=v2 -z --branch`. */
export function parseStatus(root: string, out: string): Omit<State, 'remotes' | 'onDidChange'> {
	const uri = (path: string) => Uri.joinPath(Uri.file(root), path) as unknown as vscode.Uri;
	const change = (path: string, status: GitStatus, original = path): GitChange =>
		({ uri: uri(path), originalUri: uri(original), status });
	const [indexChanges, workingTreeChanges, mergeChanges]: GitChange[][] = [[], [], []];
	const head: { name?: string; commit?: string; ahead?: number; behind?: number } = {};

	const entries = out.split('\0');
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		const kind = entry[0];
		if (kind === '#') {
			const [, field, ...values] = entry.split(' ');
			if (field === 'branch.oid' && values[0] !== '(initial)') {
				head.commit = values[0];
			} else if (field === 'branch.head' && values[0] !== '(detached)') {
				head.name = values[0];
			} else if (field === 'branch.ab') {
				head.ahead = Number(values[0].slice(1));
				head.behind = Number(values[1].slice(1));
			}
		} else if (kind === '?') {
			workingTreeChanges.push(change(entry.slice(2), GitStatus.Untracked));
		} else if (FIELDS[kind]) {
			const fields = entry.split(' ');
			const path = fields.slice(FIELDS[kind]).join(' ');
			const original = kind === '2' ? entries[++i] : path;
			const [x, y] = fields[1];
			if (kind === 'u') {
				mergeChanges.push(change(path, GitStatus.Modified));
				continue;
			}
			if (x !== '.') {
				indexChanges.push(change(path, INDEX[x], original));
			}
			if (y !== '.') {
				workingTreeChanges.push(change(path, FILES[y]));
			}
		}
	}
	return { HEAD: head, indexChanges, workingTreeChanges, mergeChanges };
}

/** Does with git what the editor's Git extension does there. */
class CliRepository implements GitRepository {
	readonly inputBox = { value: '' };
	readonly rootUri: vscode.Uri;
	state: State = { HEAD: undefined, indexChanges: [], workingTreeChanges: [], mergeChanges: [], onDidChange: never };

	constructor(private readonly gitPath: string, private readonly root: string) {
		this.rootUri = Uri.file(root) as unknown as vscode.Uri;
	}

	async status(): Promise<void> {
		const [out, remotes] = await Promise.all([
			runGit(this.gitPath, this.root, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']),
			runGit(this.gitPath, this.root, ['remote']),
		]);
		const state = parseStatus(this.root, out);
		const name = state.HEAD?.name;
		const upstream = name ? await this.upstream(name) : undefined;
		this.state = {
			...state,
			HEAD: { ...state.HEAD, ...(upstream ? { upstream } : {}) },
			remotes: remotes.split('\n').filter(Boolean).map(remote => ({ name: remote })),
			onDidChange: never,
		};
	}

	/** Asks git, because origin/a/b does not say where the name of the remote ends. */
	private async upstream(branch: string): Promise<{ remote: string; name: string } | undefined> {
		const out = await runGit(this.gitPath, this.root, [
			'for-each-ref', '--format=%(upstream:remotename)%09%(upstream:remoteref)', `refs/heads/${branch}`,
		]);
		const [remote, ref] = out.trim().split('\t');
		return ref ? { remote: remote || '.', name: ref.replace(/^refs\/heads\//, '') } : undefined;
	}

	private async change(args: string[], input?: string): Promise<void> {
		await changeWithGit(this.gitPath, this.root, args, input);
		await this.status();
	}

	private readonly byList = ['--pathspec-from-file=-', '--pathspec-file-nul'];

	add(paths: string[]): Promise<void> {
		return this.change(['--literal-pathspecs', 'add', '-A', ...this.byList], paths.join('\0'));
	}

	revert(paths: string[]): Promise<void> {
		return this.change(['--literal-pathspecs', 'reset', '-q', 'HEAD', ...this.byList], paths.join('\0'));
	}

	commit(message: string, options: { amend?: boolean } = {}): Promise<void> {
		return this.change(['commit', '--quiet', '--file=-', ...(options.amend ? ['--amend'] : [])], message);
	}

	pull(): Promise<void> {
		return this.change(['pull']);
	}

	fetch(): Promise<void> {
		return this.change(['fetch']);
	}

	push(remote: string, branch: string, setUpstream: boolean): Promise<void> {
		return this.change(['push', ...(setUpstream ? ['--set-upstream'] : []), remote, branch]);
	}
}

let api: GitAPI | undefined;

export function gitApi(): GitAPI {
	if (!api) {
		throw new Error('Git was not found.');
	}
	return api;
}

export function useGit(gitPath: string): GitAPI {
	const repositories: GitRepository[] = [];
	api = {
		git: { path: gitPath },
		repositories,
		onDidOpenRepository: never,
		onDidCloseRepository: never,
		/** Reads the state again when it is open already: nothing here watches the files. */
		async openRepository(uri: vscode.Uri) {
			let repo = repositories.find(r => r.rootUri.fsPath === uri.fsPath);
			if (!repo) {
				repo = new CliRepository(gitPath, uri.fsPath);
				repositories.push(repo);
			}
			await repo.status();
			return repo;
		},
		toGitUri: uri => uri,
	};
	return api;
}
