import { join } from 'node:path';
import { readIfThere, replaceFile, withLock } from '../core/files';

type State = Record<string, unknown>;

/** What the command line remembers between runs, in the place of an editor's own storage. */
export class FileState {
	private readonly path: string;

	constructor(home: string) {
		this.path = join(home, 'state.json');
	}

	get<T>(key: string, fallback?: T): T | undefined {
		return this.read()[key] as T | undefined ?? fallback;
	}

	keys(): string[] {
		return Object.keys(this.read());
	}

	/** Takes a function where the new value builds on the old one, as another run may have changed it. */
	async update(key: string, value: unknown): Promise<void> {
		await withLock(this.path, () => {
			const state = this.read();
			const next = typeof value === 'function' ? (value as (old: unknown) => unknown)(state[key]) : value;
			replaceFile(this.path, `${JSON.stringify({ ...state, [key]: next }, null, 2)}\n`, 0o600);
		});
	}

	private read(): State {
		try {
			const state: unknown = JSON.parse(readIfThere(this.path) ?? '{}');
			return typeof state === 'object' && state !== null && !Array.isArray(state) ? state as State : {};
		} catch {
			// Nothing in it is worth stopping for. The user is asked again.
			return {};
		}
	}
}
