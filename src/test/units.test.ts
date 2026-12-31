import * as assert from 'assert';
import { firstLimit } from '../core/config';
import { withCodexTimeout } from '../agent/connect/codex';
import { mergeServers } from '../agent/connect/files';
import { launcherScript } from '../agent/launcher';
import { chooseEndpoint, type Endpoint, endpointOfDraft } from '../agent/protocol';
import { contains } from '../core/paths';
import { keepOwnAttribution } from '../generate/attribution';
import { splitPr } from '../generate/pr';
import { buildTree } from '../panel/tree';
import { fieldsFor, validateField, withField } from '../providers/fields';
import type { ProviderProfile } from '../providers/types';

const endpoint = (id: string, roots: string[], focusedAt = 0): Endpoint =>
	({ id, roots, focusedAt, pid: 1, socket: '', token: '' });

suite('choosing a window', () => {
	test('takes the closest enclosing folder', () => {
		const list = [endpoint('outer', ['/w']), endpoint('inner', ['/w/app'])];
		assert.strictEqual(chooseEndpoint(list, '/w/app/src')?.id, 'inner');
		assert.strictEqual(chooseEndpoint(list, '/w/other')?.id, 'outer');
		assert.strictEqual(chooseEndpoint(list, '/elsewhere'), undefined);
	});
	test('does not confuse folders that share a prefix', () => {
		assert.strictEqual(contains('/w/app', '/w/app-two'), false);
		assert.strictEqual(contains('/', '/w'), true);
	});
	test('breaks a tie by last focus', () => {
		assert.strictEqual(chooseEndpoint([endpoint('a', ['/w'], 1), endpoint('b', ['/w'], 2)], '/w')?.id, 'b');
	});
	test('reads the window from a draft id', () => assert.strictEqual(endpointOfDraft('abc.123'), 'abc'));
});

