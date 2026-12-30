import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { realPath } from './paths';

/** Undefined when there is no such file. Any other problem is thrown. */
export function readIfThere(path: string): string | undefined {
	try {
		return readFileSync(path, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return undefined;
		}
		throw error;
	}
}

/**
 * Writes a file by renaming it into place, so nobody ever reads half of one. A
 * symlink is followed, because people keep their config files in a dotfiles repo.
 */
export function replaceFile(path: string, content: string, mode: number): void {
	const target = realPath(path);
	try {
		if (readFileSync(target, 'utf8') === content) {
			chmodSync(target, mode);
			return;
		}
	} catch { /* not there yet */ }
	mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
	const temporary = `${target}.${process.pid}.tmp`;
	writeFileSync(temporary, content, { mode });
	chmodSync(temporary, mode);
	renameSync(temporary, target);
}

/** The work under a lock takes milliseconds, so one this old was left by a crash. */
const STALE_MS = 10_000;

/** Runs `work` while no other editor does. It must not wait for anything, to keep the lock short. */
export async function withLock<T>(path: string, work: () => T): Promise<T> {
	const lock = `${path}.lock`;
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	for (let tries = 0; !take(lock); tries++) {
		if (tries > 400) {
			throw new Error(`${lock} is in use. Delete it if no editor is running.`);
		}
		await sleep(10 + Math.random() * 40);
	}
	try {
		return work();
	} finally {
		rmSync(lock, { recursive: true, force: true });
	}
}

function take(lock: string): boolean {
	try {
		mkdirSync(lock);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
			throw error;
		}
	}
	try {
		if (Date.now() - statSync(lock).mtimeMs > STALE_MS) {
			rmSync(lock, { recursive: true, force: true });
		}
	} catch { /* released in the meantime */ }
	return false;
}
