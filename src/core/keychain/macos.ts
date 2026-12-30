import { exec, type ExecResult } from '../exec';
import type { Keychain } from '.';
import { checkId, checkKey, KeychainUnavailable } from './errors';

const SECURITY = '/usr/bin/security';
const NOT_FOUND = 44;
/** No default keychain, or its file is gone. */
const NO_KEYCHAIN = [37, 50];

export class MacKeychain implements Keychain {
	constructor(private readonly service: string, private readonly run: typeof exec = exec) { }

	async get(id: string): Promise<string | undefined> {
		checkId(id);
		const result = await this.run(SECURITY, ['find-generic-password', '-s', this.service, '-a', id, '-w']);
		if (result.code === NOT_FOUND) {
			return undefined;
		}
		check(result, 'read');
		return result.stdout.replace(/\n$/, '');
	}

	/** Typed into `security -i`: every process on the machine can see another one's arguments. */
	async store(id: string, key: string): Promise<void> {
		checkId(id);
		checkKey(key);
		// Without a default keychain, saving opens a system dialog that offers to reset it.
		if ((await this.run(SECURITY, ['default-keychain'])).code !== 0) {
			throw new KeychainUnavailable('This Mac has no default keychain.');
		}
		const command = ['add-generic-password', '-U', '-s', quote(this.service), '-a', quote(id),
			'-l', quote(`Komit: ${id}`), '-X', Buffer.from(key).toString('hex')].join(' ');
		check(await this.run(SECURITY, ['-i'], { input: `${command}\n` }), 'saved');
	}

	async delete(id: string): Promise<void> {
		checkId(id);
		const result = await this.run(SECURITY, ['delete-generic-password', '-s', this.service, '-a', id]);
		if (result.code !== NOT_FOUND) {
			check(result, 'removed');
		}
	}
}

/** stderr stays out of the message: `security -i` repeats what it was given, key included. */
function check({ code, stderr }: ExecResult, action: string): void {
	if (NO_KEYCHAIN.includes(code) || (code === -1 && stderr.includes('ENOENT'))) {
		throw new KeychainUnavailable('This Mac has no default keychain.');
	}
	if (code !== 0) {
		throw new Error(`The API key could not be ${action}. The macOS keychain is locked or refused access (code ${code}).`);
	}
}

function quote(text: string): string {
	return `"${text.replace(/["\\]/g, '\\$&')}"`;
}
