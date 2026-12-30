import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { basename, join } from 'node:path';
import * as vscode from 'vscode';
import { KomitError, output } from '../core/errors';
import { realPath } from '../core/paths';
import { readEndpoints } from './client';
import { type Endpoint, type Method, type Params, type Request, type Response, type Result, runDir } from './protocol';

export type Handler = (method: Method, params: Params, token: vscode.CancellationToken) => Promise<Result>;

const METHODS: Method[] = ['generateCommit', 'commit', 'generatePr', 'createPr', 'split'];

/** Far above any real message or PR body; it only stops a runaway client. */
const MAX_REQUEST_CHARS = 2_000_000;

/**
 * Listens for the `komit` command on a socket only this user can open. The token
 * is a second lock: on Windows a named pipe has no file permissions to rely on.
 */
export class Bridge implements vscode.Disposable {
	readonly id = randomBytes(6).toString('hex');
	private readonly token = randomBytes(24).toString('hex');
	private readonly file: string;
	private readonly socketPath: string;
	private readonly sockets = new Set<Socket>();
	private server: Server | undefined;
	private focusedAt = Date.now();
	private roots: string[] = [];

	constructor(private readonly home: string, private readonly handler: Handler) {
		this.file = join(runDir(home), `${this.id}.json`);
		this.socketPath = process.platform === 'win32'
			? `\\\\.\\pipe\\komit-${this.id}`
			: join(runDir(home), `${this.id}.sock`);
	}

	async start(): Promise<void> {
		const dir = runDir(this.home);
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		if (process.platform !== 'win32') {
			chmodSync(dir, 0o700);
		}
		this.cleanUp(dir);

		const server = createServer(socket => this.accept(socket));
		await new Promise<void>((resolve, reject) => {
			server.once('error', reject);
			server.listen(this.socketPath, () => {
				server.off('error', reject);
				resolve();
			});
		});
		server.on('error', err => output().error(`Agent bridge: ${err.message}`));
		this.server = server;
		this.publish();
	}

	/** Advertises which folders this window can answer for. */
	setRoots(roots: string[]): void {
		this.roots = [...new Set(roots.map(realPath))];
		this.publish();
	}

	focused(): void {
		this.focusedAt = Date.now();
		this.publish();
	}

	private publish(): void {
		if (!this.server) {
			return;
		}
		const endpoint: Endpoint = {
			id: this.id,
			pid: process.pid,
			socket: this.socketPath,
			token: this.token,
			roots: this.roots,
			focusedAt: this.focusedAt,
		};
		try {
			// Renamed into place, so a reader never sees half a file.
			writeFileSync(`${this.file}.tmp`, JSON.stringify(endpoint), { mode: 0o600 });
			renameSync(`${this.file}.tmp`, this.file);
		} catch (error) {
			output().error(`Agent bridge: ${(error as Error).message}`);
		}
	}

	/** Sockets outlive an editor that crashed. readEndpoints drops the dead .json files. */
	private cleanUp(dir: string): void {
		const alive = new Set(readEndpoints(this.home).map(e => basename(e.socket)));
		for (const name of readdirSync(dir)) {
			if (name.endsWith('.sock') && !alive.has(name)) {
				rmSync(join(dir, name), { force: true });
			}
		}
	}

	private accept(socket: Socket): void {
		this.sockets.add(socket);
		const source = new vscode.CancellationTokenSource();
		let buffer = '';
		let started = false;

		const reply = (response: Response) => {
			if (!socket.destroyed) {
				socket.end(`${JSON.stringify(response)}\n`);
			}
		};

		socket.setEncoding('utf8');
		socket.on('error', () => { /* 'close' follows */ });
		socket.on('close', () => {
			this.sockets.delete(socket);
			source.cancel();
			source.dispose();
		});
		socket.on('data', chunk => {
			if (started) {
				return;
			}
			buffer += chunk;
			if (buffer.length > MAX_REQUEST_CHARS) {
				socket.destroy();
				return;
			}
			const end = buffer.indexOf('\n');
			if (end === -1) {
				return;
			}
			started = true;
			this.handle(buffer.slice(0, end), source.token).then(
				result => reply({ result }),
				error => reply({ error: describe(error) }),
			);
		});
	}

	private async handle(line: string, token: vscode.CancellationToken): Promise<Result> {
		let request: Request;
		try {
			request = JSON.parse(line) as Request;
		} catch {
			throw new KomitError('Malformed request.');
		}
		if (!this.authorized(request?.token)) {
			throw new KomitError('Not authorized.');
		}
		if (!METHODS.includes(request.method)) {
			throw new KomitError(`Unknown method "${String(request.method)}". Reload the editor window to finish updating Komit.`);
		}
		return this.handler(request.method, request.params ?? {}, token);
	}

	private authorized(given: unknown): boolean {
		const expected = Buffer.from(this.token);
		const actual = Buffer.from(typeof given === 'string' ? given : '');
		return actual.length === expected.length && timingSafeEqual(actual, expected);
	}

	dispose(): void {
		this.sockets.forEach(s => s.destroy());
		this.server?.close();
		this.server = undefined;
		rmSync(this.file, { force: true });
		if (process.platform !== 'win32') {
			rmSync(this.socketPath, { force: true });
		}
	}
}

function describe(error: unknown): string {
	if (error instanceof vscode.CancellationError) {
		return 'Cancelled.';
	}
	if (error instanceof KomitError && error.details) {
		output().error(`${error.message}\n${error.details}`);
	}
	return error instanceof Error ? error.message : String(error);
}
