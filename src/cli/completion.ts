import { type Command, COMMANDS, type Option, type OptionName, OPTIONS } from './commands';

const option = (name: string): Option => OPTIONS[name as OptionName];
const flags = (names: string[]) => names.flatMap(name => [...(option(name).short ? [`-${option(name).short}`] : []), `--${name}`]);
/** Commands of one word; `pr create` belongs to `pr`. */
const first = Object.entries(COMMANDS).filter(([name]) => name && !name.includes(' '));

/** Single quotes for the shell. */
const quote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** Works with the bash 3.2 that comes with macOS. */
export function bashCompletion(): string {
	const taking = (value: Option['value']) => Object.keys(OPTIONS).filter(name => option(name).value === value);
	const others = flags(Object.keys(OPTIONS).filter(name => option(name).value && !['path', 'branch'].includes(option(name).value!)));
	const cases = Object.entries(COMMANDS).map(([name, { options, next = [] }]) => {
		const words = name ? next : first.map(([word]) => word);
		return `		${quote(name)}) words=${quote(words.join(' '))}; options=${quote(flags([...options, 'help', ...(name ? [] : ['version'])]).join(' '))} ;;`;
	});
	return `# Completion of the komit command for bash. Made by Komit; changes are overwritten.

_komit() {
	local cur="\${COMP_WORDS[COMP_CWORD]}" prev="\${COMP_WORDS[COMP_CWORD-1]}"
	# "--base=main" arrives as three words.
	if [[ $cur == '=' ]]; then
		cur=''
	elif [[ $prev == '=' ]]; then
		prev="\${COMP_WORDS[COMP_CWORD-2]}"
	fi

	local command='' repo='.' words='' options='' word i
	for ((i = 1; i < COMP_CWORD; i++)); do
		word="\${COMP_WORDS[i]}"
		case "$word" in
			${flags(taking('path')).join('|')})
				((i++))
				[[ \${COMP_WORDS[i]} == '=' ]] && ((i++))
				repo="\${COMP_WORDS[i]}" ;;
			${[...flags(taking('branch')), ...others].join('|')})
				((i++))
				[[ \${COMP_WORDS[i]} == '=' ]] && ((i++)) ;;
			-*|'=') ;;
			*) command="\${command:+$command }$word" ;;
		esac
	done

	COMPREPLY=()
	case "$prev" in
		${flags(taking('path')).join('|')})
			type compopt >/dev/null 2>&1 && compopt -o filenames
			while IFS= read -r word; do
				COMPREPLY+=("$word")
			done < <(compgen -d -- "$cur")
			return ;;
		${flags(taking('branch')).join('|')})
			[[ $repo == '~'* ]] && repo="$HOME\${repo#\\~}"
			# Quoted, because the name of a branch can hold a command.
			while IFS= read -r word; do
				[[ $word == "$cur"* ]] && COMPREPLY+=("$(printf '%q' "$word")")
			done < <(git -C "$repo" for-each-ref --format='%(refname:short)' refs/heads refs/remotes 2>/dev/null)
			return ;;
		${others.join('|')})
			return ;;
	esac

	case "$command" in
${cases.join('\n')}
	esac
	if [[ $cur == -* ]]; then
		words="$options"
	fi
	while IFS= read -r word; do
		COMPREPLY+=("$word")
	done < <(compgen -W "$words" -- "$cur")
}

complete -F _komit komit
`;
}

/** Everything _arguments needs to know about one option. */
function zshOption(name: string): string {
	const { short, value, about } = option(name);
	const action = { path: '_files -/', branch: '_komit_branches', text: ' ', draft: ' ' };
	const rest = `[${about.replace(/[[\]\\]/g, '\\$&')}]${value ? `:${value}:${action[value]}` : ''}`;
	const long = `--${name}${value ? '=' : ''}`;
	return short
		? `'(-${short} --${name})'{-${short}${value ? '+' : ''},${long}}${quote(rest)}`
		: quote(long + rest);
}

