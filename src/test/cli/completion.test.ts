import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, symlinkSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import * as assert from 'assert';
import { installLauncher } from '../../agent/launcher';
import { COMMANDS, OPTIONS } from '../../cli/commands';
import { type CommandLine, commandLine, supported } from './fixture';

const has = (program: string) => spawnSync(program, ['--version']).status === 0;

/** Whoever runs the tests may have the command installed, which must not be the one that is tested. */
const withoutKomit = () => (process.env.PATH ?? '').split(':').filter(dir => !existsSync(join(dir, 'komit'))).join(':');

/** Types into a real zsh and returns the line as it is after Tab. */
const ZSH = `
import json, os, pty, re, select, sys, time
job = json.loads(sys.stdin.read())
pid, fd = pty.fork()
if pid == 0:
    os.chdir(job['cwd'])
    os.execvpe('zsh', ['zsh', '-i'], job['env'])
def read(seconds, until=None):
    seen, end = '', time.time() + seconds
    while time.time() < end:
        if select.select([fd], [], [], 0.05)[0]:
            try: seen += os.read(fd, 65536).decode('utf8', 'replace')
            except OSError: break
            if until and until in seen: break
    return seen
start = read(20, 'READY>')
out = []
for typed in job['lines']:
    os.write(fd, typed.encode() + b'\\t'); shown = read(1.2)
    os.write(fd, b'\\x18p'); line = read(3, '>>END')
    found = re.search(r'LINE<<(.*?)>>END', line, re.S)
    out.append({'line': found.group(1) if found else None, 'shown': re.sub(r'\\x1b\\[[0-9;?]*[a-zA-Z]', '', shown)})
    os.write(fd, b'\\x15'); read(0.2)
os.kill(pid, 9)
print(json.dumps({'start': start, 'out': out}))
`;

