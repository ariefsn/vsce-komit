import { parseArgs } from 'node:util';
import { COMMANDS, type Option, type OptionName, OPTIONS } from './commands';

const FOOTER = `Nothing is committed or created before you agree. Scripts and AI agents ask in the
editor that has the repository open; without one, they can only write text, unless
komit.agent.commit or komit.agent.createPr is "allow".

Environment
  KOMIT_API_KEY      Used instead of the API key in the system keychain
  KOMIT_DEBUG        Set to 1 to print details of errors and what was trimmed

"komit <command> --help" tells more about a command. Everything is explained at
https://github.com/ariefsn/vsce-komit/blob/main/CLI.md
`;

/** How an argument is written in the usage line. */
export function usage(name: string): string {
	const { next, args = [] } = COMMANDS[name];
	const words = args.map(({ kind, optional, many }) => {
		const word = `<${kind}>${many ? '…' : ''}`;
		return optional ? `[${word}]` : word;
	});
	return ['komit', name, next && `[${next.join(' | ')}]`, ...words].filter(Boolean).join(' ');
}

/** Breaks lines at a width every terminal has. */
function wrap(text: string): string {
	return text.replace(/(.{1,80})(?: +|$)/g, '$1\n').trimEnd();
}

function optionLines(names: string[], means: Record<string, string> = {}): string {
	const rows = names.map(name => {
		const { short, value, about } = OPTIONS[name as OptionName] as Option;
		return [`  ${short ? `-${short}, ` : '    '}--${name}${value ? ` <${value}>` : ''}`, means[name] ?? about];
	});
	const width = Math.max(...rows.map(([left]) => left.length)) + 3;
	return rows.map(([left, about]) => left.padEnd(width) + about).join('\n');
}

export function help(command: string): string {
	if (!command) {
		const commands = Object.entries(COMMANDS).filter(([name]) => name === 'pr create' || !name.includes(' '))
			.map(([name, { about }]) => `  ${`komit ${name}`.padEnd(20)}${about}`);
		return [
			wrap('Commit messages and pull requests from any shell or AI agent, with the settings and API keys of the Komit extension.'),
			commands.join('\n'),
			`Options\n${optionLines(Object.keys(OPTIONS))}`,
			FOOTER,
		].join('\n\n');
	}
	const { about, options, next, more, examples, means } = COMMANDS[command];
	return [
		`Usage: ${usage(command)} [options]`,
		wrap(`${about}.${more ? ` ${more}` : ''}`),
		...(next ? [next.map(word => `  ${`komit ${command} ${word}`.padEnd(24)}${COMMANDS[`${command} ${word}`].about}`).join('\n')] : []),
		`Options\n${optionLines([...options, 'help'], means)}`,
		...(examples ? [`Examples\n${examples.map(example => `  ${example}`).join('\n')}`] : []),
	].join('\n\n') + '\n';
}

type Values = { [K in OptionName]?: (typeof OPTIONS)[K] extends { value: string } ? string : boolean };

/** The longest command the words start with, and what is left. `komit pr` is no command with "x" after it. */
function split(words: string[]): { command: string; args: string[] } {
	for (let n = words.length; n > 0; n--) {
		const command = words.slice(0, n).join(' ');
		if (Object.hasOwn(COMMANDS, command)) {
			return { command, args: words.slice(n) };
		}
	}
	return { command: '', args: words };
}

export function readOptions(argv: string[]): { command: string; args: string[]; values: Values } {
	const options = Object.fromEntries(Object.entries<Option>(OPTIONS).map(([name, { short, value }]) =>
		[name, { type: value ? 'string' as const : 'boolean' as const, ...(short ? { short } : {}) }]));
	const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options });
	const { command, args } = split(positionals);
	const takes = COMMANDS[command].args ?? [];
	if (args.length && !takes.length) {
		throw new Error(`Unknown command "${positionals.join(' ')}". Run "komit${command && ` ${command}`} --help".`);
	}
	if (!values.help && !values.version) {
		const extra = Object.keys(values).find(name => !COMMANDS[command].options.includes(name));
		if (extra) {
			throw new Error(`"komit${command && ` ${command}`}" has no option --${extra}. Run "komit${command && ` ${command}`} --help".`);
		}
	}
	if (!values.help && !values.version
		&& (args.length < takes.filter(a => !a.optional).length || (args.length > takes.length && !takes.at(-1)?.many))) {
		throw new Error(`Usage: ${usage(command)}`);
	}
	return { command, args, values: values as Values };
}

export type { Values };
