import * as vscode from 'vscode';
import { agentPermission } from '../agent/permission';
import { defaultMaxOutputTokens, defaultMessageChars } from '../core/config';
import { keys } from '../core/keys';
import { commitTask, tasks } from '../core/tasks';
import type { GitChange, GitRepository } from '../git/api';
import { currentOperation } from '../git/operation';
import { repoName } from '../git/repositories';
import { unstagedChanges } from '../git/staging';
import { upstreamOf } from '../git/sync';
import { fieldsFor, usesApiKey } from '../providers/fields';
import { getActiveProfile, getProfiles, ownProfile, type ProviderTask } from '../providers/profiles';
import type { ProviderProfile } from '../providers/types';
import { takesModel } from '../providers/cli-model';
import { workOf } from '../ui/busy';
import { describeChanges } from './changes';
import { fileView } from './file-view';
import type { Session } from './session';
import { describeSettings } from './settings-form';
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
		getProfiles().map(p => describeProvider(p, p.id === active?.id, session)));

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
		commit: repo && await describeCommit(repo, session),
		sync: repo && describeSync(repo, session),
		pr: repo && session.pr.describe(repo, session.tab === 'pr'),
		...(session.tab === 'graph' && repo ? { graph: session.graph.describe(repo), tags: session.tags.describe(repo) } : {}),
		providers,
		tasks: { commit: describeTask('commit'), pr: describeTask('pr') },
		defaults: { maxTokens: defaultMaxOutputTokens(), messageChars: defaultMessageChars() },
		presets: session.models.presets(),
		agent: { commit: agentPermission('commit'), createPr: agentPermission('createPr') },
		...(session.tab === 'settings' ? {
			agents: session.agents.describe(true),
			settings: describeSettings(session.settingScope),
			settingScope: session.settingScope,
			hasWorkspace: Boolean(vscode.workspace.workspaceFolders?.length),
		} : {}),
	};
}

/** The provider a task uses, and whether it was chosen for just that. */
function describeTask(task: ProviderTask) {
	const own = ownProfile(task);
	return { provider: (own ?? getActiveProfile())?.id, own: Boolean(own) };
}

async function describeCommit(repo: GitRepository, session: Session) {
	const view = fileView();
	const describe = (changes: GitChange[]) => {
		const files = describeChanges(repo, changes);
		return { files, total: changes.length, tree: view === 'tree' ? buildTree(files) : undefined };
	};
	return {
		view,
		staged: describe(repo.state.indexChanges),
		changes: describe(unstagedChanges(repo)),
		conflicts: describeChanges(repo, repo.state.mergeChanges),
		operation: await currentOperation(session.api!.git.path, repo.rootUri.fsPath).catch(() => undefined),
		stashes: session.stashes.describe(repo),
		split: session.split.describe(repo),
		message: session.lastMessage,
		generating: tasks.has(commitTask(repo.rootUri)),
		committing: workOf(repo) === 'commit',
	};
}

function describeSync(repo: GitRepository, session: Session) {
	const { name = '', ahead = 0, behind = 0 } = repo.state.HEAD ?? {};
	const upstream = upstreamOf(repo);
	return {
		busy: workOf(repo),
		branch: name,
		ahead,
		behind,
		upstream: upstream && `${upstream.remote}/${upstream.name}`,
		/** On a remote under its own name. Following origin/main does not count. */
		published: upstream?.name === name,
		hasRemote: Boolean(repo.state.remotes?.length),
		branches: session.branches.describe(repo),
	};
}

/** A keychain that is slow, or waiting to be unlocked, must not keep the whole panel from showing. */
async function keyState(id: string, session: Session): Promise<'set' | 'not set'> {
	let late = false;
	const asked = keys().has(id).then(has => {
		if (late) {
			session.update();
		}
		return has ? 'set' as const : 'not set' as const;
	});
	let timer: NodeJS.Timeout | undefined;
	const waited = new Promise<'not set'>(resolve => {
		timer = setTimeout(() => {
			late = true;
			resolve('not set');
		}, 1000);
	});
	return Promise.race([asked, waited]).finally(() => clearTimeout(timer));
}

async function describeProvider(p: ProviderProfile, active: boolean, session: Session) {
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
		key: usesApiKey(p.type) ? await keyState(p.id, session) : undefined,
		takesModel: takesModel(p),
		catalogue: session.models.get(p.id),
	};
}
