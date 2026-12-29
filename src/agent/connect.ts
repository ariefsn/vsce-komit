import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { KomitError } from '../errors';
import { exec, findBinary, isExecutable } from '../exec';
import { launcherPath } from './launcher';
import { komitHome } from './protocol';

const NAME = 'komit';

/** Codex gives a tool 60 seconds, which is less than a slow model plus a user reading a dialog. */
const TOOL_TIMEOUT_SECONDS = 600;

interface Agent {
	id: string;
	label: string;
	/** Undefined when it is not on this machine. */
	find(): Promise<string | undefined>;
	connected(): Promise<boolean>;
	/** Shown to the user before anything is written. */
	describe(found: string, connect: boolean): string;
	connect(found: string): Promise<void>;
	disconnect(found: string): Promise<void>;
}

const launcher = () => launcherPath(komitHome());

export function standardEntry(command: string) {
	return { command, args: ['mcp'] };
}

/** Adds or removes the komit server in a `{ "mcpServers": … }` file, leaving the rest as it was. */
export function mergeServers(json: string, entry: object | undefined): string {
	const text = json.trim();
	const config: unknown = text ? JSON.parse(text) : {};
	if (!isRecord(config) || (config.mcpServers !== undefined && !isRecord(config.mcpServers))) {
		throw new Error('it does not have the expected structure');
	}
	const servers: Record<string, unknown> = { ...(config.mcpServers as Record<string, unknown> | undefined) };
	if (entry) {
		servers[NAME] = entry;
	} else {
		delete servers[NAME];
	}
	return `${JSON.stringify({ ...config, mcpServers: servers }, null, 2)}\n`;
}

/** Sets the timeout in the table `codex mcp add` has just written. */
export function withCodexTimeout(toml: string, seconds: number): string {
	const lines = toml.split('\n');
	const start = lines.findIndex(l => /^\s*\[mcp_servers\.(?:komit|"komit")\]\s*(?:#.*)?$/.test(l));
	if (start === -1) {
		return toml;
	}
	let end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
	end = end === -1 ? lines.length : end;
	const kept = lines.slice(start + 1, end).filter(l => !/^\s*tool_timeout_sec\s*=/.test(l));
	return [...lines.slice(0, start + 1), `tool_timeout_sec = ${seconds}`, ...kept, ...lines.slice(end)].join('\n');
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const readText = (path: string) => readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
	if (error.code === 'ENOENT') {
		return '';
	}
	throw error;
});

async function writeText(path: string, text: string): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const mode = await stat(path).then(s => s.mode & 0o777, () => 0o600);
	const temporary = `${path}.${process.pid}.tmp`;
	await writeFile(temporary, text, { mode });
	await rename(temporary, path);
}

async function hasServer(path: string): Promise<boolean> {
	try {
		const config: unknown = JSON.parse(await readText(path) || '{}');
		return isRecord(config) && isRecord(config.mcpServers) && NAME in config.mcpServers;
	} catch {
		return false;
	}
}

async function run(command: string, args: string[]): Promise<void> {
	const { code, stdout, stderr } = await exec(command, args, { cwd: homedir(), timeoutMs: 30_000 });
	if (code !== 0) {
		const text = (stderr || stdout).trim();
		throw new KomitError(text.split('\n')[0] || `exit code ${code}`, [], text);
	}
}

/** An agent's editor extension ships its own copy of the CLI, which may be the only one installed. */
async function bundledIn(extensionId: string, candidates: string[]): Promise<string | undefined> {
	const root = vscode.extensions.getExtension(extensionId)?.extensionPath;
	for (const candidate of root ? candidates : []) {
		const path = join(root!, candidate);
		if (await isExecutable(path)) {
			return path;
		}
	}
	return undefined;
}

const claudeConfig = () => join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
const codexConfig = () => join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml');
const cursorConfig = () => join(homedir(), '.cursor', 'mcp.json');
const exe = process.platform === 'win32' ? '.exe' : '';

