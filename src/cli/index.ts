import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { call } from '../agent/client';
import { serveMcp } from '../agent/mcp/server';
import type { Method, Params, Result } from '../agent/protocol';

declare const KOMIT_VERSION: string;

/** This file is installed as <home>/agent.js, so the home needs no configuration. */
const home = process.env.KOMIT_HOME || dirname(__filename);

const HELP = `Komit ${KOMIT_VERSION}: commit messages and pull requests, from any shell or AI agent.
The repository has to be open in an editor that has the Komit extension.

  komit message                Write a message for the staged changes
  komit commit                 Write one and commit, after you confirm in the editor
  komit commit --id <draft>    Commit an earlier draft
  komit pr                     Write a pull request title and description
  komit pr create              Write one and open the PR or MR, after you confirm
  komit pr create --id <draft> Open an earlier draft
  komit mcp                    Run as an MCP server over stdio

Options
  --repo <path>      Repository to work in (default: the current folder)
  --hint <text>      message, commit: what the change is for
  -m, --message <t>  commit: use this text instead of the generated one (with --id)
  --base <branch>    pr: branch to compare against
  --title <text>     pr create: replace the generated title
  --body <text>      pr create: replace the generated description
  --draft            pr create: open it as a draft
  --json             Print the result as JSON
`;

async function main(argv: string[]): Promise<void> {
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			repo: { type: 'string' },
			id: { type: 'string' },
			hint: { type: 'string' },
			message: { type: 'string', short: 'm' },
			base: { type: 'string' },
			title: { type: 'string' },
			body: { type: 'string' },
			draft: { type: 'boolean' },
			json: { type: 'boolean' },
			help: { type: 'boolean', short: 'h' },
			version: { type: 'boolean', short: 'v' },
		},
	});

	if (values.version) {
		console.log(KOMIT_VERSION);
		return;
	}
	const command = positionals.join(' ');
	if (values.help || !command) {
		console.log(HELP);
		return;
	}
	if (command === 'mcp') {
		return serveMcp(home, KOMIT_VERSION);
	}

	const path = values.repo;
	const ask = (method: Method, params: Params) => call(home, method, params);
	const print = (result: Result, text: string | undefined) => {
		console.log(values.json ? JSON.stringify(result, null, 2) : text);
		if (!values.json && result.draftId) {
			console.error(`\nDraft: ${result.draftId}`);
		}
	};

	switch (command) {
		case 'message': {
			const result = await ask('generateCommit', { path, hint: values.hint });
			return print(result, result.message);
		}
		case 'commit': {
			if (values.message !== undefined && !values.id) {
				throw new Error('--message replaces the text of a draft, so it needs --id. Run "komit message" first.');
			}
			const draftId = values.id ?? (await ask('generateCommit', { path, hint: values.hint })).draftId;
			const result = await ask('commit', { draftId, message: values.message });
			return print(result, `Committed ${result.commit?.slice(0, 7)} on ${result.branch}\n\n${result.message}`);
		}
		case 'pr': {
			const result = await ask('generatePr', { path, base: values.base });
			return print(result, `${result.title}\n\n${result.body}`);
		}
		case 'pr create': {
			const draftId = values.id ?? (await ask('generatePr', { path, base: values.base })).draftId;
			const result = await ask('createPr', { draftId, title: values.title, body: values.body, draft: values.draft });
			return print(result, [result.note, result.url].filter(Boolean).join('\n'));
		}
		default:
			throw new Error(`Unknown command "${command}". Run "komit --help".`);
	}
}

main(process.argv.slice(2)).catch(error => {
	console.error(`komit: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
});
