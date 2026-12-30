import { exec, type ExecResult } from '../exec';
import type { Keychain } from '.';
import { checkId, checkKey, KeychainUnavailable } from './errors';

/** GNOME Keyring, KWallet and others, through secret-tool from libsecret. */
export class LinuxKeychain implements Keychain {
	constructor(private readonly service: string, private readonly run: typeof exec = exec) { }

	async get(id: string): Promise<string | undefined> {
		const result = await this.run('secret-tool', ['lookup', ...this.attributes(id)]);
		if (nothingThere(result)) {
			return undefined;
		}
		check(result, 'read');
		return result.stdout || undefined;
	}

	async store(id: string, key: string): Promise<void> {
		checkKey(key);
		// It asks for the secret on stdin, and takes a line break there as part of it.
		check(await this.run('secret-tool', ['store', `--label=Komit: ${id}`, ...this.attributes(id)], { input: key }), 'saved');
	}

	async delete(id: string): Promise<void> {
		const result = await this.run('secret-tool', ['clear', ...this.attributes(id)]);
		if (!nothingThere(result)) {
			check(result, 'removed');
		}
	}

	private attributes(id: string): string[] {
		checkId(id);
		return ['service', this.service, 'account', id];
	}
}

/** It says nothing at all when there is no match. */
function nothingThere({ code, stderr }: ExecResult): boolean {
	return code === 1 && !stderr.trim();
}

function check({ code, stderr }: ExecResult, action: string): void {
	if (code === 0) {
		return;
	}
	if ((code === -1 && stderr.includes('ENOENT')) || /D-?Bus|org\.freedesktop\.secrets|ServiceUnknown/i.test(stderr)) {
		throw new KeychainUnavailable('secret-tool or a keyring service is missing.');
	}
	throw new Error(`The API key could not be ${action}. The keyring is locked or refused access (code ${code}).`);
}
