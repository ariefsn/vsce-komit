import * as vscode from 'vscode';
import { output } from '../core/errors';
import { komitHome } from '../core/paths';
import type { GitAPI } from '../git/api';
import { Bridge } from './bridge';
import { registerWithEditor } from './connect/editor';
import { installLauncher } from './launcher';
import { AgentService } from './service';

/** Makes this window reachable for agents. Never blocks the rest of Komit when it fails. */
export async function startAgentSupport(context: vscode.ExtensionContext, api: GitAPI): Promise<void> {
	// An agent's request runs providers and git, which an untrusted folder must not trigger.
	if (!vscode.workspace.isTrusted) {
		context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => startAgentSupport(context, api)));
		return;
	}

	const home = komitHome();
	try {
		installLauncher(home, vscode.Uri.joinPath(context.extensionUri, 'dist', 'agent.js').fsPath);

		const service: AgentService = new AgentService(context, () => bridge.id);
		const bridge: Bridge = new Bridge(home, (method, params, token) => service.handle(method, params, token));
		await bridge.start();
		context.subscriptions.push(bridge);

		const publishRoots = () => bridge.setRoots([
			...(vscode.workspace.workspaceFolders ?? []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath),
			...api.repositories.map(r => r.rootUri.fsPath),
		]);
		context.subscriptions.push(
			api.onDidOpenRepository(publishRoots),
			api.onDidCloseRepository(publishRoots),
			vscode.workspace.onDidChangeWorkspaceFolders(publishRoots),
			vscode.window.onDidChangeWindowState(state => {
				if (state.focused) {
					bridge.focused();
				}
			}),
		);
		publishRoots();

		const registration = registerWithEditor(String(context.extension.packageJSON.version));
		if (registration) {
			context.subscriptions.push(registration);
		}
	} catch (error) {
		output().error(`AI agents cannot reach Komit: ${(error as Error).message}`);
	}
}
