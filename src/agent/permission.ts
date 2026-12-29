import * as vscode from 'vscode';

export type AgentPermission = 'ask' | 'allow' | 'never';
export type AgentAction = 'commit' | 'createPr';

export function agentPermission(action: AgentAction): AgentPermission {
	const value = vscode.workspace.getConfiguration('komit').get<string>(`agent.${action}`);
	return value === 'allow' || value === 'never' ? value : 'ask';
}
