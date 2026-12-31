const esbuild = require("esbuild");

const { version, contributes } = require('./package.json');

/** What the command line needs to know about the settings, since it has no editor to ask. */
const settings = Object.fromEntries(Object.entries(contributes.configuration.properties)
	.map(([key, { type, default: value, enum: values }]) => [key, { type, default: value, enum: values }]));

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
	name: 'esbuild-problem-matcher',

	setup(build) {
		build.onStart(() => {
			console.log('[watch] build started');
		});
		build.onEnd((result) => {
			result.errors.forEach(({ text, location }) => {
				console.error(`✘ [ERROR] ${text}`);
				if (location) {
					console.error(`    ${location.file}:${location.line}:${location.column}:`);
				}
			});
			console.log('[watch] build finished');
		});
	},
};

async function main() {
	/** The same in the extension and its panel, which notices when the two do not belong together. */
	const define = { KOMIT_BUILD: JSON.stringify(`${version}-${Date.now()}`) };
	const common = {
		bundle: true,
		minify: production,
		sourcemap: !production,
		sourcesContent: false,
		logLevel: 'silent',
		outdir: 'dist',
		plugins: [
			/* add to the end of plugins array */
			esbuildProblemMatcherPlugin,
		],
	};
	const contexts = await Promise.all([
		esbuild.context({
			...common,
			entryPoints: { extension: 'src/extension.ts' },
			define,
			format: 'cjs',
			platform: 'node',
			target: 'node18',
			// The other build of jsonc-parser loads its parts in a way that cannot be bundled.
			mainFields: ['module', 'main'],
			external: ['vscode'],
		}),
		esbuild.context({
			...common,
			// The `komit` command. It runs outside the editor, with a stand-in for the editor's API.
			entryPoints: { agent: 'src/cli/index.ts' },
			format: 'cjs',
			platform: 'node',
			target: 'node18',
			mainFields: ['module', 'main'],
			define: { KOMIT_VERSION: JSON.stringify(version), KOMIT_SETTINGS: JSON.stringify(settings) },
			alias: { vscode: './src/cli/vscode/index.ts' },
		}),
		esbuild.context({
			...common,
			entryPoints: { webview: 'src/webview/main.ts' },
			define,
			format: 'iife',
			platform: 'browser',
			// RSCode and other editors draw the panel with WebKit instead of Chromium.
			target: ['chrome114', 'safari16'],
		}),
	]);
	if (watch) {
		await Promise.all(contexts.map(ctx => ctx.watch()));
	} else {
		await Promise.all(contexts.map(ctx => ctx.rebuild()));
		await Promise.all(contexts.map(ctx => ctx.dispose()));
	}
}

main().catch(e => {
	console.error(e);
	process.exit(1);
});
