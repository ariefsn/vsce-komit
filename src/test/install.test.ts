import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as assert from 'assert';
import * as vscode from 'vscode';
import { launcherPath, launcherScript } from '../agent/launcher';
import { komitHome } from '../core/paths';
import { installCommand } from '../ui/install-command';

suite('installing the command', function () {
	if (process.platform === 'win32') {
		return;
	}
	let dir: string;
	let shown: string[];
	let answer: string | undefined;
	const original = vscode.window.showInformationMessage;
	setup(() => {
		dir = mkdtempSync(join(tmpdir(), 'komit-install-'));
		shown = [];
		answer = 'Install';
		(vscode.window as { showInformationMessage: unknown }).showInformationMessage = async (text: string, ...rest: unknown[]) => {
			shown.push(`${text} ${(rest[0] as { detail?: string })?.detail ?? ''}`);
			return rest.includes(answer) ? answer : undefined;
		};
	});
	teardown(() => {
		(vscode.window as { showInformationMessage: unknown }).showInformationMessage = original;
		rmSync(dir, { recursive: true, force: true });
	});

	test('links into a folder on PATH after a yes, and takes it away again', async () => {
		const [a, b] = [join(dir, 'a'), join(dir, 'b')];
		mkdirSync(b);
		answer = undefined;
		await installCommand([a, b], `/usr/bin:${b}`);
		assert.ok(!existsSync(a));
		assert.throws(() => readlinkSync(join(b, 'komit')));
		answer = 'Install';
		await installCommand([a, b], `/usr/bin:${b}`);
		assert.strictEqual(readlinkSync(join(b, 'komit')), launcherPath(komitHome()));
		await installCommand([a, b], b);
		assert.match(shown.at(-1)!, /already installed/);
		answer = 'Remove Link';
		await installCommand([a, b], b);
		assert.throws(() => readlinkSync(join(b, 'komit')));
	});

	test('says so when the folder is not on PATH, and never replaces something else', async () => {
		const folder = join(dir, 'new', 'bin');
		await installCommand([folder], '/usr/bin');
		assert.match(shown[0], /not on your PATH/);
		rmSync(join(folder, 'komit'));
		writeFileSync(join(folder, 'komit'), 'mine');
		await assert.rejects(installCommand([folder], folder), /left alone/);
		assert.strictEqual(readFileSync(join(folder, 'komit'), 'utf8'), 'mine');
	});

	test('the command falls back to Node when the editor is gone', () => {
		const [bin, script, launcher] = [join(dir, 'bin'), join(dir, 'it\'s.js'), join(dir, 'komit')];
		mkdirSync(bin);
		writeFileSync(script, 'console.log(process.argv.slice(2).join("|"))');
		writeFileSync(launcher, launcherScript(join(dir, 'gone'), script, 'darwin'), { mode: 0o755 });
		const run = () => execFileSync('/bin/sh', [launcher, 'a b', 'c'], { env: { PATH: bin, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', stdio: 'pipe' }).trim();
		assert.throws(run, /editor that runs this command is gone/);
		const node = (version: string) => {
			writeFileSync(join(bin, 'node'), `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nif [ "$1" = -e ]; then exec '${process.execPath}' -e "Object.defineProperty(process.versions,'node',{value:'${version}'});$2"; fi\nexec '${process.execPath}' "$@"\n`);
			chmodSync(join(bin, 'node'), 0o755);
		};
		node('16.20.0');
		assert.throws(run, /install Node\.js 18/);
		node('18.0.0');
		assert.strictEqual(run(), 'a b|c');
	});
});