suite('agent configuration files', () => {
	test('adds and removes only the komit server', () => {
		const before = '{"theme":"x","mcpServers":{"other":{"url":"u"}}}';
		const added = JSON.parse(mergeServers(before, { command: 'k' }));
		assert.deepStrictEqual(added, { theme: 'x', mcpServers: { other: { url: 'u' }, komit: { command: 'k' } } });
		assert.deepStrictEqual(JSON.parse(mergeServers(JSON.stringify(added), undefined)), JSON.parse(before));
		assert.deepStrictEqual(JSON.parse(mergeServers('', { a: 1 })), { mcpServers: { komit: { a: 1 } } });
	});
	test('refuses a file it does not understand', () => {
		assert.throws(() => mergeServers('{ // comment\n}', {}));
		assert.throws(() => mergeServers('[]', {}));
		assert.throws(() => mergeServers('{"mcpServers":[]}', {}));
	});
	test('sets the Codex timeout once, in the right table', () => {
		const toml = '[mcp_servers.other]\ncommand = "o"\n\n[mcp_servers.komit]\ncommand = "k"\ntool_timeout_sec = 5\n\n[z]\na = 1\n';
		const next = withCodexTimeout(toml, 600);
		assert.strictEqual(next, '[mcp_servers.other]\ncommand = "o"\n\n[mcp_servers.komit]\ntool_timeout_sec = 600\ncommand = "k"\n\n[z]\na = 1\n');
		assert.strictEqual(withCodexTimeout(next, 600), next);
		assert.strictEqual(withCodexTimeout('[z]\n', 600), '[z]\n');
	});
	test('quotes awkward paths in the launcher', () => {
		assert.match(launcherScript('/A b/it\'s', '/x/agent.js', 'darwin'), /exec '\/A b\/it'\\''s' '\/x\/agent\.js' "\$@"/);
		assert.match(launcherScript('C:\\100%\\Code.exe', 'C:\\k\\agent.js', 'win32'), /"C:\\100%%\\Code\.exe" "C:\\k\\agent\.js" %\*/);
	});
});

suite('provider fields', () => {
	const openai: ProviderProfile = { id: 'x', label: 'X', type: 'openai', maxTokens: 900, reasoningEffort: 'low' };
	test('offers each type its own fields', () => {
		assert.deepStrictEqual(fieldsFor('cli'), ['label', 'model', 'messageChars']);
		assert.ok(fieldsFor('openai').includes('reasoningEffort'));
		assert.ok(!fieldsFor('anthropic').includes('reasoningEffort'));
	});
	test('saves, and clears back to the default', () => {
		assert.strictEqual(withField(openai, 'maxTokens', ' 2048 ').maxTokens, 2048);
		assert.ok(!('maxTokens' in withField(openai, 'maxTokens', '')));
		assert.ok(!('reasoningEffort' in withField(openai, 'reasoningEffort', '')));
		assert.strictEqual(withField(openai, 'messageChars', '0').messageChars, 0);
		assert.strictEqual(openai.maxTokens, 900);
	});
	test('keeps an extra body as an object, and drops an empty one', () => {
		const extra = withField(openai, 'extraBody', ' {"thinking": {"type": "disabled"}} ');
		assert.deepStrictEqual(extra.extraBody, { thinking: { type: 'disabled' } });
		assert.ok(!('extraBody' in withField(extra, 'extraBody', '')));
		assert.ok(!('extraBody' in withField(extra, 'extraBody', '{}')));
		for (const bad of ['{', '[1]', '"x"', 'null', '5']) {
			assert.ok(validateField('extraBody', bad), bad);
		}
	});
	test('the message length of the workspace wins, then the provider, then the user', () => {
		const [X, Y, user] = [300, undefined, 500];
		assert.deepStrictEqual([firstLimit(72, X, user), firstLimit(72, Y, user)], [72, 72]);
		assert.deepStrictEqual([firstLimit(undefined, X, user), firstLimit(undefined, Y, user)], [300, 500]);
		assert.strictEqual(firstLimit(0, X, user), 0, 'no limit is a choice too');
		assert.strictEqual(firstLimit(-1, 'x', 1.5), 0);
	});
	test('turns down bad values', () => {
		assert.ok(validateField('maxTokens', '10'));
		assert.ok(validateField('messageChars', '-1'));
		assert.ok(validateField('baseUrl', 'nope'));
		assert.ok(validateField('reasoningEffort', 'extreme'));
		assert.throws(() => withField(openai, 'label', '  '));
		assert.throws(() => withField({ id: 'c', label: 'C', type: 'cli' }, 'baseUrl', 'https://a.test'));
	});
});

suite('file tree', () => {
	const file = (path: string) => {
		const cut = path.lastIndexOf('/');
		return { name: path.slice(cut + 1), folder: cut === -1 ? '' : path.slice(0, cut) };
	};
	const names = (paths: string[]) => {
		const show = (node: ReturnType<typeof buildTree>): unknown[] =>
			[...node.folders.map(f => ({ [`${f.name} ${f.count}`]: show(f) })), ...node.files.map(f => f.name)];
		return show(buildTree(paths.map(file)));
	};
	test('puts folders first and sorts by name', () => {
		assert.deepStrictEqual(names(['z.ts', 'b/x.ts', 'a10.ts', 'a/y.ts', 'a2.ts']), [{ 'a 1': ['y.ts'] }, { 'b 1': ['x.ts'] }, 'a2.ts', 'a10.ts', 'z.ts']);
	});
	test('joins folders that hold nothing but one other folder', () => {
		assert.deepStrictEqual(names(['a/b/c/x.ts', 'a/b/c/y.ts']), [{ 'a/b/c 2': ['x.ts', 'y.ts'] }]);
		assert.deepStrictEqual(names(['a/b/x.ts', 'a/y.ts']), [{ 'a 2': [{ 'b 1': ['x.ts'] }, 'y.ts'] }]);
		assert.strictEqual(buildTree([file('a/b/x.ts')]).folders[0].path, 'a/b');
	});
	test('keeps folders that share a prefix apart', () => {
		assert.deepStrictEqual(names(['src/git/a', 'src/git-two/b']), [{ 'src 2': [{ 'git 1': ['a'] }, { 'git-two 1': ['b'] }] }]);
	});
	test('is empty without files', () => assert.deepStrictEqual(buildTree([]), { folders: [], files: [] }));
});

suite('text from agents', () => {
	test('drops the credit an agent adds but keeps the configured trailer', () => {
		const own = 'fix: a\n\nCo-authored-by: Me <me@a.test>';
		assert.strictEqual(
			keepOwnAttribution('fix: b\n\nCo-authored-by: Me <me@a.test>\nCo-Authored-By: Claude <x@y.test>', own),
			'fix: b\n\nCo-authored-by: Me <me@a.test>');
	});
	test('splits a description into title and body', () => {
		assert.deepStrictEqual(splitPr('# feat: a\n\n## Summary\n- b'), { title: 'feat: a', body: '## Summary\n- b' });
		assert.deepStrictEqual(splitPr('**Title: x**'), { title: 'Title: x', body: '' });
		assert.deepStrictEqual(splitPr('only'), { title: 'only', body: '' });
	});
});
