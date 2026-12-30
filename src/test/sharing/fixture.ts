import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Side, SettingsHost } from '../../core/settings-sync';
import { SettingsSync } from '../../core/settings-sync';
import { configPath, type Settings } from '../../core/shared-config';

const TYPES: Record<string, string> = {
	'komit.providers': 'array', 'komit.activeProvider': 'string', 'komit.bodyStyle': 'string',
	'komit.language': 'string', 'komit.timeoutSeconds': 'number',
};

/** An editor in memory. `sync` is a new window of it: the settings and the base stay. */
export class FakeEditor {
	settings: Settings;
	base: Settings | undefined;
	answer: Side | undefined;
	asked = 0;
	refuse: string | undefined;
	warnings: string[] = [];
	log: string[] = [];
	settled: (Side | undefined)[] = [];
	private window: SettingsSync | undefined;

	constructor(readonly home: string, settings: Settings = {}) {
		this.settings = settings;
	}

	open(): SettingsSync {
		this.window?.dispose();
		const note = (text: string) => { this.log.push(text); };
		const host: SettingsHost = {
			read: () => structuredClone(this.settings),
			write: async (key, value) => {
				if (key === this.refuse) {
					throw new Error('refused');
				}
				if (value === undefined) {
					delete this.settings[key];
				} else {
					this.settings[key] = value;
				}
			},
			accepts: (key, value) => TYPES[key] === (Array.isArray(value) ? 'array' : typeof value),
			knows: key => key in TYPES,
			base: { get: () => this.base, set: async settings => { this.base = settings; } },
			choose: async () => { this.asked++; return this.answer; },
			focused: () => true,
			log: { info: note, warn: note },
			warn: text => { this.warnings.push(text); },
		};
		this.window = new SettingsSync(this.home, host, kept => { this.settled.push(kept); });
		return this.window;
	}

	/** Syncs once, and once more for the answer when it asked. */
	async sync(): Promise<void> {
		const window = this.window ?? this.open();
		await window.sync();
		await new Promise(resolve => setTimeout(resolve, 5));
		await window.sync();
	}

	close(): void {
		this.window?.dispose();
		this.window = undefined;
	}
}

export function temporaryHome() {
	const home = mkdtempSync(join(tmpdir(), 'komit-sharing-'));
	return {
		home,
		read: () => JSON.parse(readFileSync(configPath(home), 'utf8')) as Settings,
		write: (settings: unknown) => writeFileSync(configPath(home), typeof settings === 'string' ? settings : JSON.stringify(settings)),
		remove: () => rmSync(home, { recursive: true, force: true }),
	};
}

export async function until(done: () => boolean, ms = 4000): Promise<void> {
	for (const end = Date.now() + ms; !done(); await new Promise(resolve => setTimeout(resolve, 20))) {
		if (Date.now() > end) {
			throw new Error('It did not happen in time.');
		}
	}
}
