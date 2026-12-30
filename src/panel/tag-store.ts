import type * as vscode from 'vscode';
import type { GitAPI, GitRepository } from '../git/api';
import { listTags, remoteTags, stateOf, type Tag, tagRemote } from '../git/tags';
import { proposeTagMessage } from '../ui/tags';
import { Proposals } from './proposals';

const MAX_TAGS = 200;

/** The tags of each repository. The remote is only asked while the card is open, and not again until something is done. */
export class TagStore {
	readonly messages: Proposals;
	private readonly lists = new Map<string, Tag[]>();
	private readonly remotes = new Map<string, { tags?: Map<string, string>; problem?: string }>();
	private readonly stale = new Set<string>();
	private readonly loading = new Set<string>();
	private readonly asking = new Set<string>();
	/** The commit each proposal is for. */
	private readonly targets = new Map<string, string | undefined>();

	constructor(context: vscode.ExtensionContext, private readonly api: GitAPI | undefined, private readonly update: () => void) {
		this.messages = new Proposals((repo, token) => proposeTagMessage(context, api!, repo, token, this.targets.get(repo.rootUri.toString())), update);
	}

	invalidate(repo: GitRepository): void {
		this.stale.add(repo.rootUri.toString());
	}

	describe(repo: GitRepository) {
		const key = repo.rootUri.toString();
		if (!this.lists.has(key) || this.stale.has(key)) {
			void this.load(repo);
		}
		const tags = this.lists.get(key) ?? [];
		const { tags: there, problem } = this.remotes.get(key) ?? {};
		const here = new Set(tags.map(t => t.name));
		const elsewhere = [...there?.keys() ?? []].filter(name => !here.has(name));
		return {
			total: tags.length,
			remote: tagRemote(repo),
			asking: this.asking.has(key),
			problem,
			/** Tags the remote does not have. Unknown until it was asked. */
			waiting: there && tags.filter(t => stateOf(t, there) === 'missing').length,
			list: [
				...tags.slice(0, MAX_TAGS).map(t => ({ ...t, state: there && stateOf(t, there) })),
				...elsewhere.slice(0, MAX_TAGS).map(name => ({ name, id: '', commit: '', message: '', time: 0, state: 'elsewhere' as const })),
			],
			more: Math.max(0, tags.length - MAX_TAGS) + Math.max(0, elsewhere.length - MAX_TAGS),
			...this.messages.describe(repo),
		};
	}

	private async load(repo: GitRepository): Promise<void> {
		const key = repo.rootUri.toString();
		if (this.loading.has(key)) {
			return;
		}
		this.loading.add(key);
		this.stale.delete(key);
		try {
			this.lists.set(key, await listTags(this.api!.git.path, repo.rootUri.fsPath).catch(() => []));
		} finally {
			this.loading.delete(key);
			this.update();
		}
	}

	/** Goes over the network. */
	async ask(repo: GitRepository): Promise<void> {
		const key = repo.rootUri.toString();
		const remote = tagRemote(repo);
		if (!remote || this.asking.has(key)) {
			return;
		}
		this.asking.add(key);
		this.update();
		try {
			this.remotes.set(key, { tags: await remoteTags(this.api!.git.path, repo.rootUri.fsPath, remote) });
		} catch (error) {
			// In the card, not as a notification: being offline is nothing to interrupt somebody for.
			this.remotes.set(key, { problem: (error as Error).message });
		} finally {
			this.asking.delete(key);
		}
	}

	/** After something was done to the tags. */
	async changed(repo: GitRepository, onRemote: boolean): Promise<void> {
		this.invalidate(repo);
		if (onRemote) {
			await this.ask(repo);
		}
	}

	propose(repo: GitRepository, commit: string | undefined): Promise<void> {
		this.targets.set(repo.rootUri.toString(), commit);
		return this.messages.propose(repo);
	}
}
