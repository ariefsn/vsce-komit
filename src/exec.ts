import { spawn } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

export interface ExecResult {
	code: number;
	stdout: string;
	stderr: string;
}

/** Runs a program without a shell and always resolves; -1 means it did not start or timed out. */
export function exec(
	command: string,
	args: string[],
	options: { cwd?: string; input?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<ExecResult> {
	return new Promise(resolve => {
		// Node refuses to spawn .cmd files directly, and npm installs CLIs as those.
		const script = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
		const child = spawn(
			script ? 'cmd.exe' : command,
			script ? ['/d', '/s', '/c', command, ...args] : args,
			{ cwd: options.cwd, env: { ...process.env, ...options.env }, windowsHide: true },
		);
		let stdout = '';
		let stderr = '';
		const timer = setTimeout(() => {
			stderr += `\nNo response within ${Math.round((options.timeoutMs ?? 60_000) / 1000)}s.`;
			child.kill();
		}, options.timeoutMs ?? 60_000);

		child.stdout.on('data', chunk => { stdout += chunk; });
		child.stderr.on('data', chunk => { stderr += chunk; });
		child.on('error', err => {
			clearTimeout(timer);
			resolve({ code: -1, stdout, stderr: err.message });
		});
		child.on('close', code => {
			clearTimeout(timer);
			resolve({ code: code ?? -1, stdout, stderr });
		});
		child.stdin.on('error', () => { /* closed early; the exit code says why */ });
		child.stdin.end(options.input ?? '');
	});
}

/** An editor started from the Dock often misses these, because it never reads the shell profile. */
function extraDirs(): string[] {
	return process.platform === 'win32'
		? []
		: ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin')];
}

/** Absolute path of a program on PATH or in the usual install folders. */
export async function findBinary(name: string): Promise<string | undefined> {
	const suffixes = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
	for (const dir of [...(process.env.PATH ?? '').split(delimiter).filter(Boolean), ...extraDirs()]) {
		for (const suffix of suffixes) {
			const candidate = join(dir, name + suffix);
			if (await isExecutable(candidate)) {
				return candidate;
			}
		}
	}
	return undefined;
}

export function isExecutable(path: string): Promise<boolean> {
	return access(path, constants.X_OK).then(() => true, () => false);
}
