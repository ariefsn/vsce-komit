import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Runs a program with a terminal for its keyboard and errors, and types answers when it asks. */
const TERMINAL = `
import fcntl, json, os, pty, re, select, subprocess, sys, termios, time
job = json.loads(sys.stdin.read())
master, slave = pty.openpty()
def own():
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
piped = job.get('input')
child = subprocess.Popen(job['command'], cwd=job['cwd'], env=job['env'], stdin=slave if piped is None else subprocess.PIPE, stderr=slave, stdout=subprocess.PIPE, preexec_fn=own, pass_fds=[slave])
os.close(slave)
if piped is not None:
    child.stdin.write(piped.encode())
    child.stdin.close()
seen, out, start, steps, end, late = '', b'', 0, job['steps'], time.time() + 25, False
pipe = child.stdout.fileno()
open_fds = [master, pipe]
while open_fds:
    if time.time() > end:
        late = True
        child.kill()
        break
    for fd in select.select(open_fds, [], [], 0.1)[0]:
        try:
            data = os.read(fd, 65536)
        except OSError:
            data = b''
        if not data:
            open_fds.remove(fd)
        elif fd == pipe:
            out += data
        else:
            seen += data.decode('utf8', 'replace')
    if steps:
        found = re.search(steps[0][0], seen[start:])
        if found:
            start += found.end()
            time.sleep(0.05)
            os.write(master, steps.pop(0)[1].encode())
    if child.poll() is not None and master in open_fds and not select.select([master], [], [], 0.1)[0]:
        open_fds.remove(master)
code = child.wait()
print(json.dumps({'code': code, 'out': out.decode('utf8', 'replace').strip(), 'err': seen.replace('\\r\\n', '\\n'), 'left': len(steps), 'late': late}))
`;

export const supported = process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0;

export interface Outcome {
	code: number;
	out: string;
	err: string;
	/** Answers that were never asked for. */
	left: number;
	late: boolean;
}

/** A question to wait for, as a regular expression, and what to type then. */
export type Step = [question: string, answer: string];

/** The built command with a home, a repository and a stand-in for the model, and no editor anywhere. */
export function commandLine() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 'komit-cli-')));
	const cwd = join(dir, 'repo');
	const home = join(dir, 'home');
	const bin = join(dir, 'bin');
	[cwd, home, bin].forEach(path => mkdirSync(path));

	const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	const write = (name: string, text: string) => {
		mkdirSync(join(cwd, name, '..'), { recursive: true });
		writeFileSync(join(cwd, name), text);
	};
	const script = (name: string, body: string) => {
		const path = join(bin, name);
		writeFileSync(path, `#!/bin/sh\n${body}\n`);
		chmodSync(path, 0o755);
		return path;
	};
	const settings = (values: object) => writeFileSync(join(home, 'config.json'), JSON.stringify({
		'komit.providers': [{ id: 'fake', label: 'Fake', type: 'cli', command: join(bin, 'model') }],
		'komit.activeProvider': 'fake',
		'komit.privacyNotice': 'never',
		...values,
	}));

	git('init', '-q', '-b', 'main');
	for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.test'], ['commit.gpgsign', 'false'], ['core.hooksPath', '.git/hooks'], ['core.sshCommand', 'false']]) {
		git('config', key, value);
	}
	write('a.txt', 'one\n');
	git('add', '.');
	git('commit', '-q', '-m', 'chore: start');
	// Counts its runs, so that every message differs from the last.
	script('model', `cat > "${dir}/prompt"; pwd > "${dir}/where"; n=$(($(cat "${dir}/runs" 2>/dev/null || echo 0) + 1)); echo $n > "${dir}/runs"; printf 'feat: add things %s\\n\\n- One bullet\\n' "$n"`);
	settings({});

	const agent = resolve(__dirname, '../../../dist/agent.js');
	// Some editors run extensions, and so this command, on Bun.
	const runtime = process.env.KOMIT_TEST_RUNTIME || process.execPath;
	const environment = (extra: NodeJS.ProcessEnv) => {
		const env: NodeJS.ProcessEnv = {
			...process.env, PATH: `${bin}:${process.env.PATH}`,
			KOMIT_HOME: home, KOMIT_KEYCHAIN_SERVICE: 'komit-test', ELECTRON_RUN_AS_NODE: '1', GIT_EDITOR: 'false', ...extra,
		};
		// The tests themselves may be run by an agent.
		for (const name of ['CLAUDECODE', 'CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'GEMINI_CLI', 'CURSOR_AGENT', 'OPENCODE', 'CLINE_ACTIVE', 'AMP_CURRENT_THREAD_ID', 'AI_AGENT']) {
			if (!(name in extra)) {
				delete env[name];
			}
		}
		return env;
	};
	const run = (command: string, args: string[], env: NodeJS.ProcessEnv, input: string) =>
		new Promise<Outcome>(done => {
			const child = spawn(command, args, { cwd, env });
			let [out, err] = ['', ''];
			child.stdout.on('data', c => { out += c; });
			child.stderr.on('data', c => { err += c; });
			child.on('close', code => done({ code: code ?? -1, out: out.trim(), err, left: 0, late: false }));
			child.stdin.end(input);
		});

	return {
		dir, cwd, home, git, write, script, settings,
		stage(name: string, text: string) {
			write(name, text);
			git('add', name);
		},
		hook(name: string, body: string) {
			mkdirSync(join(cwd, '.git', 'hooks'), { recursive: true });
			writeFileSync(join(cwd, '.git', 'hooks', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
		},
		subject: () => git('log', '-1', '--format=%s'),
		count: () => Number(git('rev-list', '--count', 'HEAD')),
		/** What the model was sent last, or '' when it was never asked. */
		prompt: () => existsSync(join(dir, 'prompt')) ? readFileSync(join(dir, 'prompt'), 'utf8') : '',
		where: () => readFileSync(join(dir, 'where'), 'utf8').trim(),
		forget: () => rmSync(join(dir, 'prompt'), { force: true }),
		/** Without a terminal, as a script or an agent runs it. */
		quietly: (args: string[], env: NodeJS.ProcessEnv = {}, input = '') =>
			run(runtime, [agent, ...args], environment(env), input),
		/** With a person at the keyboard. `input` is piped in instead, as a password manager does. */
		async typing(args: string[], steps: Step[], env: NodeJS.ProcessEnv = {}, input?: string): Promise<Outcome> {
			const job = { command: [runtime, agent, ...args], cwd, env: environment(env), steps, input };
			const { out, err } = await run('python3', ['-c', TERMINAL], process.env, JSON.stringify(job));
			return out ? JSON.parse(out) as Outcome : { code: -1, out, err, left: steps.length, late: true };
		},
		config: () => JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')) as Record<string, unknown>,
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
}

export type CommandLine = ReturnType<typeof commandLine>;
