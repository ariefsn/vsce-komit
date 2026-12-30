// ESLint's max-lines does not read stylesheets, so this applies the same limit to them.
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const MAX_LINES = 300;
const dir = join(__dirname, '..', 'src', 'webview', 'styles');

for (const name of readdirSync(dir)) {
	const lines = readFileSync(join(dir, name), 'utf8').trimEnd().split('\n').length;
	if (lines > MAX_LINES) {
		console.error(`src/webview/styles/${name}: ${lines} lines, the limit is ${MAX_LINES}`);
		process.exitCode = 1;
	}
}
