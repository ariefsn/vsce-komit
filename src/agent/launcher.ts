import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { shellFiles } from '../cli/completion';
import { replaceFile } from '../core/files';

/** Where the command lives. Stays the same across extension and editor updates. */
export function launcherPath(home: string): string {
	return join(home, 'bin', process.platform === 'win32' ? 'komit.cmd' : 'komit');
}

/**
 * The script runs agent.js on the editor's own Node, so the user needs none, and
 * agents need nothing but one path. ELECTRON_RUN_AS_NODE is ignored where the
 * runtime already is plain Node, as on a remote host.
 */
export function launcherScript(runtime: string, script: string, platform: NodeJS.Platform = process.platform): string {
	if (platform === 'win32') {
		const escape = (path: string) => path.replace(/%/g, '%%');
		return `@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${escape(runtime)}" "${escape(script)}" %*\r\n`;
	}
	const quote = (path: string) => `'${path.replace(/'/g, `'\\''`)}'`;
	return `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quote(runtime)} ${quote(script)} "$@"\n`;
}

/** Writes the command into `home`. Runs on every start, so a moved editor repairs itself. */
export function installLauncher(home: string, bundledAgent: string): void {
	mkdirSync(join(home, 'bin'), { recursive: true, mode: 0o700 });
	const agent = join(home, 'agent.js');
	replaceFile(agent, readFileSync(bundledAgent, 'utf8'), 0o600);
	replaceFile(launcherPath(home), launcherScript(process.execPath, agent), 0o700);
	for (const [name, text] of Object.entries(shellFiles())) {
		const path = join(home, 'shell', name);
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		replaceFile(path, text, 0o600);
	}
}
