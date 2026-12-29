import * as vscode from 'vscode';
import { startAgentSupport } from './agent';
import { connectAgents } from './agent/connect';
import { generate } from './commit';
import { initErrorOutput, showError } from './errors';
import { getGitAPI, type GitAPI, type GitRepository } from './git/api';
import { hasStagedChanges, resolveRepository } from './git/repository';
import { generatePr } from './pr';
import { getActiveProfile } from './providers/registry';
import { configure } from './ui/configure';
import { activateProfile, manageProviders } from './ui/manage';
import { Panel, PANEL_VIEW, PANEL_VIEW_SECONDARY } from './ui/panel';
import { pickModel, pickProvider, setModel } from './ui/pickers';
import { editPrompt, editSignature } from './ui/prompt-editor';
import { runSetup } from './ui/setup';

const STAGED_CONTEXT_KEY = 'komit.hasStagedChanges';

let gitPath: string | undefined;
let gitApi: GitAPI | undefined;

/** The repository the prompt/signature editors should act on. */
function currentRepoRoot(): vscode.Uri | undefined {
	return gitApi ? resolveRepository(gitApi, undefined)?.rootUri : undefined;
}

export async function activate(context: vscode.ExtensionContext) {
	initErrorOutput(context);
	context.subscriptions.push(
		vscode.commands.registerCommand('komit.generate', (arg?: { rootUri?: vscode.Uri }) =>
			generate(context, arg?.rootUri).catch(showError)),
		vscode.commands.registerCommand('komit.regenerate', (arg?: { rootUri?: vscode.Uri }) =>
			generate(context, arg?.rootUri, true).catch(showError)),
		vscode.commands.registerCommand('komit.generatePr', (arg?: { rootUri?: vscode.Uri }) =>
			generatePr(context, arg?.rootUri).catch(showError)),
		vscode.commands.registerCommand('komit.selectProvider', () => selectProvider(context).catch(showError)),
		vscode.commands.registerCommand('komit.selectModel', () => selectModel(context).catch(showError)),
		vscode.commands.registerCommand('komit.manageProviders', () =>
			manageProviders(context.secrets).catch(showError)),
		vscode.commands.registerCommand('komit.openSettings', () =>
			vscode.commands.executeCommand('workbench.action.openSettings', '@ext:ariefsn.komit')),
		vscode.commands.registerCommand('komit.editPrompt', () =>
			editPrompt(currentRepoRoot()).catch(showError)),
		vscode.commands.registerCommand('komit.editSignature', () =>
			editSignature(gitPath, currentRepoRoot()).catch(showError)),
		vscode.commands.registerCommand('komit.configure', () => configure().catch(showError)),
		vscode.commands.registerCommand('komit.connectAgents', () => connectAgents().catch(showError)),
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

async function selectProvider(context: vscode.ExtensionContext): Promise<void> {
	const active = getActiveProfile();
	const picked = await pickProvider(active?.id);
	if (!picked) {
		return;
	}

	if (picked === 'add-new') {
		await runSetup(context.secrets);
		return;
	}

	if (picked === 'manage') {
		await manageProviders(context.secrets);
		return;
	}

	await activateProfile(picked);
}

async function selectModel(context: vscode.ExtensionContext): Promise<void> {
	const profile = getActiveProfile() ?? await runSetup(context.secrets);
	if (!profile) {
		return;
	}

	const model = await pickModel(profile, context.secrets);
	if (model) {
		await setModel(profile, model);
		vscode.window.showInformationMessage(`Komit: ${profile.label} now uses ${model}.`);
	}
}

/**
 * Drives the enablement context key. Keys are window-global with no per-input-box
 * scoping, so this is true when ANY repository has staged changes; FR-2's
 * confirmation is the per-repository backstop.
 */
function watchStagedChanges(api: GitAPI, subscriptions: vscode.Disposable[]): void {
	const perRepo = new Map<string, vscode.Disposable>();

	const refresh = () => {
		const anyStaged = api.repositories.some(hasStagedChanges);
		vscode.commands.executeCommand('setContext', STAGED_CONTEXT_KEY, anyStaged);
	};

	const attach = (repo: GitRepository) => {
		perRepo.get(repo.rootUri.toString())?.dispose();
		perRepo.set(repo.rootUri.toString(), repo.state.onDidChange(refresh));
		refresh();
	};

	api.repositories.forEach(attach);
	subscriptions.push(
		api.onDidOpenRepository(attach),
		api.onDidCloseRepository(repo => {
			perRepo.get(repo.rootUri.toString())?.dispose();
			perRepo.delete(repo.rootUri.toString());
			refresh();
		}),
		new vscode.Disposable(() => perRepo.forEach(d => d.dispose())),
	);

	refresh();
}
