import type * as vscode from 'vscode';
import { KomitError } from '../core/errors';
import { keys } from '../core/keys';
import type { GitAPI, GitRepository } from '../git/api';
import { resolveRepository } from '../git/repositories';
import type { GlobalMessage, MessageOf, RepoMessage, SettingScope } from './messages';
import { AgentStore } from './agent-store';
import { BranchStore } from './branch-store';
import { IconTheme } from './icon-theme';
import { GraphStore } from './graph-store';
import { ModelStore } from './model-store';
import { PrStore } from './pr-store';
import { SplitStore } from './split-store';
import { StashStore } from './stash-store';
import { TagStore } from './tag-store';

/** What the panel is showing and doing. Shared by the state builder and the handlers. */
export class Session {
	root: string | undefined;
	tab = 'commit';
	seq = 0;
	/** The commit box as last shown, to notice edits made elsewhere. */
	lastMessage = '';
	settingScope: SettingScope = 'user';
	readonly pr: PrStore;
	readonly models: ModelStore;
	readonly agents: AgentStore;
	readonly branches: BranchStore;
	readonly stashes: StashStore;
	readonly split: SplitStore;
	readonly graph: GraphStore;
	readonly tags: TagStore;
	readonly icons = new IconTheme();

	constructor(
		readonly context: vscode.ExtensionContext,
		readonly api: GitAPI | undefined,
		/** Asks for a redraw. */
		readonly update: () => void,
	) {
		this.pr = new PrStore(context, api, update);
		this.models = new ModelStore(keys(), update);
		this.agents = new AgentStore(update);
		this.branches = new BranchStore(context, api, update);
		this.stashes = new StashStore(context, api, update);
		this.graph = new GraphStore(api, update);
		this.tags = new TagStore(context, api, update);
		this.split = new SplitStore(context, api, update);
	}

	repo(): GitRepository | undefined {
		if (!this.api) {
			return undefined;
		}
		return this.api.repositories.find(r => r.rootUri.toString() === this.root)
			?? resolveRepository(this.api, undefined);
	}

	/** Something moved in this repository. Nothing is read again before it shows. */
	invalidate(repo: GitRepository): void {
		this.stashes.invalidate(repo);
		this.graph.invalidate(repo);
		this.tags.invalidate(repo);
	}

	requireRepo(root: string | undefined): GitRepository {
		// The message names the repository it was sent for, so a click cannot land
		// on another one that became current in the meantime.
		const repo = this.api?.repositories.find(r => r.rootUri.toString() === root);
		if (!repo) {
			throw new KomitError('That repository is no longer open.');
		}
		return repo;
	}
}

type Result = void | Thenable<unknown>;

export type GlobalHandlers = {
	[T in GlobalMessage['type']]?: (session: Session, message: MessageOf<T>) => Result;
};

export type RepoHandlers = {
	[T in RepoMessage['type']]?: (session: Session, repo: GitRepository, message: MessageOf<T>) => Result;
};
