/** Set by agents in the shells they run. */
const AGENT_MARKS = [
	'CLAUDECODE', 'CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'GEMINI_CLI',
	'CURSOR_AGENT', 'OPENCODE', 'CLINE_ACTIVE', 'AMP_CURRENT_THREAD_ID', 'AI_AGENT',
];

export function agentMark(env: NodeJS.ProcessEnv): string | undefined {
	return AGENT_MARKS.find(name => env[name]);
}

/**
 * Whether a person is at the keyboard, who can confirm things right here. This
 * keeps honest agents honest. It is no lock: whoever has a shell can also run
 * git itself.
 */
export function isPerson(): boolean {
	return Boolean(process.stdin.isTTY && process.stderr.isTTY) && !agentMark(process.env);
}

/**
 * For what changes settings and keys. Like a person at the keyboard, except that
 * stdin may be a pipe, which is how a password manager hands over a key.
 */
export function requireOwner(what: string): void {
	const mark = agentMark(process.env);
	if (mark || !process.stderr.isTTY) {
		throw new Error(`${what} is only for you, in a terminal.${mark ? ` This one belongs to an AI agent: ${mark} is set.` : ''}`);
	}
}

/** For a command that only a person may give. */
export function requirePerson(what: string): void {
	if (!isPerson()) {
		const mark = agentMark(process.env);
		throw new Error(`${what} is only for you, in a terminal.${mark ? ` This one belongs to an AI agent: ${mark} is set.` : ''}`);
	}
}
