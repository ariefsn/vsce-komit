import { type FSWatcher, mkdirSync, watch } from 'node:fs';
import { basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { withLock } from './files';
import { changedKeys, countSettings, mergeSettings } from './merge-settings';
import { realPath } from './paths';
import { backUp, BrokenConfig, configPath, readConfig, type Settings, writeConfig } from './shared-config';

export type Side = 'shared' | 'editor';

/** The editor, as far as syncing needs it. */
export interface SettingsHost {
	/** The user settings of Komit that are set, by full name. */
	read(): Settings;
	write(key: string, value: unknown): Promise<void>;
	/** Whether the setting exists here and can hold this. */
	accepts(key: string, value: unknown): boolean;
	knows(key: string): boolean;
	/** What the editor and the file last agreed on. Undefined before the first time. */
	readonly base: { get(): Settings | undefined; set(settings: Settings): Promise<void> };
	/** Asks which settings to keep. Undefined when the user did not say. */
	choose(): Promise<Side | undefined>;
	/** Whether this is the window the user is looking at, so only one of them asks. */
	focused(): boolean;
	readonly log: { info(text: string): void; warn(text: string): void };
	/** Tells the user, once per problem. */
	warn(text: string): void;
}

/** Keeps the user settings of this editor and ~/.komit/config.json the same. */
export class SettingsSync {
	private watcher: FSWatcher | undefined;
	private timer: NodeJS.Timeout | undefined;
	private running: Promise<void> | undefined;
	private again = false;
	private asked = false;
	private broken = false;
	private settled = false;
	private disposed = false;

	constructor(
		private readonly home: string,
		private readonly host: SettingsHost,
		/** Called once this editor uses the shared settings. `kept` is what the user picked, if asked. */
		private readonly onSettled: (kept: Side | undefined) => void,
	) { }

	async start(): Promise<void> {
		mkdirSync(this.home, { recursive: true, mode: 0o700 });
		await this.sync();
		if (this.disposed) {
			return;
		}
		try {
			// The folder, because a file that gets renamed into place is a new one every time.
			const name = basename(configPath(this.home));
			this.watcher = watch(realPath(this.home), (_event, file) => {
				if (!file || file === name) {
					this.soon();
				}
			});
			this.watcher.on('error', error => this.host.log.warn(`Not watching the shared settings: ${error.message}`));
			// For a change between the sync above and now.
			this.soon();
		} catch (error) {
			this.host.log.warn(`Not watching the shared settings: ${(error as Error).message}`);
		}
	}

	/** Changes come in bursts, such as a provider and the choice to use it. */
	soon(): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => { void this.sync(); }, 150);
	}

	/** One at a time. Asking during a run makes it go round once more. */
	sync(kept?: Side): Promise<void> {
		if (this.running) {
			this.again = true;
			return kept ? this.running.then(() => this.sync(kept)) : this.running;
		}
		this.running = (async () => {
			do {
				this.again = false;
				await this.once(kept).catch(error => this.problem(error as Error));
				kept = undefined;
			} while (this.again && !this.disposed);
		})().finally(() => { this.running = undefined; });
		return this.running;
	}

	private async once(kept: Side | undefined): Promise<void> {
		const { host, home } = this;
		const result = await withLock(configPath(home), () => {
			const base = host.base.get();
			const actual = host.read();
			const file = readConfig(home);
			const shared = this.usable(file ?? {}, base);

			let from = base;
			let editor = actual;
			if (!from) {
				const differs = countSettings(shared) && countSettings(actual) && changedKeys(actual, shared).length;
				if (differs && !kept) {
					return 'ask' as const;
				}
				if (differs) {
					backUp(home, kept === 'shared' ? actual : file!);
				}
				// Whoever equals the base has nothing to say, so the other side wins.
				from = differs && kept === 'editor' ? shared : actual;
				if (!countSettings(shared)) {
					from = shared;
				}
			} else if (!Object.keys(actual).length && countSettings(from) > 1) {
				// Nobody resets everything in one go. A settings.json that cannot be read looks like this.
				host.log.warn('All Komit settings are gone from this editor at once. Restoring them from the shared ones.');
				editor = from;
			}

			// A file that was deleted has no opinion either.
			const { merged, conflicts } = mergeSettings(from, editor, file ? shared : from);
			if (conflicts.length) {
				host.log.warn(`Changed both here and in the shared settings, which were kept: ${conflicts.join(', ')}`);
			}
			const changed = changedKeys(shared, merged);
			if (changed.length) {
				writeConfig(home, apply(file ?? {}, merged, changed));
			}
			return { from, actual, merged };
		});
		this.broken = false;

		if (result === 'ask') {
			this.ask();
			return;
		}
		const failed = await this.updateEditor(result.actual, result.merged);
		const agreed = apply(result.merged, result.from, failed);
		if (!isDeepStrictEqual(host.base.get(), agreed)) {
			await host.base.set(agreed);
		}
		if (!this.settled) {
			this.settled = true;
			this.onSettled(kept);
		}
	}

	/** What this version can use from the file. The rest stays in it, and changes nothing here. */
	private usable(file: Settings, base: Settings | undefined): Settings {
		const settings: Settings = {};
		for (const [key, value] of Object.entries(file)) {
			if (this.host.accepts(key, value)) {
				settings[key] = value;
			} else if (this.host.knows(key)) {
				this.host.log.warn(`${key} in the shared settings has the wrong type and is ignored.`);
				if (base && key in base) {
					settings[key] = base[key];
				}
			}
		}
		return settings;
	}

	/** Returns the settings that still have to be written, to try them again next time. */
	private async updateEditor(before: Settings, after: Settings): Promise<string[]> {
		const failed: string[] = [];
		for (const key of changedKeys(before, after)) {
			if (!isDeepStrictEqual(this.host.read()[key], before[key])) {
				// Changed by the user a moment ago, which counts as a change of this editor.
				this.again = true;
				failed.push(key);
				continue;
			}
			try {
				await this.host.write(key, after[key]);
			} catch (error) {
				this.host.log.warn(`${key} could not be saved in this editor: ${(error as Error).message}`);
				failed.push(key);
			}
		}
		return failed;
	}

	private ask(): void {
		if (this.asked || !this.host.focused()) {
			return;
		}
		this.asked = true;
		this.host.choose().then(side => {
			// Another window may have been first.
			if (side && !this.disposed) {
				return this.sync(this.host.base.get() ? undefined : side);
			}
		}).catch(error => this.problem(error as Error));
	}

	private problem(error: Error): void {
		const text = error instanceof BrokenConfig
			? `${configPath(this.home)} is not valid JSON, so settings are not shared until it is fixed. ${error.message}`
			: `Settings could not be shared with other editors. ${error.message}`;
		if (!this.broken) {
			this.broken = true;
			this.host.warn(text);
		}
		this.host.log.warn(text);
	}

	dispose(): void {
		this.disposed = true;
		clearTimeout(this.timer);
		this.watcher?.close();
	}
}

/** `target` with these keys as they are in `source`. */
function apply(target: Settings, source: Settings, keys: string[]): Settings {
	const next = { ...target };
	for (const key of keys) {
		if (source[key] === undefined) {
			delete next[key];
		} else {
			next[key] = source[key];
		}
	}
	return next;
}
