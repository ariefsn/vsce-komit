import * as vscode from 'vscode';
import { startAgentSupport } from './agent';
import { initErrorOutput, output, showError } from './core/errors';
import { keys } from './core/keys';
import { getGitAPI, type GitAPI } from './git/api';
import { resolveRepository } from './git/repositories';
import { Panel, PANEL_VIEW, PANEL_VIEW_SECONDARY } from './panel/provider';
import { startSharing } from './shared-setup';
import { pickBranch } from './ui/branch';
import { discardChanges } from './ui/discard';
import { abortCurrent, continueCurrent } from './ui/operation';
import { apply, pop, stashWithName } from './ui/stash';
import { fetchBranches, pullBranch, pushBranch } from './ui/sync';
import { commitFromBox, runOnRepository, undoLastCommit } from './ui/commit';
import { configure } from './ui/configure';
import { connectAgents } from './ui/connect-agents';
import { generate } from './ui/generate-commit';
import { generatePr } from './ui/generate-pr';
import { installCommand } from './ui/install-command';
import { editMaxTokens, manageProviders } from './ui/manage';
import { editPrompt } from './ui/prompt-editor';
import { selectModel, selectProvider } from './ui/select';
import { editSignature } from './ui/signature-editor';
import { watchStagedChanges } from './ui/staged-context';

let gitPath: string | undefined;
let gitApi: GitAPI | undefined;

/** The repository the prompt/signature editors should act on. */
function currentRepoRoot(): vscode.Uri | undefined {
	return gitApi ? resolveRepository(gitApi, undefined)?.rootUri : undefined;
}

export async function activate(context: vscode.ExtensionContext) {
	initErrorOutput(context);
	startSharing(context);
	context.subscriptions.push(
		vscode.commands.registerCommand('komit.generate', (arg?: { rootUri?: vscode.Uri }) =>
			generate(context, arg?.rootUri).catch(showError)),
		vscode.commands.registerCommand('komit.regenerate', (arg?: { rootUri?: vscode.Uri }) =>
			generate(context, arg?.rootUri, true).catch(showError)),
		vscode.commands.registerCommand('komit.generatePr', (arg?: { rootUri?: vscode.Uri }) =>
			generatePr(context, arg?.rootUri).catch(showError)),
		vscode.commands.registerCommand('komit.commitAmend', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, (api, repo) => commitFromBox(api, repo, { amend: true })).catch(showError)),
		vscode.commands.registerCommand('komit.commitNoHooks', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, (api, repo) => commitFromBox(api, repo, { noHooks: true })).catch(showError)),
		vscode.commands.registerCommand('komit.commitPush', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, (api, repo) => commitFromBox(api, repo, { push: true })).catch(showError)),
		vscode.commands.registerCommand('komit.push', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, pushBranch).catch(showError)),
		vscode.commands.registerCommand('komit.pull', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, pullBranch).catch(showError)),
		vscode.commands.registerCommand('komit.fetch', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, fetchBranches).catch(showError)),
		vscode.commands.registerCommand('komit.switchBranch', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, pickBranch).catch(showError)),
		vscode.commands.registerCommand('komit.stash', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, stashWithName).catch(showError)),
		vscode.commands.registerCommand('komit.applyStash', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, (api, repo) => apply(api, repo)).catch(showError)),
		vscode.commands.registerCommand('komit.popStash', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, (api, repo) => pop(api, repo)).catch(showError)),
		vscode.commands.registerCommand('komit.discardAll', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, (api, repo) => discardChanges(api, repo, () => true)).catch(showError)),
		vscode.commands.registerCommand('komit.continueOperation', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, continueCurrent).catch(showError)),
		vscode.commands.registerCommand('komit.abortOperation', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, abortCurrent).catch(showError)),
		vscode.commands.registerCommand('komit.showOutput', () => output().show(true)),
		vscode.commands.registerCommand('komit.undoCommit', (arg?: { rootUri?: vscode.Uri }) =>
			runOnRepository(arg?.rootUri, undoLastCommit).catch(showError)),
		vscode.commands.registerCommand('komit.selectProvider', () => selectProvider().catch(showError)),
		vscode.commands.registerCommand('komit.selectModel', () => selectModel().catch(showError)),
		vscode.commands.registerCommand('komit.manageProviders', () =>
			manageProviders(keys()).catch(showError)),
		vscode.commands.registerCommand('komit.editMaxTokens', (id?: unknown) => editMaxTokens(id).catch(showError)),
		vscode.commands.registerCommand('komit.openSettings', () =>
			vscode.commands.executeCommand('workbench.action.openSettings', '@ext:ariefsn.komit')),
		vscode.commands.registerCommand('komit.editPrompt', () =>
			editPrompt(currentRepoRoot()).catch(showError)),
		vscode.commands.registerCommand('komit.editSignature', () =>
			editSignature(gitPath, currentRepoRoot()).catch(showError)),
		vscode.commands.registerCommand('komit.configure', () => configure().catch(showError)),
		vscode.commands.registerCommand('komit.connectAgents', () => connectAgents().catch(showError)),
		vscode.commands.registerCommand('komit.installCommand', () => installCommand().catch(showError)),
		vscode.commands.registerCommand('komit.openPanel', () => vscode.commands.executeCommand(
			`${hasSecondarySidebar() ? PANEL_VIEW_SECONDARY : PANEL_VIEW}.focus`)),
	);
	vscode.commands.executeCommand('setContext', 'komit.noSecondarySidebar', !hasSecondarySidebar());

	const api = await getGitAPI();
	if (api) {
		gitApi = api;
		gitPath = api.git.path;
		watchStagedChanges(api, context.subscriptions);
	}

	const panel = new Panel(context, api);
	context.subscriptions.push(
		panel,
		vscode.commands.registerCommand('komit.refreshPanel', () => panel.refresh().catch(showError)),
		vscode.commands.registerCommand('komit.showPr', async (root?: unknown) => {
			panel.showPr(root);
			await vscode.commands.executeCommand('komit.openPanel');
		}),
		vscode.window.registerWebviewViewProvider(PANEL_VIEW, panel),
		vscode.window.registerWebviewViewProvider(PANEL_VIEW_SECONDARY, panel),
	);

	if (api) {
		await startAgentSupport(context, api);
	}
}

/** Extensions can add tabs to the right-hand side bar from VS Code 1.106 on. */
function hasSecondarySidebar(): boolean {
	const [major, minor] = vscode.version.split('.').map(Number);
	return major > 1 || (major === 1 && minor >= 106);
}

export function deactivate() { }
