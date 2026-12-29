import type * as vscode from 'vscode';
import { prTask, tasks } from '../core/tasks';
import { detectForge } from '../forge/detect';
import type { Forge } from '../forge/types';
import { baseChoices } from '../generate/base-branch';
import type { GitAPI, GitRepository } from '../git/api';

export interface PrDraft {
	base?: string;
	title: string;
	body: string;
	draft: boolean;
	url?: string;
}

interface PrInfo {
	/** HEAD and branch these were worked out for. */
	key: string;
	bases: string[];
	suggested?: string;
	forge?: Forge;
}

/** The text being written for each branch, and what its remote allows. */
export class PrStore {
	creating = false;
	private readonly drafts = new Map<string, PrDraft>();
	private readonly info = new Map<string, PrInfo>();
	private readonly loading = new Set<string>();

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly api: GitAPI | undefined,
		private readonly update: () => void,
	) { }

	draft(repo: GitRepository): PrDraft {
		// Per branch, so switching branches never offers another branch's text.
		const key = `${repo.rootUri.toString()}#${repo.state.HEAD?.name ?? ''}`;
		let draft = this.drafts.get(key);
		if (!draft) {
			draft = { title: '', body: '', draft: false };
			this.drafts.set(key, draft);
		}
		return draft;
	}

	/** Forgets branches and login state, so they are looked up again. */
	invalidate(): void {
		this.info.clear();
	}

	describe(repo: GitRepository, visible: boolean) {
		const draft = this.draft(repo);
		const info = this.info.get(repo.rootUri.toString());
		const current = info?.key === infoKey(repo) ? info : undefined;
		if (!current && visible) {
			this.load(repo);
		}
		// The previous answer stays up while a new one loads, so the form does not jump.
		const shown = current ?? info;
		const base = draft.base && shown?.bases.includes(draft.base) ? draft.base : shown?.suggested;
		return {
			loading: !shown,
			bases: shown?.bases ?? [],
			base: base ?? '',
			title: draft.title,
			body: draft.body,
			draft: draft.draft,
			url: draft.url,
			noun: shown?.forge?.noun ?? 'PR',
			target: shown?.forge?.location && `${shown.forge.location.host}/${shown.forge.location.path}`,
			canCreate: Boolean(shown?.forge?.cli),
			reason: shown?.forge?.reason,
			generating: tasks.has(prTask(repo.rootUri)),
			creating: this.creating,
		};
	}

	/** Runs git and the gh/glab login check, so it is only done for the PR tab and only when something moved. */
	private load(repo: GitRepository): void {
		const root = repo.rootUri.toString();
		if (this.loading.has(root)) {
			return;
		}
		this.loading.add(root);
		const key = infoKey(repo);
		Promise.all([baseChoices(this.context, this.api!, repo), detectForge(this.api!, repo)]).then(
			([{ suggested, branches }, forge]) => {
				const bases = suggested && !branches.includes(suggested.branch) ? [suggested.branch, ...branches] : branches;
				this.info.set(root, { key, bases, suggested: suggested?.branch, forge });
			},
			error => {
				this.info.set(root, { key, bases: [], forge: { noun: 'PR', reason: (error as Error).message } });
			},
		).finally(() => {
			this.loading.delete(root);
			this.update();
		});
	}
}

function infoKey(repo: GitRepository): string {
	return `${repo.state.HEAD?.name ?? ''}@${repo.state.HEAD?.commit ?? ''}`;
}
