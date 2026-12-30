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

/** Breaks lines at a width every terminal has. */
function wrap(text: string): string {
	return text.replace(/(.{1,80})(?: +|$)/g, '$1\n').trimEnd();
}

function optionLines(names: string[]): string {
	const rows = names.map(name => {
		const { short, value, about } = OPTIONS[name as OptionName] as Option;
		return [`  ${short ? `-${short}, ` : '    '}--${name}${value ? ` <${value}>` : ''}`, about];
	});
	const width = Math.max(...rows.map(([left]) => left.length)) + 3;
	return rows.map(([left, about]) => left.padEnd(width) + about).join('\n');
}

export function help(command: string): string {
	if (!command) {
		const commands = Object.entries(COMMANDS).filter(([name]) => !name.startsWith('completion '))
			.map(([name, { about }]) => `  ${`komit ${name}`.padEnd(20)}${about}`);
		return [
			wrap('Commit messages and pull requests from any shell or AI agent, with the settings and API keys of the Komit extension.'),
			commands.join('\n'),
			`Options\n${optionLines(Object.keys(OPTIONS))}`,
			FOOTER,
		].join('\n\n');
	}
	const { about, options, next, more, examples } = COMMANDS[command];
	return [
		`Usage: komit ${command}${next ? ` [${next.join(' | ')}]` : ''} [options]`,
		wrap(`${about}.${more ? ` ${more}` : ''}`),
		`Options\n${optionLines([...options, 'help'])}`,
		...(examples ? [`Examples\n${examples.map(example => `  ${example}`).join('\n')}`] : []),
	].join('\n\n') + '\n';
}

type Values = { [K in OptionName]?: (typeof OPTIONS)[K] extends { value: string } ? string : boolean };

export function readOptions(argv: string[]): { command: string; values: Values } {
	const options = Object.fromEntries(Object.entries<Option>(OPTIONS).map(([name, { short, value }]) =>
		[name, { type: value ? 'string' as const : 'boolean' as const, ...(short ? { short } : {}) }]));
	const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options });
	const command = positionals.join(' ');
	if (!Object.hasOwn(COMMANDS, command)) {
		throw new Error(`Unknown command "${command}". Run "komit --help".`);
	}
	if (!values.help && !values.version) {
		const extra = Object.keys(values).find(name => !COMMANDS[command].options.includes(name));
		if (extra) {
			throw new Error(`"komit${command && ` ${command}`}" has no option --${extra}. Run "komit${command && ` ${command}`} --help".`);
		}
	}
	return { command, values: values as Values };
}

export type { Values };
