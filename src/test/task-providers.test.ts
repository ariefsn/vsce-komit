import * as assert from 'assert';
import * as vscode from 'vscode';
import type { KeyStore } from '../core/keys';
import { deleteProfile, ownProfile, profileFor, setTaskProfile } from '../providers/profiles';

suite('a provider per task', () => {
	const setting = (key: string, value: unknown) =>
		vscode.workspace.getConfiguration('komit').update(key, value, vscode.ConfigurationTarget.Global);
	const keys = { delete: async () => undefined } as unknown as KeyStore;

	teardown(async () => {
		for (const key of ['providers', 'activeProvider', 'commitProvider', 'prProvider']) {
			await setting(key, undefined);
		}
	});

	test('falls back to the active one when unset, unknown or deleted', async () => {
		await setting('providers', ['a', 'b', 'c'].map(id => ({ id, label: id, type: 'cli', command: id })));
		await setting('activeProvider', 'a');
		assert.deepStrictEqual([profileFor('commit')?.id, profileFor('pr')?.id], ['a', 'a']);
		await setTaskProfile('commit', 'b');
		await setTaskProfile('pr', 'c');
		assert.deepStrictEqual([profileFor('commit')?.id, profileFor('pr')?.id], ['b', 'c']);
		await setTaskProfile('pr', 'gone');
		assert.deepStrictEqual([ownProfile('pr'), profileFor('pr')?.id], [undefined, 'a']);

		await deleteProfile('b', keys);
		const config = vscode.workspace.getConfiguration('komit');
		assert.strictEqual(config.inspect('commitProvider')?.globalValue, undefined);
		assert.strictEqual(profileFor('commit')?.id, 'a');
	});
});
