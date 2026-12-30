import { parseArgs } from 'node:util';

export const HELP = `Commit messages and pull requests from any shell or AI agent, with the settings
and API keys of the Komit extension.

  komit                        Write a message for the staged changes, then commit it
  komit message                Only write the message, and print it
  komit commit                 The same as komit, with options
  komit undo                   Take the last commit back; its changes stay staged
  komit push                   Push the branch. Never forces
  komit pr                     Write a pull request title and description
  komit pr create              Write one and open the PR or MR
  komit mcp                    Run as an MCP server over stdio

Options
  --repo <path>      Repository to work in (default: the current folder)
  --hint <text>      message, commit: what the change is for
  -m, --message <t>  commit: use this text instead of a generated one
  -a, --all          commit: stage changed and deleted files first
  --amend            commit: change the last commit instead
  --no-hooks         commit: skip every hook (also --no-verify)
  --push             commit: push afterwards
  --base <branch>    pr: branch to compare against
  --title <text>     pr create: use this title
  --body <text>      pr create: use this description
  --draft            pr create: open it as a draft
  --json             Print the result as JSON
  --id <draft>       commit, pr create: use a draft an editor window has made

Nothing is committed or created before you agree. Scripts and AI agents ask in the
editor that has the repository open; without one, they can only write text, unless
komit.agent.commit or komit.agent.createPr is "allow".

KOMIT_API_KEY is used instead of the key in the system keychain when it is set.
`;

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;

const OPTIONS = {
	repo: text, id: text, hint: text, base: text, title: text, body: text,
	message: { ...text, short: 'm' }, all: { ...flag, short: 'a' },
	amend: flag, 'no-hooks': flag, 'no-verify': flag, push: flag, draft: flag, json: flag,
	help: { ...flag, short: 'h' }, version: { ...flag, short: 'v' },
} as const;

const COMMON = ['repo', 'json'];
const PR_CREATE = ['base', 'title', 'body', 'draft', 'id'];
/** What each command understands, so that a misplaced option is not silently dropped. */
const USES: Record<string, string[]> = {
	'': ['hint'],
	message: ['hint'],
	commit: ['hint', 'message', 'all', 'amend', 'no-hooks', 'no-verify', 'push', 'id'],
	undo: [],
	push: [],
	pr: ['base'],
	'pr create': PR_CREATE,
	mcp: [],
};

export function readOptions(argv: string[]) {
	const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS });
	const command = positionals.join(' ');
	if (!values.help && !values.version) {
		if (!Object.hasOwn(USES, command)) {
			throw new Error(`Unknown command "${command}". Run "komit --help".`);
		}
		const extra = Object.keys(values).find(name => !COMMON.includes(name) && !USES[command].includes(name));
		if (extra) {
			throw new Error(`"komit${command && ` ${command}`}" has no option --${extra}. Run "komit --help".`);
		}
	}
	return { command, values };
}

export type Values = ReturnType<typeof readOptions>['values'];
