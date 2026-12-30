import type { Keychain } from '../core/keychain';
import { KeychainUnavailable } from '../core/keychain/errors';
import { EventEmitter } from './vscode/events';

/** API keys for the command line: KOMIT_API_KEY, or else the keychain every editor shares. */
export class CliKeys {
	readonly onDidChange = new EventEmitter<void>().event;
	private missing = false;

	constructor(private readonly keychain: Keychain, private readonly given: string | undefined) { }

	async get(id: string): Promise<string | undefined> {
		if (this.given) {
			return this.given;
		}
		let key: string | undefined;
		try {
			key = await this.keychain.get(id);
		} catch (error) {
			if (!(error instanceof KeychainUnavailable)) {
				throw error;
			}
		}
		// Not an error yet: a model on this machine needs none.
		this.missing = !key;
		return key;
	}

	async has(id: string): Promise<boolean> {
		return Boolean(await this.keychain.get(id));
	}

	store(id: string, key: string): Promise<void> {
		return this.keychain.store(id, key);
	}

	delete(id: string): Promise<void> {
		return this.keychain.delete(id);
	}

	/** Adds the likely reason when a provider turned a request without a key down. */
	explain(message: string): string {
		return this.missing && /\bkey\b|401|403|unauthori[sz]ed|authenticat/i.test(message)
			? `${message}\nThere is no API key for this provider in the system keychain. Enter it with "komit provider key" or in the Komit panel, or set KOMIT_API_KEY.`
			: message;
	}
}

