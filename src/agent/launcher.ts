import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
	replace(agent, readFileSync(bundledAgent, 'utf8'), 0o600);
	replace(launcherPath(home), launcherScript(process.execPath, agent), 0o700);
}

/** Renamed into place, because another window may be running the old one right now. */
function replace(path: string, content: string, mode: number): void {
	try {
		if (readFileSync(path, 'utf8') === content) {
			return;
		}
	} catch { /* not there yet */ }
	const temporary = `${path}.${process.pid}.tmp`;
	writeFileSync(temporary, content, { mode });
	chmodSync(temporary, mode);
	renameSync(temporary, path);
}
