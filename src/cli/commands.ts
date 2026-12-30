/**
 * Every command and option, in one place: the parser, --help and the completion
 * of the shells are all made from this. It must stay free of other imports.
 */

export interface Option {
	about: string;
	short?: string;
	/** What the value is, for an option that takes one. */
	value?: 'path' | 'text' | 'branch' | 'draft';
}

export interface Command {
	about: string;
	options: string[];
	/** Words that can follow, such as `create` after `pr`. */
	next?: string[];
	more?: string;
	examples?: string[];
}

export const OPTIONS = {
	repo: { value: 'path', about: 'Repository to work in, instead of the current folder' },
	hint: { value: 'text', about: 'What the change is for' },
	message: { value: 'text', short: 'm', about: 'Use this message instead of a generated one' },
	all: { short: 'a', about: 'Stage changed and deleted files first, but no new ones' },
	amend: { about: 'Change the last commit instead of making a new one' },
	'no-hooks': { about: 'Skip every Git hook' },
	'no-verify': { about: 'Same as --no-hooks' },
	push: { about: 'Push afterwards' },
	base: { value: 'branch', about: 'Branch to compare against' },
	title: { value: 'text', about: 'Use this title' },
	body: { value: 'text', about: 'Use this description' },
	draft: { about: 'Open it as a draft' },
	id: { value: 'draft', about: 'Use a draft that an editor window has made' },
	json: { about: 'Print the result as JSON' },
	help: { short: 'h', about: 'Show help' },
	version: { short: 'v', about: 'Show the version' },
} satisfies Record<string, Option>;

export type OptionName = keyof typeof OPTIONS;

export const COMMANDS: Record<string, Command> = {
	'': {
		about: 'Write a message for the staged changes, then commit it',
		options: ['hint', 'repo', 'json'],
		more: 'Shows the message and lets you commit, edit, regenerate or cancel. When nothing is staged, it offers to stage everything.',
		examples: ['komit', 'komit --hint "customers asked for a dark theme"'],
	},
	message: {
		about: 'Only write the message, and print it',
		options: ['hint', 'repo', 'json'],
		more: 'The message is the only thing on stdout, so it can be piped.',
		examples: ['komit message | pbcopy', 'komit message --json'],
	},
	commit: {
		about: 'The same as komit, with options',
		options: ['hint', 'message', 'all', 'amend', 'no-hooks', 'no-verify', 'push', 'id', 'repo', 'json'],
		more: 'With --message it commits right away, without asking a provider or you. --amend starts from the message of the last commit, and refuses one that is already on a remote.',
		examples: ['komit commit -a', 'komit commit -m "fix: typo" --push', 'komit commit --amend'],
	},
	undo: {
		about: 'Take the last commit back; its changes stay staged',
		options: ['repo', 'json'],
		more: 'Prints the message of that commit. Refuses a merge, the first commit, and a commit that is already on a remote.',
		examples: ['komit undo'],
	},
	push: {
		about: 'Push the branch. Never forces',
		options: ['repo'],
		more: 'Asks before it publishes a branch that is not on a remote yet. When a pre-push hook refuses, it offers to go on without hooks.',
		examples: ['komit push'],
	},
	pr: {
		about: 'Write a pull request title and description',
		options: ['base', 'repo', 'json'],
		next: ['create'],
		more: 'Describes the commits of this branch and prints the text. Creates nothing. The base is detected when --base is left out.',
		examples: ['komit pr', 'komit pr --base develop'],
	},
	'pr create': {
		about: 'Write one and open the PR or MR',
		options: ['base', 'title', 'body', 'draft', 'id', 'repo', 'json'],
		more: 'Needs gh for GitHub or glab for GitLab, logged in. Shows the text first, and pushes the branch if needed. Prints the link.',
		examples: ['komit pr create', 'komit pr create --draft --base develop'],
	},
	completion: {
		about: 'Set up completion with Tab for bash, zsh and Oh My Zsh',
		options: [],
		next: ['bash', 'zsh'],
		more: 'Without a shell it says how to set it up. With one it prints the script.',
		examples: ['komit completion', 'source <(komit completion bash)'],
	},
	'completion bash': { about: 'Print the completion script for bash', options: [] },
	'completion zsh': { about: 'Print the completion script for zsh', options: [] },
	mcp: {
		about: 'Run as an MCP server over stdio',
		options: ['repo'],
		more: 'For AI agents. "Komit: Connect AI Agents" in the editor sets this up.',
	},
};
