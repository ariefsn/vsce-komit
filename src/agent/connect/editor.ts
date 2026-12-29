import * as vscode from 'vscode';
import { launcher } from './types';

/** Agent modes built into the editor find the server through this, with no file to edit. */
export function registerWithEditor(version: string): vscode.Disposable | undefined {
	// Newer than the oldest editor Komit supports, so it may not exist.
	const lm = (vscode as { lm?: Partial<typeof vscode.lm> }).lm;
	const Definition = (vscode as { McpStdioServerDefinition?: typeof vscode.McpStdioServerDefinition }).McpStdioServerDefinition;
	if (!lm?.registerMcpServerDefinitionProvider || !Definition) {
		return undefined;
	}
	return lm.registerMcpServerDefinitionProvider('komit.agent', {
		provideMcpServerDefinitions: () => [new Definition('Komit', launcher(), ['mcp'], {}, version)],
	});
}
