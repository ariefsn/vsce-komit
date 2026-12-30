import * as assert from 'assert';
import * as vscode from 'vscode';
import type { Keychain } from '../../core/keychain';
import { KeychainUnavailable } from '../../core/keychain/errors';
import { EditorKeys, secretKey } from '../../core/keys';

class FakeKeychain implements Keychain {
	readonly map = new Map<string, string>();
	fail: Partial<Record<'get' | 'store' | 'delete', Error>> = {};
	garble = false;
	reads = 0;
	async get(id: string) {
		this.reads++;
		this.check('get');
		return this.map.get(id);
	}
	async store(id: string, key: string) {
		this.check('store');
		this.map.set(id, this.garble ? 'garbled' : key);
	}
	async delete(id: string) {
		this.check('delete');
		this.map.delete(id);
	}
	private check(action: 'get' | 'store' | 'delete') {
		if (this.fail[action]) {
			throw this.fail[action];
		}
	}
}

suite('API keys', () => {
	let own: Map<string, string>;
	let state: Map<string, unknown>;
	let keychain: FakeKeychain;
	let log: string[];
	let keys: EditorKeys;
	let failDelete: boolean;

	const open = (chain: Keychain | undefined = keychain) => {
		const secrets = {
			get: async (k: string) => own.get(k),
			store: async (k: string, v: string) => { own.set(k, v); },
			delete: async (k: string) => {
				if (failDelete) {
					throw new Error('no');
				}
				own.delete(k);
			},
			onDidChange: new vscode.EventEmitter().event,
		} as unknown as vscode.SecretStorage;
		const memento = { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } } as unknown as vscode.Memento;
		const note = (text: string) => { log.push(text); };
		return new EditorKeys(secrets, memento, chain, { info: note, warn: note });
	};
	const old = (id: string) => own.get(secretKey(id));

	setup(() => {
		own = new Map([[secretKey('a'), 'sk-old']]);
		state = new Map();
		keychain = new FakeKeychain();
		log = [];
		failDelete = false;
		keys = open();
	});
	teardown(() => assert.ok(!/sk-/.test(log.join()), 'no key in the log'));

	test('move to the keychain, and leave the editor', async () => {
		await keys.share(['a', 'none'], false);
		assert.deepStrictEqual([keychain.map.get('a'), old('a'), await keys.get('a')], ['sk-old', undefined, 'sk-old']);
		assert.strictEqual(keychain.map.size, 1);
	});
	test('stay in the editor when saving fails, or reads back differently', async () => {
		keychain.fail.store = new Error('locked');
		await keys.share(['a'], false);
		assert.deepStrictEqual([old('a'), await keys.get('a')], ['sk-old', 'sk-old']);

		keychain.fail = {};
		keychain.garble = true;
		await open().share(['a'], false);
		assert.strictEqual(old('a'), 'sk-old');
	});
	test('are fine in both places when the old one cannot be deleted', async () => {
		failDelete = true;
		await keys.share(['a'], false);
		assert.strictEqual(await keys.get('a'), 'sk-old');
		failDelete = false;
		await open().share(['a'], false);
		assert.strictEqual(old('a'), undefined);
	});
	test('the one in the keychain wins, without deleting the other', async () => {
		keychain.map.set('a', 'sk-shared');
		await keys.share(['a'], false);
		assert.deepStrictEqual([await keys.get('a'), old('a')], ['sk-shared', 'sk-old']);
	});
	test('replace the shared ones when the user picked this editor, also after a failed try', async () => {
		keychain.map.set('a', 'sk-shared');
		keychain.fail.store = new Error('locked');
		await keys.share(['a'], true);
		assert.strictEqual(await keys.get('a'), 'sk-old');

		keychain.fail = {};
		const next = open();
		await next.share(['a'], false);
		assert.deepStrictEqual([keychain.map.get('a'), old('a')], ['sk-old', undefined]);
	});
	test('from the keychain are not used before the user picked the settings', async () => {
		keychain.map.set('a', 'sk-shared').set('b', 'sk-other');
		assert.deepStrictEqual([await keys.get('a'), await keys.get('b')], ['sk-old', undefined]);
		await keys.store('b', 'sk-mine');
		assert.deepStrictEqual([keychain.map.get('b'), old('b')], ['sk-other', 'sk-mine']);
		assert.strictEqual(keychain.reads, 0);
	});
	test('stay in the editor on a machine without a keychain', async () => {
		keychain.fail = { get: new KeychainUnavailable('none'), store: new KeychainUnavailable('none'), delete: new KeychainUnavailable('none') };
		for (const store of [keys, open(undefined)]) {
			await store.share(['a'], false);
			await store.store('c', 'sk-new');
			assert.deepStrictEqual([await store.get('a'), await store.get('c')], ['sk-old', 'sk-new']);
			await store.delete('c');
			assert.strictEqual(await store.get('c'), undefined);
		}
	});
	test('a locked keychain is an error, not another place to put a new key', async () => {
		await keys.share(['a'], false);
		keychain.fail = { get: new Error('locked'), store: new Error('locked') };
		await assert.rejects(keys.store('b', 'sk-new'), /locked/);
		await assert.rejects(keys.get('b'), /locked/);
		assert.deepStrictEqual([old('b'), await keys.has('b')], [undefined, false]);
	});
	test('are deleted from both places', async () => {
		keychain.map.set('a', 'sk-shared');
		await keys.share(['a'], false);
		await keys.delete('a');
		assert.deepStrictEqual([await keys.get('a'), old('a')], [undefined, undefined]);
	});
	test('has remembers for a while, and forgets on a change', async () => {
		await keys.share([], false);
		assert.strictEqual(await keys.has('b'), false);
		const { reads } = keychain;
		assert.strictEqual(await keys.has('b'), false);
		assert.strictEqual(keychain.reads, reads);
		await keys.store('b', 'sk-new');
		assert.strictEqual(await keys.has('b'), true);
	});
});
