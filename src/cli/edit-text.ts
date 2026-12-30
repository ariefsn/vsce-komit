import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitApi } from './git';

/**
 * Opens text in the editor Git is set to use, and waits. Git starts it, so
 * GIT_EDITOR, core.editor, VISUAL and EDITOR all count, on every system.
 */
export async function editText(cwd: string, name: string, text: string): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'komit-edit-'));
	const file = join(dir, name);
	try {
		await writeFile(file, `${text}\n`, { mode: 0o600 });
		await new Promise<void>((resolve, reject) => {
			// stdout may be a pipe, which is no place for an editor.
			const child = spawn(gitApi().git.path, ['config', '--file', file, '--edit'], { cwd, stdio: [0, 2, 2] });
			child.on('error', reject);
			child.on('close', code => code === 0 ? resolve() : reject(new Error('The editor did not close normally, so the text is as it was.')));
		});
		return (await readFile(file, 'utf8')).replace(/\r\n/g, '\n').trim();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