suite('completion', function () {
	if (!supported) {
		return;
	}
	this.timeout(180_000);
	let f: CommandLine;
	const danger = '$(touch${IFS}pwned)';
	setup(() => {
		f = commandLine();
		installLauncher(f.home, resolve(__dirname, '../../../dist/agent.js'));
		f.git('branch', 'feat/alpha');
		f.git('branch', danger);
	});
	teardown(() => f.remove());

	function bash(program: string, ...words: string[]): string[] {
		const script = `source "$1"; shift; COMP_WORDS=("$@"); COMP_CWORD=$(($# - 1)); _komit; printf '%s\\n' "\${COMPREPLY[@]}"`;
		return execFileSync(program, ['--norc', '-c', script, 'bash', join(f.home, 'shell/bash/komit.bash'), join(f.home, 'bin/komit'), ...words], { cwd: f.cwd, encoding: 'utf8', env: { ...process.env, KOMIT_HOME: f.home } })
			.split('\n').filter(Boolean);
	}

	for (const program of ['/bin/bash', '/opt/homebrew/bin/bash'].filter(existsSync)) {
		test(`${program} completes commands, options and branches`, () => {
			assert.deepStrictEqual(bash(program, 'com'), ['commit', 'completion']);
			assert.deepStrictEqual(bash(program, 'commit', '--a'), ['--all', '--amend']);
			assert.deepStrictEqual(bash(program, 'pr', ''), ['create']);
			assert.deepStrictEqual(bash(program, 'pr', 'create', '--d'), ['--draft']);
			assert.deepStrictEqual(bash(program, 'pr', '--base', 'feat/'), ['feat/alpha']);
			assert.deepStrictEqual(bash(program, 'pr', '--base', '=', 'feat/'), ['feat/alpha']);
			assert.deepStrictEqual(bash(program, 'commit', '-m', ''), []);
			assert.deepStrictEqual(bash(program, '--repo', f.cwd, 'pr', '--base', 'ma'), ['main']);
			assert.deepStrictEqual(bash(program, 'commit', '-m', 'pr', '--no'), ['--no-hooks', '--no-verify']);
			assert.deepStrictEqual(bash(program, 'config', 'set', 'body'), ['bodyStyle']);
			assert.deepStrictEqual(bash(program, 'config', 'set', 'bodyStyle', ''), ['bullets', 'prose', 'none']);
			assert.deepStrictEqual(bash(program, 'config', 'set', 'conventionalCommits', 't'), ['true']);
			assert.deepStrictEqual(bash(program, 'switch', 'feat/'), ['feat/alpha']);
			assert.deepStrictEqual(bash(program, 'stash', 'p'), ['pop']);
			f.git('tag', 'v1');
			assert.deepStrictEqual(bash(program, 'tag', 'p'), ['push']);
			assert.deepStrictEqual(bash(program, 'tag', 'push', ''), ['v1']);
			f.write('a.txt', 'x\n');
			assert.deepStrictEqual(bash(program, 'discard', ''), ['a.txt']);
			f.git('stash', '-q');
			assert.deepStrictEqual(bash(program, 'stash', 'pop', ''), ['0']);
			assert.deepStrictEqual(bash(program, 'provider', 'add', 'open'), ['opencode-cli', 'openai', 'openrouter']);
			assert.deepStrictEqual(bash(program, 'provider', 'use', 'f'), ['fake']);
			assert.deepStrictEqual(bash(program, 'provider', 'use', 'fake', '--for', ''), ['commit', 'pr']);
		});

		test(`${program} does not run what the name of a branch says`, () => {
			const [name] = bash(program, 'pr', '--base', '$');
			assert.strictEqual(execFileSync(program, ['-c', `printf %s ${name}`], { cwd: f.cwd, encoding: 'utf8' }), danger);
			assert.ok(!existsSync(join(f.cwd, 'pwned')));
		});
	}

	function zsh(rc: string, lines: string[]) {
		const home = join(f.dir, 'zdot');
		mkdirSync(home, { recursive: true });
		writeFileSync(join(home, '.zshrc'), `${rc}
PROMPT='READY>'; RPROMPT=''
show-line() { print -rn -- "LINE<<$BUFFER>>END" }
zle -N show-line; bindkey '^Xp' show-line; bindkey '^U' kill-whole-line
`);
		const job = { cwd: f.cwd, lines, env: { PATH: withoutKomit(), HOME: home, ZDOTDIR: home, TERM: 'xterm', LANG: 'en_US.UTF-8', KOMIT_HOME: f.home } };
		const out = execFileSync('python3', ['-c', ZSH], { input: JSON.stringify(job), encoding: 'utf8' });
		return JSON.parse(out) as { start: string; out: { line: string | null; shown: string }[] };
	}
	const LINES = ['komit mes', 'komit commit --am', 'komit pr cr', 'komit pr create --base fea', 'komit com', 'komit pr --base \\$',
		'komit config set bodyS', 'komit config set bodyStyle pr', 'komit provider use fa', 'komit provider use fake --for c', 'komit provider add claude',
		'komit switch fea', 'komit stash po', 'komit stash pop ', 'komit discard a', 'komit tag de', 'komit tag delete v'];
	const prepare = () => {
		f.git('tag', '-f', 'v1');
		f.write('a.txt', 'x\n');
		f.git('stash', 'push', '-q', '-m', 'a: b\\c');
		f.write('a.txt', 'y\n');
	};
	function check({ start, out }: ReturnType<typeof zsh>) {
		assert.deepStrictEqual(out.slice(0, 4).map(o => o.line?.trimEnd()),
			['komit message', 'komit commit --amend', 'komit pr create', 'komit pr create --base feat/alpha'], start);
		assert.match(out[4].shown, /commit[\s\S]*The same as komit, with options/);
		assert.deepStrictEqual(out.slice(6).map(o => o.line?.trimEnd()), ['komit config set bodyStyle', 'komit config set bodyStyle prose',
			'komit provider use fake', 'komit provider use fake --for commit', 'komit provider add claude-cli',
			'komit switch feat/alpha', 'komit stash pop', 'komit stash pop 0', 'komit discard a.txt', 'komit tag delete', 'komit tag delete v1']);
		const quoted = out[5].line!.replace('komit pr --base ', '');
		assert.strictEqual(execFileSync('zsh', ['-fc', `print -rn -- ${quoted}`], { cwd: f.cwd, encoding: 'utf8' }), danger);
		assert.ok(!existsSync(join(f.cwd, 'pwned')));
	}

	test('zsh completes, with compinit before or after', function () {
		if (!has('zsh')) {
			this.skip();
		}
		prepare();
		const plugin = `source "${f.home}/shell/zsh/komit.plugin.zsh"`;
		const init = 'autoload -Uz compinit && compinit -u';
		check(zsh(`${init}\n${plugin}`, LINES));
		check(zsh(`${plugin}\n${init}`, LINES));
		check(zsh(`${init}\npath+=("${f.home}/bin")\nsource <(komit completion zsh)`, LINES));
	});

	test('Oh My Zsh finds the plugin, and the command with it', function () {
		const omz = join(homedir(), '.oh-my-zsh');
		if (!has('zsh') || !existsSync(join(omz, 'oh-my-zsh.sh'))) {
			this.skip();
		}
		prepare();
		const custom = join(f.dir, 'custom');
		mkdirSync(join(custom, 'plugins'), { recursive: true });
		symlinkSync(join(f.home, 'shell/zsh'), join(custom, 'plugins/komit'));
		const rc = `ZSH="${omz}"; ZSH_CUSTOM="${custom}"; ZSH_CACHE_DIR="${f.dir}/cache"; ZSH_COMPDUMP="${f.dir}/zcompdump"
zstyle ':omz:update' mode disabled
DISABLE_AUTO_UPDATE=true; ZSH_DISABLE_COMPFIX=true; ZSH_THEME=''; plugins=(komit)
mkdir -p "$ZSH_CACHE_DIR"; source $ZSH/oh-my-zsh.sh
print -r -- "WHERE=$(whence -p komit)"`;
		const run = zsh(rc, LINES);
		check(run);
		assert.ok(run.start.includes(`WHERE=${f.home}/bin/komit`), run.start);
	});

	test('the guide and --help leave no command or option out', async () => {
		const guide = readFileSync(resolve(__dirname, '../../../CLI.md'), 'utf8');
		for (const name of Object.keys(COMMANDS)) {
			assert.ok(guide.includes(`\`${`komit ${name}`.trim()}`), name);
			assert.strictEqual((await f.quietly([...name.split(' ').filter(Boolean), '--help'])).code, 0, name);
		}
		for (const name of Object.keys(OPTIONS)) {
			assert.ok(guide.includes(`--${name}`), name);
		}
	});
});
