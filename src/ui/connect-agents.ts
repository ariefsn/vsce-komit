import * as vscode from 'vscode';
import { type AgentStatus, findAgents } from '../agent/connect/agents';
import { agentInstructions } from '../agent/connect/instructions';
import { launcher, NAME, standardEntry } from '../agent/connect/types';
import { KomitError } from '../core/errors';

interface AgentItem extends vscode.QuickPickItem, Partial<AgentStatus> { }

/** Tick to connect, untick to disconnect. Nothing is written before the summary is accepted. */
export async function connectAgents(): Promise<void> {
	const items: AgentItem[] = (await findAgents()).map(a => ({
		label: a.agent.label,
		description: a.connected ? 'connected' : undefined,
		picked: a.connected,
		...a,
	}));
	items.push(
		{ label: '', kind: vscode.QuickPickItemKind.Separator },
		{ label: 'Another agent…', description: 'copy the setup to paste', detail: 'OpenCode, Cline, Windsurf, or anything that speaks MCP or can run a command' },
	);

	const picked = await vscode.window.showQuickPick(items, {
		title: 'Komit: connect AI agents',
		placeHolder: 'Tick an agent to connect it, untick it to disconnect',
		canPickMany: true,
		ignoreFocusOut: true,
	});
	if (!picked) {
		return;
	}

	const changes = items.filter(i => i.agent && picked.includes(i) !== i.connected);
	if (changes.length) {
		await applyChanges(changes as AgentStatus[]);
	}
	if (picked.some(i => !i.agent)) {
		await copySetup();
	}
}

/** Connects what is not connected and the other way round, after showing exactly what that does. */
export async function applyChanges(changes: AgentStatus[]): Promise<void> {
	const lines = changes.map(({ agent, found, connected }) =>
		`${connected ? 'Disconnect' : 'Connect'} ${agent.label}\n${agent.describe(found, !connected)}`);
	const accept = 'Apply';
	const choice = await vscode.window.showWarningMessage(
		'Change the settings of these agents?',
		{ modal: true, detail: lines.join('\n\n') },
		accept,
	);
	if (choice !== accept) {
		return;
	}

	const done: string[] = [];
	const failed: string[] = [];
	const details: string[] = [];
	for (const { agent, found, connected } of changes) {
		try {
			await (connected ? agent.disconnect(found) : agent.connect(found));
			done.push(`${agent.label} ${connected ? 'disconnected' : 'connected'}`);
		} catch (error) {
			failed.push(`${agent.label}: ${(error as Error).message}`);
			details.push((error as KomitError).details ?? '');
		}
	}
	if (done.length) {
		vscode.window.showInformationMessage(`Komit: ${done.join(', ')}. Start a new agent session to pick it up.`);
	}
	if (failed.length) {
		throw new KomitError(`Could not update ${failed.join('; ')}`, [], details.filter(Boolean).join('\n\n') || undefined);
	}
}

async function copySetup(): Promise<void> {
	const picked = await vscode.window.showQuickPick([
		{ label: 'MCP configuration', detail: 'JSON for agents that support MCP servers', id: 'mcp' },
		{ label: 'Command-line instructions', detail: 'For AGENTS.md, CLAUDE.md or a rules file, when the agent has no MCP', id: 'cli' },
	], { title: 'Komit: copy the setup for another agent', ignoreFocusOut: true });
	if (!picked) {
		return;
	}

	await copyAgentSetup(picked.id as 'mcp' | 'cli');
}

export async function copyAgentSetup(kind: 'mcp' | 'cli'): Promise<void> {
	await vscode.env.clipboard.writeText(kind === 'mcp'
		? JSON.stringify({ mcpServers: { [NAME]: standardEntry(launcher()) } }, null, 2)
		: agentInstructions(launcher()));
	vscode.window.showInformationMessage(`Komit: ${kind === 'mcp' ? 'MCP configuration' : 'Command-line instructions'} copied.`);
}
