import type * as vscode from 'vscode';
import { listModels } from '../providers/catalogue';
import { CLI_PRESETS, detectCliPresets, HOSTED_PRESETS } from '../providers/presets';
import type { ProviderProfile } from '../providers/types';

interface Catalogue {
	loading: boolean;
	models: string[];
	/** Why the list is empty, when asking for it failed. */
	problem?: string;
}

/** Models each provider offers, asked for once and kept until its address or key changes. */
export class ModelStore {
	private readonly catalogues = new Map<string, Catalogue>();
	private detected: Set<string> | undefined;

	constructor(private readonly secrets: vscode.SecretStorage, private readonly update: () => void) { }

	get(id: string): Catalogue | undefined {
		return this.catalogues.get(id);
	}

	forget(id: string): void {
		this.catalogues.delete(id);
	}

	async load(profile: ProviderProfile): Promise<void> {
		const known = this.catalogues.get(profile.id);
		if (known && !known.problem) {
			return;
		}
		const entry: Catalogue = { loading: true, models: [] };
		this.catalogues.set(profile.id, entry);
		this.update();
		try {
			entry.models = await listModels(profile, this.secrets);
		} catch (error) {
			entry.problem = (error as Error).message;
		}
		entry.loading = false;
	}

	async findPresets(): Promise<void> {
		this.detected = new Set((await detectCliPresets()).map(p => p.id));
	}

	/** What can be added, with the CLIs found on this machine marked. */
	presets() {
		const describe = ({ id, label, type, command, baseUrl }: ProviderProfile) => ({
			id, label, type, detail: command ?? baseUrl ?? '', detected: this.detected?.has(id) ?? false,
		});
		return { searched: Boolean(this.detected), cli: CLI_PRESETS.map(describe), hosted: HOSTED_PRESETS.map(describe) };
	}
}
