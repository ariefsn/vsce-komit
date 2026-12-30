import { FORM_SETTINGS, type Setting, SETTINGS } from '../core/settings-table';
import { CLI_PRESETS, HOSTED_PRESETS } from '../providers/presets';
import { type Argument, type Command, COMMANDS, type Option, type OptionName, OPTIONS } from './commands';

const option = (name: string): Option => OPTIONS[name as OptionName];
const flags = (names: string[]) => names.flatMap(name => [...(option(name).short ? [`-${option(name).short}`] : []), `--${name}`]);
/** Commands of one word; `pr create` belongs to `pr`. */
const first = Object.entries(COMMANDS).filter(([name]) => name && !name.includes(' '));

/** The settings `komit config` knows. */
export const CONFIG_SETTINGS = [...FORM_SETTINGS, ...SETTINGS.filter(s => s.key.startsWith('agent.'))];
const PRESETS = [...CLI_PRESETS, ...HOSTED_PRESETS];
const valuesOf = (setting: Setting) => setting.type === 'boolean' ? ['true', 'false'] : setting.values ?? [];

/** Single quotes for the shell. */
const quote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

function bashWords({ kind }: Argument): string {
	switch (kind) {
		case 'setting': return `words=${quote(CONFIG_SETTINGS.map(s => s.key).join(' '))}`;
		case 'preset': return `words=${quote(PRESETS.map(p => p.id).join(' '))}`;
		case 'provider': case 'branch': case 'stash': case 'path': case 'tag': return `from=${kind}`;
		default: return 'words=\'\'';
	}
}

/** Works with the bash 3.2 that comes with macOS. */
export function bashCompletion(): string {
	const taking = (value: Option['value']) => Object.keys(OPTIONS).filter(name => option(name).value === value);
	const choosing = Object.keys(OPTIONS).filter(name => option(name).choices);
	const others = flags(Object.keys(OPTIONS).filter(name => option(name).value && !['path', 'branch'].includes(option(name).value!)));
	const free = others.filter(flag => !choosing.some(name => flag === `--${name}`));
	const cases = Object.entries(COMMANDS).flatMap(([name, { options, next = [], args = [] }]) => {
		const own = `options=${quote(flags([...options, 'help', ...(name ? [] : ['version'])]).join(' '))}`;
		// A name that is still to be made up cannot be completed.
		const words = args.length && !next.length ? bashWords(args[0]) : `words=${quote((name ? next : first.map(([word]) => word)).join(' '))}`;
		return [
			`		${quote(name)}) ${words}; ${own} ;;`,
			...(name === 'config set' ? CONFIG_SETTINGS.filter(s => valuesOf(s).length).map(s =>
				`		${quote(`${name} ${s.key}`)}) words=${quote(valuesOf(s).join(' '))}; ${own} ;;`) : []),
			...(args.length && !next.length ? [`		${quote(`${name} `)}*) ${own} ;;`] : []),
		];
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

	local command='' repo='.' words='' options='' from='' word i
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
		${flags(taking('branch')).join('|')}) from=branch ;;
${choosing.map(name => `		--${name}) words=${quote(option(name).choices!.join(' '))} ;;`).join('\n')}
		${free.join('|')})
			return ;;
	esac

	if [[ -z $words && -z $from ]]; then
		case "$command" in
${cases.join('\n')}
		esac
		if [[ $cur == -* ]]; then
			words="$options" from=''
		fi
	fi
	if [[ -n $from ]]; then
		[[ $repo == '~'* ]] && repo="$HOME\${repo#\\~}"
		# Quoted, because the name of a branch or file can hold a command.
		while IFS= read -r word; do
			[[ -n $word && $word == "$cur"* ]] && COMPREPLY+=("$(printf '%q' "$word")")
		done < <(case $from in
			(provider) "\${COMP_WORDS[0]/#\~/$HOME}" provider list --ids ;;
			(branch) git -C "$repo" for-each-ref --format='%(refname:short)' refs/heads refs/remotes ;;
			(stash) git -C "$repo" stash list --format=%gd | sed 's/[^0-9]//g' ;;
			(tag) git -C "$repo" for-each-ref --sort=-creatordate --format='%(refname:lstrip=2)' refs/tags ;;
			(path) git -C "$repo" -c core.quotePath=false diff --name-only --relative ;;
		esac 2>/dev/null)
		return
	fi
	while IFS= read -r word; do
		COMPREPLY+=("$word")
	done < <(compgen -W "$words" -- "$cur")
}

complete -F _komit komit
`;
}

/** Everything _arguments needs to know about one option. */
function zshOption(name: string, means: Record<string, string> = {}): string {
	const { short, value, about, choices } = option(name);
	const action = value === 'path' ? '_files -/' : value === 'branch' ? '_komit_branches' : choices ? `(${choices.join(' ')})` : ' ';
	const rest = `[${(means[name] ?? about).replace(/[[\]\\]/g, '\\$&')}]${value ? `:${value}:${action}` : ''}`;
	const long = `--${name}${value ? '=' : ''}`;
	return short
		? `'(-${short} --${name})'{-${short}${value ? '+' : ''},${long}}${quote(rest)}`
		: quote(long + rest);
}

function zshCommand(name: string, { options, next, means, args = [] }: Command, indent: string): string {
	const line = (text: string) => `${indent}	${text}`;
	const own = [
		...[...options, 'help'].map(name => zshOption(name, means)),
		...(next ? [] : args).map(({ kind, many }, i) => quote(`${many ? '*' : i + 1}:${kind}:_komit_${kind}${/(s|sh|ch)$/.test(kind) ? 'e' : ''}s`)),
	];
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

_komit_settings() {
	local -a settings
	settings=(
${CONFIG_SETTINGS.map(s => `		${quote(`${s.key}:${s.label.replace(/:/g, '\\:')}`)}`).join('\n')}
	)
	_describe -t settings setting settings
}

# The setting comes right before, or a few words back for a list.
_komit_values() {
	case $words[2] in
${CONFIG_SETTINGS.filter(s => valuesOf(s).length).map(s => `		${s.key}) compadd -- ${valuesOf(s).join(' ')} ;;`).join('\n')}
		*) _message value ;;
	esac
}

_komit_presets() {
	local -a presets
	presets=(
${PRESETS.map(p => `		${quote(`${p.id}:${p.label}`)}`).join('\n')}
	)
	_describe -t presets 'kind of provider' presets
}

_komit_stashes() {
	local -a stashes
	local line i=0 repo=\${opt_args[--repo]:-.}
	for line in \${(f)"$(git -C \${~\${(Q)repo}} stash list --format=%gs 2>/dev/null)"}; do
		stashes+=("$((i++)):\${\${line//\\\\/\\\\\\\\}//:/\\\\:}")
	done
	_describe -V -t stashes stash stashes
}

_komit_tags() {
	local -a tags
	local repo=\${opt_args[--repo]:-.}
	tags=(\${(f)"$(git -C \${~\${(Q)repo}} for-each-ref --sort=-creatordate --format='%(refname:lstrip=2)' refs/tags 2>/dev/null)"})
	compadd -V tags -a tags
}

_komit_paths() {
	local -a paths
	local repo=\${opt_args[--repo]:-.}
	paths=(\${(f)"$(git -C \${~\${(Q)repo}} -c core.quotePath=false diff --name-only --relative 2>/dev/null)"})
	compadd -a paths
}

_komit_providers() {
	local -a ids
	ids=(\${(f)"$(command komit provider list --ids 2>/dev/null)"})
	compadd -a ids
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
