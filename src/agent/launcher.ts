import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { shellFiles } from '../cli/completion';
import { replaceFile } from '../core/files';

/** Where the command lives. Stays the same across extension and editor updates. */
export function launcherPath(home: string): string {
	return join(home, 'bin', process.platform === 'win32' ? 'komit.cmd' : 'komit');
}

/** Used when the editor that wrote the command is gone. */
const OLDEST_NODE = 18;
const GONE = `komit: the editor that runs this command is gone. Open an editor with Komit once, or install Node.js ${OLDEST_NODE} or newer.`;
const isNewEnough = `process.exit(parseInt(process.versions.node) < ${OLDEST_NODE} ? 1 : 0)`;

/**
 * The script runs agent.js on the editor's own Node, so the user needs none, and
 * agents need nothing but one path. ELECTRON_RUN_AS_NODE is ignored where the
 * runtime already is plain Node, as on a remote host.
 */
export function launcherScript(runtime: string, script: string, platform: NodeJS.Platform = process.platform): string {
	if (platform === 'win32') {
		const quote = (path: string) => `"${path.replace(/%/g, '%%')}"`;
		return [
			'@echo off',
			'setlocal',
			`if not exist ${quote(runtime)} goto node`,
			'set ELECTRON_RUN_AS_NODE=1',
			`${quote(runtime)} ${quote(script)} %*`,
			'exit /b %errorlevel%',
			':node',
			`node -e "${isNewEnough}" >nul 2>nul || goto gone`,
			`node ${quote(script)} %*`,
			'exit /b %errorlevel%',
			':gone',
			`echo ${GONE} 1>&2`,
			'exit /b 1',
			'',
		].join('\r\n');
	}
	const quote = (path: string) => `'${path.replace(/'/g, `'\\''`)}'`;
	return `#!/bin/sh
if [ -x ${quote(runtime)} ]; then
	ELECTRON_RUN_AS_NODE=1 exec ${quote(runtime)} ${quote(script)} "$@"
fi
if node -e '${isNewEnough}' >/dev/null 2>&1; then
	exec node ${quote(script)} "$@"
fi
echo '${GONE}' >&2
exit 1
`;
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
