import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as assert from 'assert';
import * as vscode from 'vscode';
import { type KeyStore, useKeys } from '../core/keys';
import { generate, generateAgain } from '../ui/generate-commit';
import { openTestRepository, type TestRepository } from './git/fixture';

suite('generating again', function () {
	if (process.platform === 'win32') {
		return;
	}
	let t: TestRepository;
	const setting = (key: string, value: unknown) => vscode.workspace.getConfiguration('komit').update(key, value, vscode.ConfigurationTarget.Global);
	setup(async () => {
		t = await openTestRepository();
		const model = join(t.cwd, '..', 'model');
		writeFileSync(model, `#!/bin/sh\ncat > "${model}.prompt"; echo "feat: written"\n`);
		chmodSync(model, 0o755);
		await setting('providers', [{ id: 'fake', label: 'Fake', type: 'cli', command: model }]);
		await setting('activeProvider', 'fake');
		await setting('privacyNotice', 'never');
	});
	teardown(async () => {
		for (const key of ['providers', 'activeProvider', 'privacyNotice']) {
			await setting(key, undefined);
		}
		t.remove();
	});

	test('turns down what Komit wrote, and works from what the user wrote', async () => {
		useKeys({ get: async () => undefined } as unknown as KeyStore);
		const kept = new Map<string, unknown>();
		const state = { get: (key: string) => kept.get(key), update: async (key: string, value: unknown) => { kept.set(key, value); } };
		const context = { globalState: state, workspaceState: state } as unknown as vscode.ExtensionContext;
		const prompt = () => readFileSync(join(t.cwd, '..', 'model.prompt'), 'utf8');
		t.stage('b.txt', 'b\n');
		await t.repo.status();

		await generate(context, t.repo.rootUri);
		assert.strictEqual(t.repo.inputBox.value, 'feat: written');
		await generateAgain(context, t.repo);
		assert.match(prompt(), /it was rejected[\s\S]*feat: written/);
		t.repo.inputBox.value = 'because customers asked';
		await generateAgain(context, t.repo);
		assert.ok(!prompt().includes('it was rejected'));
		assert.match(prompt(), /refine it[\s\S]*because customers asked/);
	});
});
