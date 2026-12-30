import * as assert from 'assert';
import { existsSync, lstatSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { diffFilters } from '../../core/config';
import { editorSettings } from '../../core/editor-settings';
import type { Settings } from '../../core/shared-config';
import { FakeEditor, temporaryHome, until } from './fixture';

const provider = (id: string, extra = {}) => ({ id, label: id, type: 'openai', ...extra });

suite('shared settings', () => {
	let shared: ReturnType<typeof temporaryHome>;
	const editors: FakeEditor[] = [];
	const editor = (settings = {}) => {
		const created = new FakeEditor(shared.home, settings);
		editors.push(created);
		return created;
	};
	/** Two editors that agree, both with `settings`. */
	const pair = async (settings = {}) => {
		const [a, b] = [editor(structuredClone(settings)), editor()];
		await a.sync();
		await b.sync();
		return [a, b];
	};
	setup(() => { shared = temporaryHome(); });
	teardown(() => {
		editors.splice(0).forEach(e => e.close());
		shared.remove();
	});

	test('the first editor makes the file, for the user only', async () => {
		const a = editor({ 'komit.bodyStyle': 'prose' });
		await a.sync();
		assert.deepStrictEqual(shared.read(), { 'komit.bodyStyle': 'prose' });
		assert.deepStrictEqual(a.settled, [undefined]);
		if (process.platform !== 'win32') {
			assert.strictEqual(statSync(join(shared.home, 'config.json')).mode & 0o777, 0o600);
		}
	});
	test('an editor without settings leaves no file, and takes them without asking later', async () => {
		const a = editor();
		await a.sync();
		assert.ok(!existsSync(join(shared.home, 'config.json')));
		const b = editor({ 'komit.language': 'Dutch' });
		await b.sync();
		await a.sync();
		assert.deepStrictEqual(a.settings, { 'komit.language': 'Dutch' });
		assert.strictEqual(a.asked + b.asked, 0);
	});
	test('a change, a reset, and a change made while closed reach the other editor', async () => {
		const [a, b] = await pair({ 'komit.bodyStyle': 'prose' });
		b.close();
		a.settings['komit.language'] = 'Dutch';
		b.settings['komit.timeoutSeconds'] = 5;
		await a.sync();
		await b.sync();
		await a.sync();
		const all: Settings = { 'komit.bodyStyle': 'prose', 'komit.language': 'Dutch', 'komit.timeoutSeconds': 5 };
		assert.deepStrictEqual(a.settings, all);
		assert.deepStrictEqual(b.settings, all);

		delete b.settings['komit.bodyStyle'];
		await b.sync();
		await a.sync();
		assert.ok(!('komit.bodyStyle' in a.settings) && !('komit.bodyStyle' in shared.read()));
	});
	test('the file wins a conflict, and only the name is logged', async () => {
		const [a, b] = await pair({ 'komit.language': 'English' });
		a.settings['komit.language'] = 'Dutch';
		b.settings['komit.language'] = 'French';
		await a.sync();
		await b.sync();
		assert.strictEqual(b.settings['komit.language'], 'Dutch');
		const log = b.log.join();
		assert.ok(log.includes('komit.language') && !log.includes('French') && !log.includes('Dutch'), log);
	});
	test('providers added, edited and deleted in two editors are merged one by one', async () => {
		const [a, b] = await pair({ 'komit.providers': [provider('one'), provider('two')] });
		a.settings['komit.providers'] = [provider('one', { model: 'm' }), provider('two'), provider('mine')];
		b.settings['komit.providers'] = [provider('one'), provider('yours')];
		await a.sync();
		await b.sync();
		await a.sync();
		assert.deepStrictEqual(a.settings['komit.providers'], [provider('one', { model: 'm' }), provider('mine'), provider('yours')]);
		assert.deepStrictEqual(b.settings, a.settings);
	});
	test('deleting the last provider is not taken for a broken settings.json', async () => {
		const [a, b] = await pair({ 'komit.providers': [provider('one')], 'komit.activeProvider': 'one' });
		a.settings = { 'komit.providers': [] };
		await a.sync();
		await b.sync();
		assert.strictEqual(b.settings['komit.providers'], undefined);
		assert.deepStrictEqual(shared.read(), {});
	});
	test('settings that all vanish at once come back', async () => {
		const [a] = await pair({ 'komit.language': 'Dutch', 'komit.bodyStyle': 'prose' });
		a.settings = {};
		await a.sync();
		assert.deepStrictEqual(a.settings, { 'komit.language': 'Dutch', 'komit.bodyStyle': 'prose' });
		assert.deepStrictEqual(shared.read(), a.settings);
	});

	for (const answer of ['shared', 'editor'] as const) {
		test(`asks an editor with other settings, and keeps the ${answer} ones`, async () => {
			const [mine, theirs] = [{ 'komit.language': 'French', 'komit.timeoutSeconds': 5 }, { 'komit.language': 'Dutch', 'komit.bodyStyle': 'prose' }];
			await editor({ ...theirs }).sync();
			const b = editor({ ...mine });
			await b.sync();
			assert.deepStrictEqual([b.asked, b.settings, b.settled], [1, mine, []], 'nothing happens without an answer');
			assert.deepStrictEqual(shared.read(), theirs);

			b.answer = answer;
			b.open();
			await b.sync();
			const [kept, lost] = answer === 'shared' ? [theirs, mine] : [mine, theirs];
			assert.deepStrictEqual(b.settings, kept);
			assert.deepStrictEqual(shared.read(), kept);
			assert.deepStrictEqual(b.settled, [answer]);
			assert.deepStrictEqual(JSON.parse(readFileSync(join(shared.home, 'config.backup.json'), 'utf8')), lost);
			b.open();
			await b.sync();
			assert.strictEqual(b.asked, 2, 'never again');
		});
	}
	test('a broken file is left alone and works again once fixed', async () => {
		const [a] = await pair({ 'komit.language': 'Dutch' });
		shared.write('{ "komit.language": ');
		a.settings['komit.bodyStyle'] = 'prose';
		await a.sync();
		assert.strictEqual(readFileSync(join(shared.home, 'config.json'), 'utf8'), '{ "komit.language": ');
		assert.strictEqual(a.warnings.length, 1);
		shared.write({ 'komit.language': 'French' });
		await a.sync();
		assert.deepStrictEqual(a.settings, { 'komit.language': 'French', 'komit.bodyStyle': 'prose' });
	});
	test('a deleted file is made again', async () => {
		const [a] = await pair({ 'komit.language': 'Dutch' });
		shared.remove();
		await a.sync();
		assert.deepStrictEqual(shared.read(), { 'komit.language': 'Dutch' });
	});
	test('unknown settings stay in the file, and wrong types are ignored', async () => {
		const [a] = await pair({ 'komit.language': 'Dutch', 'komit.timeoutSeconds': 5 });
		shared.write({ 'komit.future': 1, 'komit.language': 'French', 'komit.timeoutSeconds': 'soon' });
		await a.sync();
		assert.deepStrictEqual(a.settings, { 'komit.language': 'French', 'komit.timeoutSeconds': 5 } as Settings);
		a.settings['komit.bodyStyle'] = 'prose';
		await a.sync();
		assert.deepStrictEqual(shared.read(), { 'komit.future': 1, 'komit.language': 'French', 'komit.timeoutSeconds': 'soon', 'komit.bodyStyle': 'prose' });
	});
	test('a setting the editor refused is tried again, not taken as a change of its own', async () => {
		const [a, b] = await pair({ 'komit.language': 'Dutch' });
		a.settings['komit.language'] = 'French';
		await a.sync();
		b.refuse = 'komit.language';
		await b.sync();
		assert.strictEqual(shared.read()['komit.language'], 'French');
		b.refuse = undefined;
		await b.sync();
		assert.strictEqual(b.settings['komit.language'], 'French');
	});
	test('editors that write at the same moment lose nothing', async () => {
		const start = { 'komit.providers': [provider('start')] };
		const all = Array.from({ length: 6 }, () => editor());
		all[0].settings = structuredClone(start);
		for (const e of all) {
			await e.sync();
		}
		all.forEach((e, i) => { e.settings['komit.providers'] = [provider('start'), provider(`p${i}`)]; });
		await Promise.all(all.map(e => e.sync()));
		const ids = (shared.read()['komit.providers'] as { id: string }[]).map(p => p.id).sort();
		assert.deepStrictEqual(ids, ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'start']);
	});
	test('follows a symlink instead of replacing it', async function () {
		if (process.platform === 'win32') {
			this.skip();
		}
		const real = join(shared.home, 'dotfiles.json');
		writeFileSync(real, '{}');
		symlinkSync(real, join(shared.home, 'config.json'));
		await editor({ 'komit.language': 'Dutch' }).sync();
		assert.ok(lstatSync(join(shared.home, 'config.json')).isSymbolicLink());
		assert.deepStrictEqual(JSON.parse(readFileSync(real, 'utf8')), { 'komit.language': 'Dutch' });
	});
	test('an open editor notices a change to the file', async () => {
		const a = editor({ 'komit.language': 'Dutch' });
		await a.open().start();
		shared.write({ 'komit.language': 'French' });
		await until(() => a.settings['komit.language'] === 'French');
	});
	test('reads and writes the real settings of an editor', async () => {
		const state = new Map<string, unknown>();
		const context = { extension: vscode.extensions.getExtension('ariefsn.komit'), globalState: state } as unknown as vscode.ExtensionContext;
		const host = editorSettings(context, async () => undefined);
		const keys = ['komit.excludeGlobs', 'komit.excludeGlobs.additional', 'komit.limits.bodyBullets'];
		try {
			await host.write(keys[1], ['*.x']);
			assert.deepStrictEqual(host.read()[keys[1]], ['*.x']);
			assert.ok(!(keys[0] in host.read()));
			const { excludeGlobs } = diffFilters();
			assert.ok(excludeGlobs.includes('**/.env') && excludeGlobs.includes('*.x'), 'an extra exclusion keeps the default ones');
			state.set('komit.syncedSettings', host.read());
			await host.write(keys[0], ['*.y']);
			// The editor hides the first one now, which must not pass for a reset.
			await host.write(keys[2], [1, 2]);
			assert.deepStrictEqual(keys.map(key => host.read()[key]), [['*.y'], ['*.x'], [1, 2]]);
			assert.ok(host.accepts(keys[2], [1]) && !host.accepts(keys[2], 1) && !host.knows('komit.toString'));
		} finally {
			for (const key of keys) {
				await host.write(key, undefined);
			}
		}
	});
});
