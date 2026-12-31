/**
 * Every command and option, in one place: the parser, --help and the completion
 * of the shells are all made from this. It must stay free of other imports.
 */

export interface Option {
	about: string;
	short?: string;
	/** What the value is, for an option that takes one. */
	value?: 'path' | 'text' | 'branch' | 'draft' | 'number' | 'task' | 'effort';
	/** The only values it takes. */
	choices?: string[];
}

export interface Argument {
	/** What it is, which is also how the shells know what to offer. */
	kind: 'setting' | 'value' | 'provider' | 'preset' | 'branch' | 'stash' | 'path' | 'tag';
	optional?: boolean;
	/** Takes every word that follows. */
	many?: boolean;
}

export interface Command {
	about: string;
	options: string[];
	/** Words that can follow, such as `create` after `pr`. */
	next?: string[];
	/** What follows the command itself. */
	args?: Argument[];
	/** What an option does here, where that differs. */
	means?: Record<string, string>;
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
	create: { value: 'text', short: 'c', about: 'Create this branch at the current commit' },
	untracked: { short: 'u', about: 'Include new files' },
	staged: { about: 'Only what is staged' },
	limit: { value: 'number', short: 'n', about: 'How many commits to show' },
	at: { value: 'text', about: 'Tag this commit instead of the last one' },
	remote: { about: 'Look at the remote as well' },
	name: { value: 'text', about: 'Name of the provider' },
	url: { value: 'text', about: 'Base URL of its API' },
	model: { value: 'text', about: 'Model it uses' },
	'max-tokens': { value: 'number', about: 'Output token budget' },
	'reasoning-effort': { value: 'effort', choices: ['low', 'medium', 'high'], about: 'How much a reasoning model thinks' },
	'extra-body': { value: 'text', about: 'More fields to send to the API, as a JSON object' },
	'message-chars': { value: 'number', about: 'Most characters in a commit message, 0 for no limit' },
	for: { value: 'task', choices: ['commit', 'pr'], about: 'Only for commit messages, or only for pull requests' },
	remove: { about: 'Remove the stored key' },
	ids: { about: 'Print only the ids' },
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
	split: {
		about: 'Divide your changes into several commits',
		options: ['hint', 'repo', 'json'],
		more: 'Uses what is staged, or everything when nothing is. Shows the commits first, and lets you edit them as text: messages, files and order. With --json it only prints them.',
		examples: ['komit split', 'komit split --hint "keep the refactoring apart"'],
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
	pull: {
		about: 'Bring in the commits of the remote branch',
		options: ['repo'],
		more: 'Follows pull.rebase and pull.ff of Git. When both sides have commits and neither is set, it asks whether to merge or rebase.',
		examples: ['komit pull'],
	},
	fetch: {
		about: 'See what is new on the remote, without changing your files',
		options: ['repo'],
		examples: ['komit fetch'],
	},
	switch: {
		about: 'Switch to another branch, or create one',
		options: ['create', 'repo'],
		args: [{ kind: 'branch', optional: true }],
		more: 'Without a branch it shows a list to pick from, and - goes back to the one before. Changes that are in the way go into a stash, if you agree.',
		examples: ['komit switch', 'komit switch develop', 'komit switch -c feat/dark-theme', 'komit switch -'],
	},
	stash: {
		about: 'Put changes away, and bring them back',
		options: ['message', 'untracked', 'staged', 'repo'],
		next: ['list', 'show', 'apply', 'pop', 'drop'],
		means: { message: 'A name to recognize it by' },
		more: 'Without an action it stashes changed and deleted files.',
		examples: ['komit stash', 'komit stash -u -m "cart work"', 'komit stash pop'],
	},
	'stash list': { about: 'Show the stashes, with their numbers', options: ['repo', 'json'] },
	'stash show': { about: 'Show the files in a stash', options: ['repo', 'json'], args: [{ kind: 'stash', optional: true }] },
	'stash apply': { about: 'Bring the changes back and keep the stash', options: ['repo'], args: [{ kind: 'stash', optional: true }] },
	'stash pop': {
		about: 'Bring the changes back and drop the stash',
		options: ['repo'],
		args: [{ kind: 'stash', optional: true }],
		more: 'Takes the latest one, or the number you give. A stash that does not fit is kept.',
		examples: ['komit stash pop', 'komit stash pop 2'],
	},
	'stash drop': {
		about: 'Throw a stash away, after asking',
		options: ['all', 'repo'],
		args: [{ kind: 'stash', optional: true }],
		means: { all: 'Drop every stash' },
		more: 'Prints how to bring it back.',
	},
	discard: {
		about: 'Throw away changes that are not staged, after asking',
		options: ['repo'],
		args: [{ kind: 'path', optional: true, many: true }],
		more: 'Takes files and folders, or everything when none are given. New files and what is staged are left alone. Prints how to bring the changes back.',
		examples: ['komit discard src/cart', 'komit discard'],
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
	graph: {
		about: 'Show the history with its branches',
		options: ['all', 'limit', 'repo', 'json'],
		means: { all: 'Every branch, not only this one' },
		more: 'Changes nothing. An arrow marks commits that are on no remote yet. Shows 30 commits unless --limit says otherwise.',
		examples: ['komit graph', 'komit graph --all -n 100', 'komit graph | less'],
	},
	tag: {
		about: 'Create, show, push and delete tags',
		options: ['message', 'at', 'repo'],
		next: ['list', 'push', 'delete'],
		args: [{ kind: 'tag', optional: true }],
		means: { message: 'Message of the tag, which then also keeps who made it and when' },
		more: 'With a name it creates that tag here, and nowhere else until you push it. Without one it lists your tags.',
		examples: ['komit tag', 'komit tag v1.2.0 -m "Dark theme"', 'komit tag v1.1.1 --at 1f3a9c2'],
	},
	'tag list': { about: 'Show the tags', options: ['remote', 'repo', 'json'], examples: ['komit tag list --remote'] },
	'tag push': {
		about: 'Push a tag, after asking. Never replaces one',
		options: ['all', 'repo'],
		args: [{ kind: 'tag', optional: true }],
		means: { all: 'Every tag the remote does not have' },
		more: 'Tells you when the repository has workflows that a tag may start, such as a release.',
		examples: ['komit tag push v1.2.0', 'komit tag push --all'],
	},
	'tag delete': {
		about: 'Delete a tag here, or on the remote, after asking',
		options: ['remote', 'repo'],
		args: [{ kind: 'tag' }],
		means: { remote: 'Delete it on the remote instead. The one here stays' },
		examples: ['komit tag delete v1.2.0', 'komit tag delete v1.2.0 --remote'],
	},
	config: {
		about: 'Show and change your settings',
		options: [],
		next: ['list', 'get', 'set', 'unset'],
		more: 'These are the settings of the Komit panel. An open editor follows a change right away.',
		examples: ['komit config list', 'komit config set bodyStyle prose', 'komit config unset bodyStyle'],
	},
	'config list': { about: 'Show every setting. A star marks what you changed', options: ['json'] },
	'config get': { about: 'Print one setting', options: ['json'], args: [{ kind: 'setting' }], examples: ['komit config get language'] },
	'config set': {
		about: 'Change a setting for all your projects',
		options: [],
		args: [{ kind: 'setting' }, { kind: 'value', many: true }],
		more: 'A list takes each item as a word of its own, and replaces what was there. Use - to read the value from stdin, for a long prompt.',
		examples: ['komit config set language Indonesian', 'komit config set limits.bodyBullets 2-4', "komit config set excludeGlobs.additional '**/*.svg' '**/fixtures/**'", 'komit config set prompt - < prompt.md'],
	},
	'config unset': { about: 'Go back to the default', options: [], args: [{ kind: 'setting' }] },
	provider: {
		about: 'Show, add and change AI providers',
		options: [],
		next: ['list', 'add', 'edit', 'use', 'key', 'remove'],
		examples: ['komit provider add', 'komit provider list', 'komit provider use openai'],
	},
	'provider list': { about: 'Show your providers. A star marks the active one', options: ['ids', 'json'] },
	'provider add': {
		about: 'Add a provider and make it the active one',
		options: ['name', 'url', 'model'],
		args: [{ kind: 'preset', optional: true }],
		more: 'Asks for what it needs. With --name and --url it adds any OpenAI-compatible API. The key is typed where nobody can see it, or read from stdin.',
		examples: ['komit provider add', 'komit provider add claude-cli', 'pass show openai | komit provider add openai --model gpt-5-mini', 'komit provider add --name Gateway --url https://example.com/v1'],
	},
	'provider edit': {
		about: 'Change a provider',
		options: ['name', 'url', 'model', 'max-tokens', 'reasoning-effort', 'extra-body', 'message-chars'],
		args: [{ kind: 'provider' }],
		more: 'An empty value goes back to the default.',
		examples: ['komit provider edit openai --model gpt-5-mini', 'komit provider edit openai --max-tokens ""'],
	},
	'provider use': {
		about: 'Make a provider the active one',
		options: ['for'],
		args: [{ kind: 'provider', optional: true }],
		more: 'With --for it is used for just that. Leave the provider out then to follow the active one again.',
		examples: ['komit provider use openai', 'komit provider use claude-cli --for pr', 'komit provider use --for pr'],
	},
	'provider key': {
		about: 'Set or remove the API key of a provider',
		options: ['remove'],
		args: [{ kind: 'provider' }],
		more: 'The key goes to the system keychain. Type it where nobody can see it, or pipe it in. It is never an argument, because other programs can read those.',
		examples: ['komit provider key openai', 'pass show openai | komit provider key openai'],
	},
	'provider remove': { about: 'Remove a provider and its API key', options: [], args: [{ kind: 'provider' }] },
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
