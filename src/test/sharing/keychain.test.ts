import * as assert from 'assert';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { exec, ExecResult } from '../../core/exec';
import { KeychainUnavailable } from '../../core/keychain/errors';
import { LinuxKeychain } from '../../core/keychain/linux';
import { MacKeychain } from '../../core/keychain/macos';
import { WindowsKeychain } from '../../core/keychain/windows';
import { temporaryHome } from './fixture';

const KEY = 'sk-test "quoted" \\ $HOME `x`';

/** Stands in for the system's program and keeps what it was given. */
function program(answer: (args: string[], input: string) => Partial<ExecResult>) {
	const calls: { command: string; args: string[]; input: string }[] = [];
	const run: typeof exec = async (command, args, { input = '' } = {}) => {
		calls.push({ command, args, input });
		return { code: 0, stdout: '', stderr: '', ...answer(args, input) };
	};
	return { calls, run };
}

suite('system keychain', () => {
	test('macOS: stores, replaces, reads and deletes for real', async function () {
		if (process.platform !== 'darwin') {
			this.skip();
		}
		const keychain = new MacKeychain(`komit-test-${randomBytes(6).toString('hex')}`);
		const id = 'my "gateway" \\ 2';
		try {
			assert.strictEqual(await keychain.get(id), undefined);
			await keychain.store(id, 'sk-first');
			await keychain.store(id, KEY);
			assert.strictEqual(await keychain.get(id), KEY);
			const long = 'k'.repeat(1500);
			await keychain.store(id, long);
			assert.strictEqual(await keychain.get(id), long);
		} finally {
			await keychain.delete(id);
		}
		assert.strictEqual(await keychain.get(id), undefined);
		await keychain.delete(id);
	});
	test('macOS: the key is in no argument and no error', async () => {
		const hex = Buffer.from(KEY).toString('hex');
		const { calls, run } = program(args => args[0] === '-i' ? { code: 1, stderr: `unknown command "${hex}"` } : {});
		await assert.rejects(new MacKeychain('t', run).store('a', KEY), error => !String(error).includes(hex));
		assert.deepStrictEqual(calls.map(c => c.args), [['default-keychain'], ['-i']]);
		assert.ok(calls[1].input.includes(hex));
	});
	test('macOS: does not try to save without a default keychain, which would open a dialog', async () => {
		const { calls, run } = program(() => ({ code: 1, stderr: 'A default keychain could not be found.' }));
		await assert.rejects(new MacKeychain('t', run).store('a', KEY), KeychainUnavailable);
		assert.strictEqual(calls.length, 1);
	});
	test('refuses what is not an API key, before running anything', async () => {
		const { calls, run } = program(() => ({}));
		for (const key of ['', 'sk-é', 'a\nb', 'k'.repeat(1501)]) {
			await assert.rejects(new MacKeychain('t', run).store('a', key));
			await assert.rejects(new LinuxKeychain('t', run).store('a', key));
		}
		await assert.rejects(new MacKeychain('t', run).store('a\nb', 'sk'));
		assert.strictEqual(calls.length, 0);
	});
	test('Linux: gives the key on stdin, and tells missing from locked', async () => {
		const ok = program(() => ({ stdout: KEY }));
		const keychain = new LinuxKeychain('t', ok.run);
		await keychain.store('a', KEY);
		assert.strictEqual(await keychain.get('a'), KEY);
		assert.strictEqual(ok.calls[0].input, KEY);
		assert.ok(!ok.calls[0].args.join(' ').includes(KEY));

		const get = (result: Partial<ExecResult>) => new LinuxKeychain('t', program(() => result).run).get('a');
		assert.strictEqual(await get({ code: 1 }), undefined);
		await assert.rejects(get({ code: -1, stderr: 'spawn secret-tool ENOENT' }), KeychainUnavailable);
		await assert.rejects(get({ code: 1, stderr: 'Cannot autolaunch D-Bus without X11 $DISPLAY' }), KeychainUnavailable);
		await assert.rejects(get({ code: 1, stderr: 'prompt dismissed' }), error => !(error instanceof KeychainUnavailable));
	});
	test('Windows: only the encrypted key reaches the disk', async () => {
		const { home, remove } = temporaryHome();
		try {
			const flip = (text: string) => [...text].reverse().join('');
			const { calls, run } = program((_args, input) => ({ stdout: flip(input) }));
			const keychain = new WindowsKeychain('t', home, run);
			assert.strictEqual(await keychain.get('a'), undefined);
			await keychain.store('a', KEY);
			const [file] = readdirSync(join(home, 'keys'));
			assert.strictEqual(readFileSync(join(home, 'keys', file), 'utf8'), flip(KEY));
			assert.strictEqual(await keychain.get('a'), KEY);
			assert.ok(calls.every(c => !c.args.join(' ').includes(KEY)));
			await keychain.delete('a');
			assert.strictEqual(await keychain.get('a'), undefined);
		} finally {
			remove();
		}
	});
});
