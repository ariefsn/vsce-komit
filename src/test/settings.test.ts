import * as assert from 'assert';
import { fromForm, toForm } from '../core/setting-values';
import { FORM_SETTINGS, type Setting } from '../core/settings-table';
import { cliArgs, takesModel } from '../providers/cli-model';
import { CLI_PRESETS } from '../providers/presets';
import type { ProviderProfile } from '../providers/types';

suite('models for CLI providers', () => {
	const args = (id: string, extra: Partial<ProviderProfile> = {}) =>
		cliArgs({ ...CLI_PRESETS.find(p => p.id === id)!, model: 'm1', ...extra });

	test('passes the model the way each CLI wants it', () => {
		assert.deepStrictEqual(args('claude-cli'), ['-p', '--model', 'm1']);
		assert.deepStrictEqual(args('codex-cli'), ['exec', '-m', 'm1']);
		assert.deepStrictEqual(args('gemini-cli'), ['-m', 'm1', '-p']);
		assert.deepStrictEqual(args('opencode-cli'), ['run', '-m', 'm1']);
	});
	test('changes nothing without a model, or when one is given by hand', () => {
		assert.deepStrictEqual(args('claude-cli', { model: undefined }), ['-p']);
		assert.deepStrictEqual(args('claude-cli', { extraArgs: ['--model=x'] }), ['-p', '--model=x']);
		assert.deepStrictEqual(args('codex-cli', { extraArgs: ['-m', 'x'] }), ['exec', '-m', 'x']);
	});
	test('recognizes a CLI by the end of its path', () => {
		assert.deepStrictEqual(args('claude-cli', { command: '/opt/my tools/claude' }), ['-p', '--model', 'm1']);
		assert.deepStrictEqual(args('claude-cli', { command: 'C:\\bin\\claude.cmd' }), ['-p', '--model', 'm1']);
	});
	test('leaves an unknown CLI alone unless told how', () => {
		const mine: ProviderProfile = { id: 'x', label: 'X', type: 'cli', command: 'mine', model: 'm1' };
		assert.strictEqual(takesModel(mine), false);
		assert.deepStrictEqual(cliArgs(mine), []);
		assert.deepStrictEqual(cliArgs({ ...mine, modelArgs: ['--llm={model}'] }), ['--llm=m1']);
	});
});

suite('settings form', () => {
	const setting = (key: string) => FORM_SETTINGS.find(s => s.key === key) as Setting;
	const read = (key: string, input: unknown) => fromForm(setting(key), input);

	test('reads each kind of value', () => {
		assert.deepStrictEqual(read('conventionalCommits', false), { value: false });
		assert.deepStrictEqual(read('bodyStyle', 'prose'), { value: 'prose' });
		assert.deepStrictEqual(read('timeoutSeconds', ' 30 '), { value: 30 });
		assert.deepStrictEqual(read('limits.bodyBullets', '2 - 4'), { value: [2, 4] });
		assert.deepStrictEqual(read('limits.bodyBullets', '3-3'), { value: [3] });
		assert.deepStrictEqual(read('commitTypes', 'feat\n\n fix '), { value: ['feat', 'fix'] });
		assert.deepStrictEqual(read('prompt', 'a\n\nb\n'), { value: 'a\n\nb\n' });
	});
	test('takes an empty field as the default, and 0 where it means something', () => {
		assert.deepStrictEqual(read('timeoutSeconds', ''), { value: undefined });
		assert.deepStrictEqual(read('prompt', '  '), { value: undefined });
		assert.deepStrictEqual(read('limits.messageChars', '0'), { value: 0 });
	});
	test('turns down what the setting cannot hold', () => {
		for (const [key, input] of [['timeoutSeconds', '0'], ['maxOutputTokens', '10'], ['limits.bodyBullets', '4-2'],
			['bodyStyle', 'poem'], ['signature', 'not a trailer'], ['conventionalCommits', 'yes'], ['language', 5]] as const) {
			assert.ok('problem' in read(key, input), `${key}: ${String(input)}`);
		}
	});
	test('shows a value the way it is typed', () => {
		assert.strictEqual(toForm(setting('limits.bodyBullets'), [2, 4]), '2-4');
		assert.strictEqual(toForm(setting('commitTypes'), ['a', 'b']), 'a\nb');
		assert.strictEqual(toForm(setting('prompt'), undefined), '');
	});
	test('leaves providers and agent permissions to their own controls', () => {
		const keys = FORM_SETTINGS.map(s => s.key);
		assert.ok(!keys.some(k => k === '' || k === 'providers' || k === 'activeProvider' || k.startsWith('agent.')));
		assert.ok(keys.includes('prompt') && keys.includes('signature'));
	});
});
