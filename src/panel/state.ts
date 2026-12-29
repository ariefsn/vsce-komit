import * as vscode from 'vscode';
import { agentPermission } from '../agent/permission';
import { defaultMaxOutputTokens, defaultMessageChars } from '../core/config';
import { commitTask, tasks } from '../core/tasks';
import type { GitChange, GitRepository } from '../git/api';
import { repoName } from '../git/repositories';
import { unstagedChanges } from '../git/staging';
import { fieldsFor, usesApiKey } from '../providers/fields';
import { getActiveProfile, getProfiles, secretKey } from '../providers/profiles';
import type { ProviderProfile } from '../providers/types';
import { describeChanges } from './changes';
import { fileView } from './file-view';
import type { Session } from './session';
import { buildTree } from './tree';

export type PanelState = Awaited<ReturnType<typeof buildState>>;

/** Everything the webview needs to draw itself, from scratch every time. */
export async function buildState(session: Session) {
	const { api } = session;
	const repo = session.repo();
	// Stay on the repository shown, rather than follow the active editor around.
	session.root = repo?.rootUri.toString();
	const active = getActiveProfile();
	const providers = await Promise.all(
		getProfiles().map(p => describeProvider(p, p.id === active?.id, session.context.secrets)));

	session.lastMessage = repo?.inputBox.value ?? '';

	return {
		seq: session.seq,
		trusted: vscode.workspace.isTrusted,
		gitAvailable: Boolean(api),
		repos: (api?.repositories ?? []).map(r => ({
			root: r.rootUri.toString(),
			name: repoName(r),
			branch: r.state.HEAD?.name ?? '',
			count: r.state.indexChanges.length + unstagedChanges(r).length + r.state.mergeChanges.length,
		})),
		root: session.root,
		branch: repo?.state.HEAD?.name ?? '',
		provider: active && { label: active.label, model: active.model ?? (active.type === 'cli' ? 'CLI default' : 'no model') },
		commit: repo && describeCommit(repo, session),
		pr: repo && session.pr.describe(repo, session.tab === 'pr'),
		providers,
		defaults: { maxTokens: defaultMaxOutputTokens(), messageChars: defaultMessageChars() },
		agent: { commit: agentPermission('commit'), createPr: agentPermission('createPr') },
	};
}

function describeCommit(repo: GitRepository, session: Session) {
	const view = fileView();
	const describe = (changes: GitChange[]) => {
		const files = describeChanges(repo, changes);
		return { files, total: changes.length, tree: view === 'tree' ? buildTree(files) : undefined };
	};
	return {
		view,
		staged: describe(repo.state.indexChanges),
		changes: describe(unstagedChanges(repo)),
		conflicts: repo.state.mergeChanges.length,
		message: session.lastMessage,
		generating: tasks.has(commitTask(repo.rootUri)),
		committing: session.committing,
	};
}

async function describeProvider(p: ProviderProfile, active: boolean, secrets: vscode.SecretStorage) {
	return {
		id: p.id,
		label: p.label,
		type: p.type,
		command: p.command,
		active,
		fields: fieldsFor(p.type),
		values: {
			label: p.label,
			model: p.model ?? '',
			baseUrl: p.baseUrl ?? '',
			maxTokens: String(p.maxTokens ?? ''),
			reasoningEffort: p.reasoningEffort ?? '',
			messageChars: String(p.messageChars ?? ''),
		},
		// Whether there is one, never the key itself.
		key: usesApiKey(p.type) ? await secrets.get(secretKey(p.id)) ? 'set' : 'not set' : undefined,
	};
}