function codexFolders(): string[] {
	const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
	const os = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
	return [join('bin', `${os}-${arch}`, `codex${exe}`)];
}

/** An agent whose own CLI edits its configuration. */
function viaCli(options: {
	id: string;
	label: string;
	program: string;
	bundled?: () => Promise<string | undefined>;
	connected: () => Promise<boolean>;
	add: string[];
	remove: string[];
	after?: () => Promise<void>;
}): Agent {
	const { program, add, remove } = options;
	return {
		id: options.id,
		label: options.label,
		find: async () => await findBinary(program) ?? await options.bundled?.(),
		connected: options.connected,
		describe: (_found, connect) => `runs: ${program} ${(connect ? [...add, launcher(), 'mcp'] : remove).join(' ')}`,
		connect: async found => {
			// Adding a name that exists is an error, and an old entry may point elsewhere.
			if (await options.connected()) {
				await run(found, remove);
			}
			await run(found, [...add, launcher(), 'mcp']);
			await options.after?.();
		},
		disconnect: found => run(found, remove),
	};
}

const AGENTS: Agent[] = [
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

async function editServers(path: string, entry: object | undefined): Promise<void> {
	let next: string;
	try {
		next = mergeServers(await readText(path), entry);
	} catch (error) {
		throw new KomitError(`${path} was left alone because ${(error as Error).message}`);
	}
	await writeText(path, next);
}

interface AgentItem extends vscode.QuickPickItem {
	agent?: Agent;
	found?: string;
	connected?: boolean;
}

/** Tick to connect, untick to disconnect. Nothing is written before the summary is accepted. */
export async function connectAgents(): Promise<void> {
	const agents = await Promise.all(AGENTS.map(async agent => {
		const found = await agent.find();
		return { agent, found, connected: found ? await agent.connected() : false };
	}));

	const items: AgentItem[] = agents.filter(a => a.found).map(a => ({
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
		await applyChanges(changes);
	}
	if (picked.some(i => !i.agent)) {
		await copySetup();
	}
}

async function applyChanges(changes: AgentItem[]): Promise<void> {
	const lines = changes.map(({ agent, found, connected }) =>
		`${connected ? 'Disconnect' : 'Connect'} ${agent!.label}\n${agent!.describe(found!, !connected)}`);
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
			await (connected ? agent!.disconnect(found!) : agent!.connect(found!));
			done.push(`${agent!.label} ${connected ? 'disconnected' : 'connected'}`);
		} catch (error) {
			failed.push(`${agent!.label}: ${(error as Error).message}`);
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

export function agentInstructions(command: string): string {
	return `## Commits and pull requests

Use Komit for commit messages and pull requests, only when I ask for one:

1. Stage the files for this commit with \`git add\`.
2. Run \`${command} message\`, show me the message, and note the draft id.
3. Run \`${command} commit --id <draft id>\`. I confirm in my editor. If I decline, do not commit another way.

For a pull request, run \`${command} pr\`, show me the text, then \`${command} pr create --id <draft id>\`.
`;
}

async function copySetup(): Promise<void> {
	const picked = await vscode.window.showQuickPick([
		{ label: 'MCP configuration', detail: 'JSON for agents that support MCP servers', id: 'mcp' },
		{ label: 'Command-line instructions', detail: 'For AGENTS.md, CLAUDE.md or a rules file, when the agent has no MCP', id: 'cli' },
	], { title: 'Komit: copy the setup for another agent', ignoreFocusOut: true });
	if (!picked) {
		return;
	}

	await vscode.env.clipboard.writeText(picked.id === 'mcp'
		? JSON.stringify({ mcpServers: { [NAME]: standardEntry(launcher()) } }, null, 2)
		: agentInstructions(launcher()));
	vscode.window.showInformationMessage(`Komit: ${picked.label} copied.`);
}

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
