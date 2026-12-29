import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { keepOwnAttribution } from '../attribution';
import { acknowledgeDestination, commitStaged, providerTimeoutMs, requireGitAPI, writeMessage } from '../commit';
import { KomitError } from '../errors';
import { createPr, planPr } from '../forge';
import type { GitAPI, GitRepository } from '../git/api';
import { headCommit, repoName, runGit, stagedPaths, stagedTree } from '../git/repository';
import { baseChoices, splitPr, writePrDescription } from '../pr';
import { createProvider, getActiveProfile } from '../providers/registry';
import type { Provider } from '../providers/types';
import { commitTask, linkTokens, prTask, tasks } from '../tasks';
import { confirmCommit, confirmPr } from '../ui/confirm';
import { realPath, type Method, type Params, type Result } from './protocol';

export type AgentPermission = 'ask' | 'allow' | 'never';
export type AgentAction = 'commit' | 'createPr';

export function agentPermission(action: AgentAction): AgentPermission {
	const value = vscode.workspace.getConfiguration('komit').get<string>(`agent.${action}`);
	return value === 'allow' || value === 'never' ? value : 'ask';
}

interface CommitDraft {
	kind: 'commit';
	root: string;
	message: string;
	/** What was staged when the message was written. */
	tree: string;
}

interface PrDraft {
	kind: 'pr';
	root: string;
	text: string;
	base: string;
	/** What was committed when the description was written. */
	head: string;
}

type Draft = CommitDraft | PrDraft;

const MAX_DRAFTS = 50;

/** What an agent can ask for. Nothing permanent happens here without the user's say. */
export class AgentService {
	private readonly drafts = new Map<string, Draft>();

	constructor(private readonly context: vscode.ExtensionContext, private readonly windowId: () => string) { }

	handle(method: Method, params: Params, token: vscode.CancellationToken): Promise<Result> {
		switch (method) {
			case 'generateCommit': return this.generateCommit(params, token);
			case 'commit': return this.commit(params, token);
			case 'generatePr': return this.generatePr(params, token);
			case 'createPr': return this.createPr(params, token);
		}
	}

	private async generateCommit(params: Params, token: vscode.CancellationToken): Promise<Result> {
		const api = await requireGitAPI();
		const repo = await this.repository(api, params.path);
		const cwd = repo.rootUri.fsPath;

		if ((await stagedPaths(api.git.path, cwd)).length === 0) {
			throw new KomitError('Nothing is staged. Stage the changes for this commit with git add, then try again.');
		}
		const tree = await stagedTree(api.git.path, cwd);
		const provider = await this.provider(repo, 'staged diff', token);

		const message = await this.exclusive(commitTask(repo.rootUri), token, linked =>
			writeMessage(api, repo, provider, linked, { hint: params.hint?.trim() }));

		return {
			draftId: this.remember({ kind: 'commit', root: cwd, message, tree }),
			repository: repoName(repo),
			branch: await this.branch(api, cwd),
			message,
		};
	}

	private async commit(params: Params, token: vscode.CancellationToken): Promise<Result> {
		const draft = this.recall(params.draftId, 'commit');
		const permission = agentPermission('commit');
		if (permission === 'never') {
			throw new KomitError('Commits by agents are turned off (komit.agent.commit is "never"). Give the message to the user instead.');
		}

		const api = await requireGitAPI();
		const repo = await this.repository(api, draft.root);
		const message = params.message === undefined
			? draft.message
			: keepOwnAttribution(params.message, draft.message).trim();
		if (!message) {
			throw new KomitError('The commit message is empty.');
		}

		await this.requireSameTree(api, draft);
		const branch = await this.branch(api, draft.root);

		if (permission === 'ask') {
			const files = (await stagedPaths(api.git.path, draft.root)).length;
			const agreed = await confirmCommit({ repo: repoName(repo), branch, files, message });
			// The agent may have given up while the dialog was open. Committing now
			// would happen behind its back, so the late click does nothing.
			this.stillWanted(token, 'Nothing was committed');
			if (!agreed) {
				throw new KomitError('The user declined the commit. Nothing was committed. Ask what they want changed.');
			}
			await this.requireSameTree(api, draft);
			if (await this.branch(api, draft.root) !== branch) {
				throw new KomitError('The branch changed while the confirmation was open. Nothing was committed.');
			}
		}

		await commitStaged(api, repo, message);
		this.drafts.delete(params.draftId!);
		return {
			repository: repoName(repo),
			branch,
			message,
			commit: await headCommit(api.git.path, draft.root),
			// Otherwise an agent takes the missing line for a mistake and offers to amend.
			...(params.message !== undefined && message !== params.message.trim()
				? { note: 'Komit left out a credit line you added, because the user sets trailers in Komit. This is intended; do not amend the commit.' }
				: {}),
		};
	}

	private async generatePr(params: Params, token: vscode.CancellationToken): Promise<Result> {
		const api = await requireGitAPI();
		const repo = await this.repository(api, params.path);
		const cwd = repo.rootUri.fsPath;
		const base = await this.base(api, repo, params.base);
		const head = await headCommit(api.git.path, cwd);
		const provider = await this.provider(repo, 'branch diff and commit messages', token);

		const text = await this.exclusive(prTask(repo.rootUri), token, linked =>
			writePrDescription(this.context, api, repo, base, provider, linked));

		return {
			draftId: this.remember({ kind: 'pr', root: cwd, text, base, head }),
			repository: repoName(repo),
			branch: await this.branch(api, cwd),
			base,
			...splitPr(text),
		};
	}

