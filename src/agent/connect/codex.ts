import { homedir } from 'node:os';
import { join } from 'node:path';
import { exe } from './via-cli';

/** Codex gives a tool 60 seconds, which is less than a slow model plus a user reading a dialog. */
export const TOOL_TIMEOUT_SECONDS = 600;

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
export const codexConfig = () => join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml');

export function codexFolders(): string[] {
	const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
	const os = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
	return [join('bin', `${os}-${arch}`, `codex${exe}`)];
}
