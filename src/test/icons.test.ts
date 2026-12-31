import * as assert from 'assert';
import * as vscode from 'vscode';
import { iconMatcher, languageMatcher, type ThemeFile } from '../panel/icon-match';
import { IconTheme } from '../panel/icon-theme';

suite('file icons', () => {
	const languages = languageMatcher([
		{ id: 'typescript', extensions: ['.ts'] }, { id: 'json', extensions: ['.json'], filenames: ['.babelrc'] },
		{ id: 'jsonc', filenamePatterns: ['tsconfig.*.json', '**/deep/*.x'] },
	], { '*.TPL': 'html' });
	const theme: ThemeFile = {
		file: 'default', fileNames: { 'Package.json': 'npm' }, fileExtensions: { 'spec.ts': 'test', png: 'image', gitignore: 'git' },
		languageIds: { typescript: 'ts', html: 'html', jsonc: 'jsonc' }, light: { file: 'default-light', fileExtensions: { png: 'image-light' } },
	};

	test('goes by name, then the longest ending, then the language', () => {
		const find = iconMatcher(theme, 'dark', languages);
		const icons = ['package.json', 'a.spec.ts', 'a.b.ts', 'A.PNG', '.gitignore', 'x.tpl', 'tsconfig.app.json', 'other.json', 'Makefile', 'dot.'].map(find);
		assert.deepStrictEqual(icons, ['npm', 'test', 'ts', 'image', 'git', 'html', 'jsonc', 'default', 'default', 'default']);
	});
	test('a light theme changes what it names, and leaves the rest', () => {
		const find = iconMatcher(theme, 'light', languages);
		assert.deepStrictEqual(['a.png', 'a.ts', 'none'].map(find), ['image-light', 'ts', 'default-light']);
		assert.strictEqual(iconMatcher({}, 'highContrast', languages)('a.ts'), undefined);
	});

	suite('from the editor', () => {
		const choose = (id: string | null | undefined) =>
			vscode.workspace.getConfiguration('workbench').update('iconTheme', id, vscode.ConfigurationTarget.Global);
		const describe = () => new IconTheme().describe(['a.ts', 'b.go', 'A.ts', 'c.png'], uri => uri.toString());
		teardown(() => choose(undefined));

		test('reads Seti, which draws with a font and knows TypeScript by its language', async () => {
			await choose('vs-seti');
			const set = (await describe())!;
			assert.deepStrictEqual(Object.keys(set.files), ['a.ts', 'b.go', 'c.png']);
			assert.match(set.files['a.ts'], /typescript/);
			assert.match(set.files['b.go'], /go/);
			assert.strictEqual(set.icons[set.files['a.ts']].character?.length, 1);
			assert.strictEqual(set.fonts.length, 1);
			assert.match(set.fonts[0].src, /theme-seti\/icons\/seti\.woff"\) format\("woff"\)/);
		});
		test('shows none without a theme, or with one that is gone', async () => {
			await choose(null);
			assert.strictEqual(await describe(), undefined);
			await choose('no-such-theme');
			assert.strictEqual(await describe(), undefined);
		});
	});
});
