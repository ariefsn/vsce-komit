import { LinuxKeychain } from './linux';
import { MacKeychain } from './macos';
import { WindowsKeychain } from './windows';

/** The operating system's own store for secrets, reachable from every editor and the shell. */
export interface Keychain {
	/** Undefined when there is no such key. Throws when it could not be asked. */
	get(id: string): Promise<string | undefined>;
	store(id: string, key: string): Promise<void>;
	/** Fine when there is no such key. */
	delete(id: string): Promise<void>;
}

/** Everything goes under this name. Tests use another, to stay away from real keys. */
function service(): string {
	return process.env.KOMIT_KEYCHAIN_SERVICE || 'komit';
}

export function systemKeychain(home: string): Keychain {
	switch (process.platform) {
		case 'darwin': return new MacKeychain(service());
		case 'win32': return new WindowsKeychain(service(), home);
		default: return new LinuxKeychain(service());
	}
}