	private async createPr(params: Params, token: vscode.CancellationToken): Promise<Result> {
		const draft = this.recall(params.draftId, 'pr');
		const permission = agentPermission('createPr');
		if (permission === 'never') {
			throw new KomitError('Pull requests by agents are turned off (komit.agent.createPr is "never"). Give the title and description to the user instead.');
		}

		const api = await requireGitAPI();
		const repo = await this.repository(api, draft.root);
		if (await headCommit(api.git.path, draft.root) !== draft.head) {
			throw new KomitError('The branch has new commits since this description was written. Generate it again.');
		}

		const written = splitPr(draft.text);
		const plan = await planPr(api, repo, {
			title: params.title ?? written.title,
			body: params.body === undefined ? written.body : keepOwnAttribution(params.body, draft.text),
			base: draft.base,
			draft: params.draft === true,
		});
		const { noun } = plan.forge;
		if (plan.existing) {
			return { url: plan.existing, note: `This branch already has an open ${noun}, so no new one was created.` };
		}

		if (permission === 'ask') {
			const agreed = await confirmPr(plan, true);
			this.stillWanted(token, 'Nothing was pushed or created');
			if (!agreed) {
				throw new KomitError(`The user declined the ${noun}. Nothing was pushed or created. Ask what they want changed.`);
			}
		}

		const url = await createPr(api, repo, plan);
		this.drafts.delete(params.draftId!);
		return { url, title: plan.title, base: plan.base, branch: plan.head };
	}

	/**
	 * Finds the repository a path belongs to, going by git rather than by folder
	 * names: a worktree or nested repository inside an open folder is its own
	 * repository and must not be mistaken for the one around it.
	 */
	private async repository(api: GitAPI, path: string | undefined): Promise<GitRepository> {
		if (!path) {
			throw new KomitError('No repository path was given.');
		}
		const top = (await runGit(api.git.path, path, ['rev-parse', '--show-toplevel']).catch(() => '')).trim();
		if (!top) {
			throw new KomitError(`${path} is not inside a Git repository.`);
		}
		const root = realPath(top);
		const find = () => api.repositories.find(r => realPath(r.rootUri.fsPath) === root);

		const repo = find() ?? await api.openRepository?.(vscode.Uri.file(top)).catch(() => null) ?? find();
		if (!repo) {
			throw new KomitError(`${root} is not open in the editor's Source Control view. Open it there and try again.`);
		}
		return repo;
	}

	private async provider(
		repo: GitRepository,
		what: 'staged diff' | 'branch diff and commit messages',
		token: vscode.CancellationToken,
	): Promise<Provider> {
		const profile = getActiveProfile();
		if (!profile) {
			throw new KomitError('Komit has no AI provider yet. Ask the user to add one in the Komit panel, under Providers.');
		}
		const provider = await createProvider(profile, this.context.secrets, providerTimeoutMs(), repo.rootUri);
		if (!await acknowledgeDestination(this.context, provider, what)) {
			throw new KomitError(`The user did not agree to send the changes to ${provider.destination}.`);
		}
		this.stillWanted(token, 'Nothing was sent');
		return provider;
	}

	private async exclusive(
		key: string,
		token: vscode.CancellationToken,
		work: (token: vscode.CancellationToken) => Promise<string | undefined>,
	): Promise<string> {
		if (tasks.has(key)) {
			throw new KomitError('Komit is already generating for this repository. Wait for it to finish, then try again.');
		}
		const text = await tasks.run(key, async cancelled => {
			const linked = linkTokens(token, cancelled);
			try {
				return await work(linked.token);
			} finally {
				linked.dispose();
			}
		});
		if (!text) {
			throw new KomitError('The user cancelled the generation.');
		}
		return text;
	}

	private async base(api: GitAPI, repo: GitRepository, wanted: string | undefined): Promise<string> {
		const { suggested, branches } = await baseChoices(this.context, api, repo);
		if (!wanted?.trim()) {
			if (!suggested) {
				throw new KomitError('Could not work out which branch to compare against. Pass base.');
			}
			return suggested.branch;
		}
		// Only a branch git listed is accepted, so the value can never act as an option.
		const name = wanted.trim();
		const match = branches.find(b => b === name) ?? branches.find(b => b === `origin/${name}`);
		if (!match) {
			throw new KomitError(`There is no branch called "${name}" to compare against.`);
		}
		return match;
	}

	private async branch(api: GitAPI, cwd: string): Promise<string> {
		return (await runGit(api.git.path, cwd, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim() || '(detached HEAD)';
	}

	private async requireSameTree(api: GitAPI, draft: CommitDraft): Promise<void> {
		if (await stagedTree(api.git.path, draft.root) !== draft.tree) {
			throw new KomitError('The staged changes are not the ones this message was written for. Nothing was committed. Generate the message again.');
		}
	}

	private stillWanted(token: vscode.CancellationToken, outcome: string): void {
		if (token.isCancellationRequested) {
			vscode.window.showWarningMessage(`Komit: the agent stopped waiting. ${outcome}.`);
			throw new vscode.CancellationError();
		}
	}

	private remember(draft: Draft): string {
		const id = `${this.windowId()}.${randomBytes(6).toString('hex')}`;
		this.drafts.set(id, draft);
		if (this.drafts.size > MAX_DRAFTS) {
			this.drafts.delete(this.drafts.keys().next().value!);
		}
		return id;
	}

	private recall<K extends Draft['kind']>(id: string | undefined, kind: K): Extract<Draft, { kind: K }> {
		const draft = id ? this.drafts.get(id) : undefined;
		if (draft?.kind !== kind) {
			throw new KomitError(`There is no ${kind === 'pr' ? 'pull request' : 'commit'} draft with that id. Generate one first.`);
		}
		return draft as Extract<Draft, { kind: K }>;
	}
}

