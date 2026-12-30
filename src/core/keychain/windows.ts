import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { exec } from '../exec';
import { readIfThere, replaceFile } from '../files';
import type { Keychain } from '.';
import { checkId, checkKey, KeychainUnavailable } from './errors';

const PROTECT = `$b = [Text.Encoding]::UTF8.GetBytes($in)
[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b, $null, 'CurrentUser')))`;
const UNPROTECT = `$b = [Convert]::FromBase64String($in)
[Console]::Out.Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b, $null, 'CurrentUser')))`;

/** Files that Windows encrypts for this user account (DPAPI). Its credential manager has no command that reads. */
export class WindowsKeychain implements Keychain {
	constructor(
		private readonly service: string,
		private readonly home: string,
		private readonly run: typeof exec = exec,
	) { }

	async get(id: string): Promise<string | undefined> {
		const encrypted = readIfThere(this.path(id));
		return encrypted === undefined ? undefined : this.powershell(UNPROTECT, encrypted, 'read');
	}

	async store(id: string, key: string): Promise<void> {
		checkKey(key);
		replaceFile(this.path(id), await this.powershell(PROTECT, key, 'saved'), 0o600);
	}

	async delete(id: string): Promise<void> {
		rmSync(this.path(id), { force: true });
	}

	private path(id: string): string {
		checkId(id);
		return join(this.home, 'keys', createHash('sha256').update(`${this.service}\0${id}`).digest('hex'));
	}

	private async powershell(script: string, input: string, action: string): Promise<string> {
		const { code, stdout, stderr } = await this.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
			`$ErrorActionPreference = 'Stop'\nAdd-Type -AssemblyName System.Security\n$in = [Console]::In.ReadToEnd()\n${script}`], { input });
		if (code === -1 && stderr.includes('ENOENT')) {
			throw new KeychainUnavailable('PowerShell is missing.');
		}
		if (code !== 0 || !stdout) {
			throw new Error(`The API key could not be ${action}. Windows refused to encrypt or decrypt it (code ${code}).`);
		}
		return stdout;
	}
}
