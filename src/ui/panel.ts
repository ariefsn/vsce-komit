import { randomBytes } from 'node:crypto';
import { basename, dirname, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { contains } from '../agent/protocol';
import { agentPermission, type AgentAction } from '../agent/service';
import { acknowledgeDestination, commitStaged, generate, gitError, offerToStageAll, providerTimeoutMs } from '../commit';
import { defaultMaxOutputTokens, defaultMessageChars } from '../config';
import { KomitError, showError } from '../errors';
import { createPr, detectForge, planPr, type Forge } from '../forge';
import { GitStatus, type GitAPI, type GitChange, type GitRepository } from '../git/api';
import { hasStagedChanges, repoName, resolveRepository, unstagedChanges } from '../git/repository';
import { baseChoices, joinPr, splitPr, writePrDescription } from '../pr';
import { fieldsFor, usesApiKey, withField, type ProfileField } from '../providers/fields';
import { createProvider, getActiveProfile, getProfiles, secretKey, updateProfile } from '../providers/registry';
import type { ProviderProfile } from '../providers/types';
import { commitTask, prTask, tasks } from '../tasks';
import { confirmPr } from './confirm';
import { activateProfile, changeApiKey, changeModel, deleteWithConfirm } from './manage';
import { runSetup } from './setup';
import { buildTree } from './tree';

export const PANEL_VIEW = 'komit.panel';
export const PANEL_VIEW_SECONDARY = 'komit.panelSecondary';

/** More rows than this only slow the panel down; Source Control still lists everything. */
const MAX_FILES = 300;

interface PrState {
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

/** A message from the webview. Everything in it is checked before use. */
interface Message {
	type: string;
	root?: string;
	path?: string;
	folder?: string;
	staged?: boolean;
	value?: string;
	id?: string;
	field?: string;
	action?: string;
	seq?: number;
	title?: string;
	body?: string;
	draft?: boolean;
}

const COMMANDS = new Set([
	'komit.selectProvider', 'komit.selectModel', 'komit.editPrompt', 'komit.editSignature',
	'komit.configure', 'komit.openSettings', 'komit.connectAgents', 'workbench.trust.manage',
]);

/** The Komit tab. One instance serves both possible locations; only one of them is ever shown. */
export class Panel implements vscode.WebviewViewProvider, vscode.Disposable {
	private view: vscode.WebviewView | undefined;
	private readonly disposables: vscode.Disposable[] = [];
	private readonly repoListeners = new Map<string, vscode.Disposable>();
	private readonly prStates = new Map<string, PrState>();
	private readonly prInfo = new Map<string, PrInfo>();
	private readonly loading = new Set<string>();
	private root: string | undefined;
	private tab = 'commit';
	private seq = 0;
	private lastMessage = '';
	private timer: NodeJS.Timeout | undefined;
	private committing = false;
	private creating = false;

	constructor(private readonly context: vscode.ExtensionContext, private readonly api: GitAPI | undefined) {
		const update = () => this.update();
		this.disposables.push(
			tasks.onDidChange(update),
			context.secrets.onDidChange(update),
			vscode.workspace.onDidChangeConfiguration(e => {
				if (e.affectsConfiguration('komit')) {
					// komit.baseBranch may have changed the suggestion.
					this.prInfo.clear();
					update();
				}
			}),
			vscode.workspace.onDidGrantWorkspaceTrust(update),
			// The commit box has no change event, so what is typed there is picked up by looking.
			new vscode.Disposable(() => clearInterval(poll)),
		);
		const poll = setInterval(() => {
			if (this.view?.visible && this.repo()?.inputBox.value !== this.lastMessage) {
				update();
			}
		}, 700);

		if (api) {
			api.repositories.forEach(r => this.watch(r));
			this.disposables.push(
				api.onDidOpenRepository(r => {
					this.watch(r);
					update();
				}),
				api.onDidCloseRepository(r => {
					this.repoListeners.get(r.rootUri.toString())?.dispose();
					this.repoListeners.delete(r.rootUri.toString());
					update();
				}),
			);
		}
	}

	private watch(repo: GitRepository): void {
		const key = repo.rootUri.toString();
		this.repoListeners.get(key)?.dispose();
		this.repoListeners.set(key, repo.state.onDidChange(() => this.update()));
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
		view.webview.options = { enableScripts: true, localResourceRoots: [media] };
		view.webview.html = this.html(view.webview, media);
		view.webview.onDidReceiveMessage((message: Message) => {
			// Not awaited: showError only settles once its notification is dismissed.
			this.receive(message).catch(error => { void showError(error); }).finally(() => this.update());
		});
		view.onDidChangeVisibility(() => this.update());
		view.onDidDispose(() => {
			if (this.view === view) {
				this.view = undefined;
			}
		});
	}

	private html(webview: vscode.Webview, media: vscode.Uri): string {
		const nonce = randomBytes(16).toString('hex');
		const uri = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri('panel.css')}">
<title>Komit</title>
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${uri('panel.js')}"></script>
</body>
</html>`;
	}

	/** Bursts of git events end in one redraw. */
	private update(): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.post().catch(showError);
		}, 60);
	}

	private async post(): Promise<void> {
		const view = this.view;
		if (!view?.visible) {
			return;
		}
		const state = await this.state();
		await view.webview.postMessage({ type: 'state', state });
	}

	private repo(): GitRepository | undefined {
		if (!this.api) {
			return undefined;
		}
		return this.api.repositories.find(r => r.rootUri.toString() === this.root)
			?? resolveRepository(this.api, undefined);
	}

	private requireRepo(root: string | undefined): GitRepository {
		// The message names the repository it was sent for, so a click cannot land
		// on another one that became current in the meantime.
		const repo = this.api?.repositories.find(r => r.rootUri.toString() === root);
		if (!repo) {
			throw new KomitError('That repository is no longer open.');
		}
		return repo;
	}

	private prState(repo: GitRepository): PrState {
		// Per branch, so switching branches never offers another branch's text.
		const key = `${repo.rootUri.toString()}#${repo.state.HEAD?.name ?? ''}`;
		let state = this.prStates.get(key);
		if (!state) {
			state = { title: '', body: '', draft: false };
			this.prStates.set(key, state);
		}
		return state;
	}

	private async state() {
		const repo = this.repo();
		// Stay on the repository shown, rather than follow the active editor around.
		this.root = repo?.rootUri.toString();
		const active = getActiveProfile();

		const providers = await Promise.all(getProfiles().map(async p => ({
			id: p.id,
			label: p.label,
			type: p.type,
			command: p.command,
			active: p.id === active?.id,
			fields: fieldsFor(p.type),
			values: {
				label: p.label,
				model: p.model ?? '',
				baseUrl: p.baseUrl ?? '',
				maxTokens: String(p.maxTokens ?? ''),
				reasoningEffort: p.reasoningEffort ?? '',
				messageChars: String(p.messageChars ?? ''),
			},
			key: usesApiKey(p.type) ? await this.context.secrets.get(secretKey(p.id)) ? 'set' : 'not set' : undefined,
		})));

		const view = fileView();
		const describe = (changes: GitChange[]) => {
			const files = describeChanges(repo!, changes);
			return { files, total: changes.length, tree: view === 'tree' ? buildTree(files) : undefined };
		};

		const message = repo?.inputBox.value ?? '';
		this.lastMessage = message;

		return {
			seq: this.seq,
			trusted: vscode.workspace.isTrusted,
			gitAvailable: Boolean(this.api),
			repos: (this.api?.repositories ?? []).map(r => ({
				root: r.rootUri.toString(),
				name: repoName(r),
				branch: r.state.HEAD?.name ?? '',
				count: r.state.indexChanges.length + unstagedChanges(r).length + r.state.mergeChanges.length,
			})),
			root: this.root,
			branch: repo?.state.HEAD?.name ?? '',
			provider: active && { label: active.label, model: active.model ?? (active.type === 'cli' ? 'CLI default' : 'no model') },
			commit: repo && {
				view,
				staged: describe(repo.state.indexChanges),
				changes: describe(unstagedChanges(repo)),
				conflicts: repo.state.mergeChanges.length,
				message,
				generating: tasks.has(commitTask(repo.rootUri)),
				committing: this.committing,
			},
			pr: repo && this.describePr(repo),
			providers,
			defaults: { maxTokens: defaultMaxOutputTokens(), messageChars: defaultMessageChars() },
			agent: { commit: agentPermission('commit'), createPr: agentPermission('createPr') },
		};
	}

	private describePr(repo: GitRepository) {
		const state = this.prState(repo);
		const info = this.prInfo.get(repo.rootUri.toString());
		const current = info?.key === infoKey(repo) ? info : undefined;
		if (!current && this.tab === 'pr') {
			this.loadPrInfo(repo);
		}
		// The previous answer stays up while a new one loads, so the form does not jump.
		const shown = current ?? info;
		const base = state.base && shown?.bases.includes(state.base) ? state.base : shown?.suggested;
		return {
			loading: !shown,
			bases: shown?.bases ?? [],
			base: base ?? '',
			title: state.title,
			body: state.body,
			draft: state.draft,
			url: state.url,
			noun: shown?.forge?.noun ?? 'PR',
			target: shown?.forge?.location && `${shown.forge.location.host}/${shown.forge.location.path}`,
			canCreate: Boolean(shown?.forge?.cli),
			reason: shown?.forge?.reason,
			generating: tasks.has(prTask(repo.rootUri)),
			creating: this.creating,
		};
	}

	/** Runs git and the gh/glab login check, so it is only done for the PR tab and only when something moved. */
	private loadPrInfo(repo: GitRepository): void {
		const root = repo.rootUri.toString();
		if (this.loading.has(root)) {
			return;
		}
		this.loading.add(root);
		const key = infoKey(repo);
		Promise.all([baseChoices(this.context, this.api!, repo), detectForge(this.api!, repo)]).then(
			([{ suggested, branches }, forge]) => {
				const bases = suggested && !branches.includes(suggested.branch) ? [suggested.branch, ...branches] : branches;
				this.prInfo.set(root, { key, bases, suggested: suggested?.branch, forge });
			},
			error => {
				this.prInfo.set(root, { key, bases: [], forge: { noun: 'PR', reason: (error as Error).message } });
			},
		).finally(() => {
			this.loading.delete(root);
			this.update();
		});
	}

	private async receive(message: Message): Promise<void> {
		if (typeof message.seq === 'number') {
			this.seq = message.seq;
		}

		switch (message.type) {
			case 'ready':
				return;
			case 'tab':
				this.tab = String(message.value);
				return;
			case 'refresh': {
				this.prInfo.clear();
				await this.repo()?.status();
				return;
			}
			case 'selectRepo':
				this.root = this.requireRepo(message.root).rootUri.toString();
				return;
			case 'command':
				if (COMMANDS.has(String(message.value))) {
					await vscode.commands.executeCommand(String(message.value));
				}
				return;
			case 'fileView':
				return setFileView(message.value);
			case 'agentPermission':
				return setAgentPermission(message.field, message.value);
			case 'addProvider':
				await runSetup(this.context.secrets);
				return;
			case 'provider':
				return this.provider(message);
		}

		const repo = this.requireRepo(message.root);
		switch (message.type) {
			case 'message':
				repo.inputBox.value = String(message.value ?? '');
				this.lastMessage = repo.inputBox.value;
				return;
			case 'stage':
				return this.stage(repo, message);
			case 'unstage':
				return this.unstage(repo, message);
			case 'open':
				return openChange(this.api!, repo, message);
			case 'generate':
				return generate(this.context, repo.rootUri);
			case 'regenerate':
				return generate(this.context, repo.rootUri, true);
			case 'cancel':
				return tasks.cancel(commitTask(repo.rootUri));
			case 'commit':
				return this.commit(repo);
			case 'base':
				this.prState(repo).base = String(message.value);
				return;
			case 'prText': {
				const state = this.prState(repo);
				state.title = String(message.title ?? '');
				state.body = String(message.body ?? '');
				state.draft = message.draft === true;
				return;
			}
			case 'generatePr':
				return this.generatePr(repo);
			case 'cancelPr':
				return tasks.cancel(prTask(repo.rootUri));
			case 'copyTitle':
				await vscode.env.clipboard.writeText(this.prState(repo).title);
				vscode.window.setStatusBarMessage('Komit: title copied', 2500);
				return;
			case 'copyBody':
				await vscode.env.clipboard.writeText(this.prState(repo).body);
				vscode.window.setStatusBarMessage('Komit: description copied', 2500);
				return;
			case 'openPr': {
				const document = await vscode.workspace.openTextDocument({ content: joinPr(this.prState(repo)), language: 'markdown' });
				await vscode.window.showTextDocument(document, { preview: false });
				return;
			}
			case 'createPr':
				return this.createPr(repo);
			case 'openUrl': {
				const url = this.prState(repo).url;
				if (url) {
					await vscode.env.openExternal(vscode.Uri.parse(url));
				}
				return;
			}
		}
	}

	private async stage(repo: GitRepository, message: Message): Promise<void> {
		// Paths are looked up among the known changes, never taken as given.
		const paths = unstagedChanges(repo).map(c => c.uri.fsPath).filter(selects(repo, message));
		if (paths.length) {
			await repo.add(paths);
		}
	}

	private async unstage(repo: GitRepository, message: Message): Promise<void> {
		const selected = selects(repo, message);
		const changes = repo.state.indexChanges.filter(c => selected(c.uri.fsPath));
		// Both halves of a rename are staged, so both have to come out.
		const paths = [...new Set(changes.flatMap(c => [c.uri.fsPath, (c.originalUri ?? c.uri).fsPath]))];
		if (paths.length) {
			await repo.revert(paths);
		}
	}

	private async commit(repo: GitRepository): Promise<void> {
		if (this.committing) {
			return;
		}
		const message = repo.inputBox.value;
		if (!message.trim()) {
			throw new KomitError('Write or generate a message first.');
		}
		if (!hasStagedChanges(repo) && !await offerToStageAll(repo)) {
			return;
		}
		this.committing = true;
		this.update();
		try {
			await commitStaged(this.api!, repo, message);
			vscode.window.setStatusBarMessage(`Komit: committed to ${repo.state.HEAD?.name ?? repoName(repo)}`, 4000);
		} finally {
			this.committing = false;
		}
	}

	private async generatePr(repo: GitRepository): Promise<void> {
		const base = this.describePr(repo).base;
		if (!base) {
			throw new KomitError('Pick the branch to compare against first.');
		}
		const profile = getActiveProfile() ?? await runSetup(this.context.secrets);
		if (!profile) {
			return;
		}
		const provider = await createProvider(profile, this.context.secrets, providerTimeoutMs(), repo.rootUri);
		if (!await acknowledgeDestination(this.context, provider, 'branch diff and commit messages')) {
			return;
		}

		const state = this.prState(repo);
		const text = await tasks.run(prTask(repo.rootUri), token =>
			writePrDescription(this.context, this.api!, repo, base, provider, token));
		if (text) {
			Object.assign(state, splitPr(text), { base, url: undefined });
		}
	}

	private async createPr(repo: GitRepository): Promise<void> {
		if (this.creating) {
			return;
		}
		const state = this.prState(repo);
		this.creating = true;
		this.update();
		try {
			const plan = await planPr(this.api!, repo, {
				title: state.title,
				body: state.body,
				base: this.describePr(repo).base,
				draft: state.draft,
			});
			if (plan.existing) {
				state.url = plan.existing;
				vscode.window.showInformationMessage(`Komit: this branch already has an open ${plan.forge.noun}.`);
				return;
			}
			if (!await confirmPr(plan, false)) {
				return;
			}
			state.url = await createPr(this.api!, repo, plan);
			vscode.window.showInformationMessage(`Komit: ${plan.forge.noun} created.`, 'Open in Browser').then(choice => {
				if (choice && state.url) {
					vscode.env.openExternal(vscode.Uri.parse(state.url));
				}
			});
		} finally {
			this.creating = false;
		}
	}

	private async provider(message: Message): Promise<void> {
		const profile = getProfiles().find(p => p.id === message.id);
		if (!profile) {
			throw new KomitError('That provider no longer exists.');
		}
		switch (message.action) {
			case 'activate':
				return activateProfile(profile);
			case 'delete':
				await deleteWithConfirm(profile, this.context.secrets);
				return;
			case 'apiKey':
				return changeApiKey(profile, this.context.secrets);
			case 'model':
				return changeModel(profile, this.context.secrets);
			case 'field':
				return saveField(profile, message.field as ProfileField, String(message.value ?? ''));
		}
	}

	dispose(): void {
		clearTimeout(this.timer);
		this.disposables.forEach(d => d.dispose());
		this.repoListeners.forEach(d => d.dispose());
	}
}

/** One file, everything in a folder, or, with neither named, everything. */
function selects(repo: GitRepository, { path, folder }: Message): (path: string) => boolean {
	if (path) {
		return candidate => candidate === path;
	}
	if (folder) {
		const root = join(repo.rootUri.fsPath, folder);
		return candidate => contains(root, candidate);
	}
	return () => true;
}

type FileView = 'tree' | 'list';

function fileView(): FileView {
	return vscode.workspace.getConfiguration('komit').get<string>('panel.fileView') === 'list' ? 'list' : 'tree';
}

async function setFileView(value: string | undefined): Promise<void> {
	if (value !== 'tree' && value !== 'list') {
		return;
	}
	const config = vscode.workspace.getConfiguration('komit');
	// A workspace value hides the user one, so changing only the latter would do nothing.
	const target = config.inspect('panel.fileView')?.workspaceValue === undefined
		? vscode.ConfigurationTarget.Global
		: vscode.ConfigurationTarget.Workspace;
	await config.update('panel.fileView', value, target);
}

function infoKey(repo: GitRepository): string {
	return `${repo.state.HEAD?.name ?? ''}@${repo.state.HEAD?.commit ?? ''}`;
}

async function saveField(profile: ProviderProfile, field: ProfileField, value: string): Promise<void> {
	let next: ProviderProfile;
	try {
		next = withField(profile, field, value);
	} catch (error) {
		throw new KomitError((error as Error).message);
	}
	await updateProfile(next);
}

async function setAgentPermission(action: string | undefined, value: string | undefined): Promise<void> {
	const actions: AgentAction[] = ['commit', 'createPr'];
	if (!actions.includes(action as AgentAction) || !['ask', 'allow', 'never'].includes(value ?? '')) {
		return;
	}
	await vscode.workspace.getConfiguration('komit')
		.update(`agent.${action}`, value, vscode.ConfigurationTarget.Global);
}

const LETTERS: Partial<Record<GitStatus, [string, string]>> = {
	[GitStatus.IndexModified]: ['M', 'Modified'],
	[GitStatus.IndexAdded]: ['A', 'Added'],
	[GitStatus.IndexDeleted]: ['D', 'Deleted'],
	[GitStatus.IndexRenamed]: ['R', 'Renamed'],
	[GitStatus.IndexCopied]: ['C', 'Copied'],
	[GitStatus.Modified]: ['M', 'Modified'],
	[GitStatus.Deleted]: ['D', 'Deleted'],
	[GitStatus.Untracked]: ['U', 'Untracked'],
	[GitStatus.IntentToAdd]: ['A', 'Added'],
	[GitStatus.IntentToRename]: ['R', 'Renamed'],
	[GitStatus.TypeChanged]: ['T', 'Type changed'],
};

function describeChanges(repo: GitRepository, changes: GitChange[]) {
	return changes.slice(0, MAX_FILES).map(change => {
		const path = change.uri.fsPath;
		const folder = dirname(relative(repo.rootUri.fsPath, path));
		const [letter, status] = LETTERS[change.status] ?? ['M', 'Changed'];
		return { path, name: basename(path), folder: folder === '.' ? '' : folder.split(sep).join('/'), letter, status };
	});
}

/** Shows a change the way Source Control does: against HEAD when staged, against the index when not. */
async function openChange(api: GitAPI, repo: GitRepository, message: Message): Promise<void> {
	const list = message.staged ? repo.state.indexChanges : unstagedChanges(repo);
	const change = list.find(c => c.uri.fsPath === message.path);
	if (!change) {
		return;
	}
	const { uri, status } = change;
	const before = api.toGitUri(change.originalUri ?? uri, message.staged ? 'HEAD' : '~');
	const after = message.staged ? api.toGitUri(uri, '') : uri;
	const options: vscode.TextDocumentShowOptions = { preview: true };

	try {
		switch (status) {
			case GitStatus.IndexDeleted:
			case GitStatus.Deleted:
				await vscode.commands.executeCommand('vscode.open', before, options, `${basename(uri.fsPath)} (Deleted)`);
				return;
			case GitStatus.IndexAdded:
			case GitStatus.Untracked:
			case GitStatus.IntentToAdd:
				await vscode.commands.executeCommand('vscode.open', after, options);
				return;
			default:
				await vscode.commands.executeCommand('vscode.diff', before, after,
					`${basename(uri.fsPath)} (${message.staged ? 'Index' : 'Working Tree'})`, options);
		}
	} catch (error) {
		throw gitError('Could not open the change', error);
	}
}
