import * as vscode from 'vscode';
import type { AgentAction, AgentPermission } from '../../agent/permission';
import { setFileView } from '../file-view';
import type { GlobalHandlers } from '../session';

/** The only commands the webview may run. */
const COMMANDS = new Set(['komit.openSettings', 'workbench.trust.manage', 'git.showOutput', 'komit.showOutput', 'komit.installCommand', 'workbench.action.reloadWindow']);

const ACTIONS: AgentAction[] = ['commit', 'createPr'];
const PERMISSIONS: AgentPermission[] = ['ask', 'allow', 'never'];

export const generalHandlers: GlobalHandlers = {
	tab(session, { value }) {
		session.tab = String(value);
	},

	async refresh(session) {
		session.pr.invalidate();
		await session.repo()?.status();
	},

	reloadPanel: () => vscode.commands.executeCommand('komit.refreshPanel'),

	selectRepo(session, { root }) {
		session.root = session.requireRepo(root).rootUri.toString();
	},

	async command(_session, { value }) {
		if (COMMANDS.has(String(value))) {
			await vscode.commands.executeCommand(value);
		}
	},

	fileView: (_session, { value }) => setFileView(value),

	async agentPermission(_session, { field, value }) {
		if (ACTIONS.includes(field) && PERMISSIONS.includes(value)) {
			await vscode.workspace.getConfiguration('komit')
				.update(`agent.${field}`, value, vscode.ConfigurationTarget.Global);
		}
	},
};
