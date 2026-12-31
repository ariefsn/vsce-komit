import * as vscode from 'vscode';
import { agentPermission } from '../agent/permission';
import { defaultMaxOutputTokens, defaultMessageChars, workspaceMessageChars } from '../core/config';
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

export const changeCount = (repo: GitRepository) =>
	repo.state.indexChanges.length + unstagedChanges(repo).length + repo.state.mergeChanges.length;

/** Everything the webview needs to draw itself, from scratch every time. */
export async function buildState(session: Session, toWebview: (uri: vscode.Uri) => string) {
	const { api } = session;
	const repo = session.repo();
	// Stay on the repository shown, rather than follow the active editor around.
	session.root = repo?.rootUri.toString();
	const active = getActiveProfile();
	const providers = await Promise.all(
		getProfiles().map(p => describeProvider(p, p.id === active?.id, session)));

	session.lastMessage = repo?.inputBox.value ?? '';

	const commit = repo && await describeCommit(repo, session);
	const graph = session.tab === 'graph' && repo ? session.graph.describe(repo) : undefined;

	return {
		seq: session.seq,
		trusted: vscode.workspace.isTrusted,
		gitAvailable: Boolean(api),
		repos: (api?.repositories ?? []).map(r => ({
			root: r.rootUri.toString(),
			name: repoName(r),
			branch: r.state.HEAD?.name ?? '',
			count: changeCount(r),
		})),
		root: session.root,
		branch: repo?.state.HEAD?.name ?? '',
		commit,
		icons: await session.icons.describe(fileNames(commit, graph), toWebview),
		sync: repo && describeSync(repo, session),
		pr: repo && session.pr.describe(repo, session.tab === 'pr'),
		...(graph && repo ? { graph, tags: session.tags.describe(repo) } : {}),
		providers,
		tasks: { commit: describeTask('commit'), pr: describeTask('pr') },
		defaults: { maxTokens: defaultMaxOutputTokens(), messageChars: defaultMessageChars(repo?.rootUri), workspaceMessageChars: workspaceMessageChars(repo?.rootUri) },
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

/** Every file that can be on screen. */
function fileNames(commit: Awaited<ReturnType<typeof describeCommit>> | undefined, graph: ReturnType<Session['graph']['describe']> | undefined): string[] {
	const { split } = commit ?? {};
	return [
		...commit ? [commit.staged.files, commit.changes.files, commit.conflicts, ...commit.stashes.list.map(s => s.files?.files ?? [])] : [],
		...split?.plan ? [split.plan.left.files, ...split.plan.commits.map(c => c.files)] : [],
		graph?.open?.files ?? [],
	].flat().map(f => f.name);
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
			extraBody: p.extraBody ? JSON.stringify(p.extraBody) : '',
			messageChars: String(p.messageChars ?? ''),
		},
		// Whether there is one, never the key itself.
		key: usesApiKey(p.type) ? await keyState(p.id, session) : undefined,
		takesModel: takesModel(p),
		catalogue: session.models.get(p.id),
	};
}
