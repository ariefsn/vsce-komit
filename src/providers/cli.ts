import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { KomitError } from '../core/errors';
import type { Provider, ProviderProfile } from './types';

export class CliProvider implements Provider {
	constructor(readonly profile: ProviderProfile, private readonly timeoutMs: number) { }

	get destination(): string {
		return `the ${this.profile.command} CLI on this machine`;
	}

	generate(instruction: string, token: vscode.CancellationToken): Promise<string> {
		const command = this.profile.command;
		if (!command) {
			throw new KomitError(`Provider "${this.profile.label}" has no command configured.`);
		}

		const args = [...(this.profile.promptArgs ?? []), ...(this.profile.extraArgs ?? [])];

		return new Promise<string>((resolve, reject) => {
			const child = spawn(command, args, {
				shell: false,
				// The agent may have Komit connected as a tool. It must not use it here.
				env: { ...process.env, KOMIT_NESTED: '1' },
			});
			let stdout = '';
			let stderr = '';
			let settled = false;

			const finish = (fn: () => void) => {
				if (!settled) {
					settled = true;
					clearTimeout(timer);
					subscription.dispose();
					fn();
				}
			};

			const timer = setTimeout(() => {
				child.kill();
				finish(() => reject(new KomitError(
					`${command} did not respond within ${Math.round(this.timeoutMs / 1000)}s. Change komit.timeoutSeconds to allow longer.`,
				)));
			}, this.timeoutMs);

			const subscription = token.onCancellationRequested(() => {
				child.kill();
				finish(() => reject(new vscode.CancellationError()));
			});

			child.stdout.on('data', chunk => { stdout += chunk; });
			child.stderr.on('data', chunk => { stderr += chunk; });

			child.on('error', (err: NodeJS.ErrnoException) => {
				finish(() => reject(err.code === 'ENOENT'
					? new KomitError(
						`"${command}" was not found on PATH. The editor does not always inherit your shell's PATH, so try launching it from a terminal, or set an absolute path in komit.providers.`,
					)
					: new KomitError(`Could not start ${command}: ${err.message}`),
				));
			});

			child.on('close', code => {
				finish(() => {
					const details = describeRun(command, args, code, stdout, stderr);
					if (code !== 0) {
						const detail = stderr.trim() || `exit code ${code}`;
						reject(/not.*(logged in|authenticated)|unauthorized|login/i.test(detail)
							? new KomitError(`${command} is not authenticated. Run "${command}" once in a terminal to log in.`, [], details)
							: new KomitError(`${command} failed: ${detail}`, [], details),
						);
					} else if (!stdout.trim()) {
						reject(new KomitError(`${command} returned nothing.`, [], details));
					} else {
						resolve(stdout);
					}
				});
			});

			child.stdin.on('error', () => { /* closed early; the exit handler reports it */ });
			child.stdin.end(instruction);
		});
	}
}

const MAX_STREAM_CHARS = 10_000;

function clip(text: string): string {
	const trimmed = text.trim();
	if (!trimmed) {
		return '(empty)';
	}
	return trimmed.length > MAX_STREAM_CHARS
		? `${trimmed.slice(0, MAX_STREAM_CHARS)}\n… [truncated, ${trimmed.length - MAX_STREAM_CHARS} more characters]`
		: trimmed;
}

/** Command, exit code and both streams. The prompt goes in on stdin and is left out. */
function describeRun(command: string, args: string[], code: number | null, stdout: string, stderr: string): string {
	return [
		`$ ${[command, ...args].join(' ')}`,
		`Exit code: ${code ?? '(killed)'}`,
		'',
		'--- stderr ---',
		clip(stderr),
		'',
		'--- stdout ---',
		clip(stdout),
	].join('\n');
}
