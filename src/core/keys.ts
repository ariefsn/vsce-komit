import * as vscode from 'vscode';
import { type Keychain } from './keychain';
import { KeychainUnavailable } from './keychain/errors';

/** API keys by provider id. */
export interface KeyStore {
	get(id: string): Promise<string | undefined>;
	/** Whether there is one. May be a few seconds old, as the panel asks on every redraw. */
	has(id: string): Promise<boolean>;
	store(id: string, key: string): Promise<void>;
	delete(id: string): Promise<void>;
	readonly onDidChange: vscode.Event<void>;
}

type Log = Pick<vscode.LogOutputChannel, 'info' | 'warn'>;

const REMEMBER_MS = 30_000;
/** Set while the keys of this editor still have to replace the ones in the keychain. */
const REPLACE = 'komit.replaceSharedKeys';

/** What the key is called in the editor's own storage, where it lived before the keychain. */
export function secretKey(id: string): string {
	return `komit.apiKey.${id}`;
}

/**
 * Keys in the system keychain, with the editor's own storage for what is not
 * there: keys from before, and machines without a keychain.
 *
 * Until `share` is called only the editor's storage is used. A provider with the
 * same id can point at another server elsewhere, and must not get that one's key.
 */
export class EditorKeys implements KeyStore, vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;
	private readonly known = new Map<string, { value: Promise<boolean>; at: number }>();
	private readonly listener: vscode.Disposable;
	private shared = false;

	constructor(
		private readonly secrets: vscode.SecretStorage,
		private readonly state: vscode.Memento,
		private readonly keychain: Keychain | undefined,
		private readonly log: Log,
	) {
		this.listener = secrets.onDidChange(() => this.refresh());
	}

	async get(id: string): Promise<string | undefined> {
		const own = () => Promise.resolve(this.secrets.get(secretKey(id)));
		if (!this.keychain || !this.shared || this.replacing().includes(id)) {
			const key = await own();
			if (key || !this.keychain || !this.shared) {
				return key;
			}
		}
		try {
			return await this.keychain.get(id) ?? await own();
		} catch (error) {
			const key = await own();
			if (!key && !(error instanceof KeychainUnavailable)) {
				throw error;
			}
			return key;
		}
	}

	has(id: string): Promise<boolean> {
		const known = this.known.get(id);
		if (known && Date.now() - known.at < REMEMBER_MS) {
			return known.value;
		}
		const value = this.get(id).then(Boolean, error => {
			this.log.warn((error as Error).message);
			return false;
		});
		this.known.set(id, { value, at: Date.now() });
		return value;
	}

	async store(id: string, key: string): Promise<void> {
		if (!this.keychain || !this.shared || !await this.put(this.keychain, id, key)) {
			await this.secrets.store(secretKey(id), key);
		} else {
			await this.secrets.delete(secretKey(id));
			await this.replaced(id);
		}
		this.refresh();
	}

	/** From both places, or an old copy would come back. */
	async delete(id: string): Promise<void> {
		await this.secrets.delete(secretKey(id));
		try {
			if (this.shared) {
				await this.keychain?.delete(id);
				await this.replaced(id);
			}
		} catch (error) {
			if (!(error instanceof KeychainUnavailable)) {
				throw error;
			}
		} finally {
			this.refresh();
		}
	}

	/**
	 * Starts using the keychain, and moves the keys of these providers there.
	 * `replace` puts them over the ones already in it.
	 */
	async share(ids: string[], replace: boolean): Promise<void> {
		if (!this.keychain) {
			return;
		}
		if (replace) {
			// Remembered, so a crash or a locked keychain does not turn the choice around.
			await this.state.update(REPLACE, ids);
		}
		this.shared = true;
		for (const id of new Set(ids)) {
			try {
				await this.move(this.keychain, id);
			} catch (error) {
				this.log.warn(`The API key of ${id} stays in this editor. ${(error as Error).message}`);
				if (error instanceof KeychainUnavailable) {
					break;
				}
			}
		}
		this.refresh();
	}

	private async move(keychain: Keychain, id: string): Promise<void> {
		const own = await this.secrets.get(secretKey(id));
		if (own) {
			const there = await keychain.get(id);
			if (there !== undefined && there !== own && !this.replacing().includes(id)) {
				this.log.warn(`The keychain has another API key for ${id}, and that one is used. The one in this editor was left alone.`);
				return;
			}
			if (there !== own && !await this.put(keychain, id, own)) {
				throw new KeychainUnavailable('There is no keychain to move it to.');
			}
			await this.secrets.delete(secretKey(id));
			this.log.info(`Moved the API key of ${id} to the system keychain.`);
		}
		await this.replaced(id);
	}

	/** Saves and reads back. False when this machine has no keychain. */
	private async put(keychain: Keychain, id: string, key: string): Promise<boolean> {
		try {
			await keychain.store(id, key);
			if (await keychain.get(id) !== key) {
				throw new Error('The system keychain did not keep the API key as it was given.');
			}
			return true;
		} catch (error) {
			if (error instanceof KeychainUnavailable) {
				return false;
			}
			throw error;
		}
	}

	private replacing(): string[] {
		return this.state.get<string[]>(REPLACE) ?? [];
	}

	private async replaced(id: string): Promise<void> {
		const left = this.replacing();
		if (left.includes(id)) {
			await this.state.update(REPLACE, left.length > 1 ? left.filter(other => other !== id) : undefined);
		}
	}

	/** Forgets what `has` remembers, as another program may have changed a key. */
	refresh(): void {
		this.known.clear();
		this.changed.fire();
	}

	dispose(): void {
		this.listener.dispose();
		this.changed.dispose();
	}
}

let current: KeyStore | undefined;

export function useKeys(store: KeyStore): void {
	current = store;
}

export function keys(): KeyStore {
	if (!current) {
		throw new Error('Komit is still starting.');
	}
	return current;
}