function zshCommand(name: string, { options, next }: Command, indent: string): string {
	const line = (text: string) => `${indent}	${text}`;
	const own = [...options, 'help'].map(zshOption);
	if (!next) {
		return `${indent}_arguments -s \\\n${own.map(line).join(' \\\n')}`;
	}
	const choices = next.map(word => `${word}\\:${quote(COMMANDS[`${name} ${word}`].about).replace(/'/g, '"')}`).join(' ');
	const inner = next.map(word => `${indent}	${word})\n${zshCommand(`${name} ${word}`, COMMANDS[`${name} ${word}`], `${indent}		`)} ;;`);
	return [
		`${indent}_arguments -s -C \\`,
		[...own, `'1:action:((${choices}))'`, '\'*:: :->next\''].map(line).join(' \\\n'),
		`${indent}[[ $state == next ]] && case $words[1] in`,
		...inner,
		`${indent}esac`,
	].join('\n');
}

/** One file for every way to load it: from fpath, or with source. */
export function zshCompletion(): string {
	const root = COMMANDS[''];
	return `#compdef komit
# Completion of the komit command for zsh. Made by Komit; changes are overwritten.

_komit_branches() {
	local -a branches
	local repo=\${opt_args[--repo]:-.}
	branches=(\${(f)"$(git -C \${~\${(Q)repo}} for-each-ref --format='%(refname:short)' refs/heads refs/remotes 2>/dev/null)"})
	compadd -a branches
}

_komit() {
	local curcontext=$curcontext state line
	local -A opt_args
	local -a commands
	commands=(
${first.map(([name, { about }]) => `		${quote(`${name}:${about.replace(/:/g, '\\:')}`)}`).join('\n')}
	)

	_arguments -s -C \\
${[...root.options, 'help', 'version'].map(name => `		${zshOption(name)} \\`).join('\n')}
		'1:command:->command' \\
		'*:: :->arguments'

	case $state in
		command) _describe -t commands 'komit command' commands ;;
		arguments)
			case $words[1] in
${first.map(([name, command]) => `				${name})\n${zshCommand(name, command, '\t\t\t\t\t')} ;;`).join('\n')}
			esac ;;
	esac
}

if [[ $funcstack[1] == _komit ]]; then
	_komit "$@"
elif (( $+functions[compdef] )); then
	compdef _komit komit
fi
`;
}

/** Also makes the command itself available, so that there is one thing to set up. */
const BASH_PLUGIN = `# Komit for bash: the command and its completion. Made by Komit; changes are overwritten.
_komit_home="$(cd "$(dirname "\${BASH_SOURCE[0]}")/../.." && pwd)"
case ":$PATH:" in
	*":$_komit_home/bin:"*) ;;
	*) PATH="$PATH:$_komit_home/bin" ;;
esac
. "$_komit_home/shell/bash/completion.bash"
unset _komit_home
`;

const ZSH_PLUGIN = `# Komit for zsh and Oh My Zsh: the command and its completion. Made by Komit; changes are overwritten.
0=\${(%):-%x}
typeset -gU path fpath
path+=(\${0:A:h:h:h}/bin)
fpath+=(\${0:A:h})
if (( $+functions[compdef] )); then
	autoload -Uz _komit
	compdef _komit komit
fi
`;

/** What the extension keeps in <home>/shell, by path. It is written on every start, so it stays up to date. */
export function shellFiles(): Record<string, string> {
	return {
		'bash/komit.bash': BASH_PLUGIN,
		'bash/completion.bash': bashCompletion(),
		// The name Oh My Zsh looks for in a plugin called komit.
		'zsh/komit.plugin.zsh': ZSH_PLUGIN,
		'zsh/_komit': zshCompletion(),
	};
}

export const COMPLETION_SETUP = `These make "komit" available in new shells, and complete it with Tab. The files are
kept up to date by the extension. Set up the shell you use, then open a new terminal.

Oh My Zsh
  ln -s ~/.komit/shell/zsh "\${ZSH_CUSTOM:-$HOME/.oh-my-zsh/custom}/plugins/komit"
  Then add komit to the plugins=(...) in ~/.zshrc

zsh, in ~/.zshrc
  autoload -Uz compinit && compinit
  source ~/.komit/shell/zsh/komit.plugin.zsh

bash, in ~/.bashrc (~/.bash_profile on macOS)
  source ~/.komit/shell/bash/komit.bash
`;
