import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { codexConfig, codexFolders, TOOL_TIMEOUT_SECONDS, withCodexTimeout } from './codex';
import { editServers, hasServer, readText, writeText } from './files';
import { type Agent, launcher, NAME, standardEntry } from './types';
import { bundledIn, exe, viaCli } from './via-cli';

const claudeConfig = () => join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
const cursorConfig = () => join(homedir(), '.cursor', 'mcp.json');

export const AGENTS: Agent[] = [
	viaCli({
		id: 'claude',
		label: 'Claude Code',
		program: 'claude',
		bundled: () => bundledIn('anthropic.claude-code', [join('resources', 'native-binary', `claude${exe}`)]),
		connected: () => hasServer(claudeConfig()),
		add: ['mcp', 'add', '--scope', 'user', NAME, '--'],
		remove: ['mcp', 'remove', '--scope', 'user', NAME],
	}),
	viaCli({
		id: 'codex',
		label: 'Codex',
		program: 'codex',
		bundled: () => bundledIn('openai.chatgpt', codexFolders()),
		connected: async () => /^\s*\[mcp_servers\.(?:komit|"komit")\]/m.test(await readText(codexConfig())),
		add: ['mcp', 'add', NAME, '--'],
		remove: ['mcp', 'remove', NAME],
		after: async () => {
			const path = codexConfig();
			await writeText(path, withCodexTimeout(await readText(path), TOOL_TIMEOUT_SECONDS));
		},
	}),
	viaCli({
		id: 'gemini',
		label: 'Gemini CLI',
		program: 'gemini',
		connected: () => hasServer(join(homedir(), '.gemini', 'settings.json')),
		add: ['mcp', 'add', '--scope', 'user', NAME],
		remove: ['mcp', 'remove', '--scope', 'user', NAME],
	}),
	{
		id: 'cursor',
		label: 'Cursor',
		find: () => stat(join(homedir(), '.cursor')).then(() => cursorConfig(), () => undefined),
		connected: () => hasServer(cursorConfig()),
		describe: (found, connect) => `${connect ? 'adds "komit" to' : 'removes "komit" from'} ${found}`,
		connect: found => editServers(found, standardEntry(launcher())),
		disconnect: found => editServers(found, undefined),
	},
];

/** An agent that is on this machine. */
export interface AgentStatus {
	agent: Agent;
	/** What find() returned: its program, or the file it keeps its servers in. */
	found: string;
	connected: boolean;
}

export async function findAgents(): Promise<AgentStatus[]> {
	const all = await Promise.all(AGENTS.map(async agent => {
		const found = await agent.find();
		return found ? { agent, found, connected: await agent.connected() } : undefined;
	}));
	return all.filter(a => a !== undefined);
}
