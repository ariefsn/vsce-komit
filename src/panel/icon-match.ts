/** The parts of a file icon theme that Komit uses. See "File Icon Theme" in the VS Code docs. */
export interface Associations {
	file?: string;
	fileNames?: Record<string, string>;
	fileExtensions?: Record<string, string>;
	languageIds?: Record<string, string>;
}

export interface IconDefinition {
	iconPath?: string;
	fontCharacter?: string;
	fontColor?: string;
	fontSize?: string;
	fontId?: string;
}

export interface IconFont {
	id: string;
	src: { path: string; format: string }[];
	weight?: string;
	style?: string;
	size?: string;
}

export interface ThemeFile extends Associations {
	iconDefinitions?: Record<string, IconDefinition>;
	fonts?: IconFont[];
	light?: Associations;
	highContrast?: Associations;
}

export type Variant = 'dark' | 'light' | 'highContrast';

export interface LanguageContribution {
	id: string;
	extensions?: string[];
	filenames?: string[];
	filenamePatterns?: string[];
}

type Find = (name: string) => string | undefined;

const lower = (record: Record<string, string> | undefined) =>
	new Map(Object.entries(record ?? {}).map(([key, value]) => [key.toLowerCase(), value]));

/** `a.spec.ts` ends with `spec.ts` and with `ts`, and `.gitignore` with `gitignore`. */
function endings(name: string): string[] {
	const parts = name.split('.');
	return parts.slice(1).map((_, i) => parts.slice(i + 1).join('.')).filter(Boolean);
}

/** Finds the icon of a file the way the editor does: by its name, then its longest ending, then its language. */
export function iconMatcher(theme: ThemeFile, variant: Variant, languageOf: Find): Find {
	const own = variant === 'dark' ? undefined : theme[variant];
	const layers = [own, theme].map(layer => ({
		names: lower(layer?.fileNames), extensions: lower(layer?.fileExtensions), languages: lower(layer?.languageIds),
	}));
	const pick = (kind: 'names' | 'extensions' | 'languages', key: string) =>
		layers.map(layer => layer[kind].get(key)).find(id => id !== undefined);

	return given => {
		const name = given.toLowerCase();
		const byName = pick('names', name);
		if (byName !== undefined) {
			return byName;
		}
		for (const ending of endings(name)) {
			const id = pick('extensions', ending);
			if (id !== undefined) {
				return id;
			}
		}
		const language = languageOf(name);
		return (language && pick('languages', language.toLowerCase())) ?? own?.file ?? theme.file;
	};
}

function globs(patterns: [string, string][]): Find {
	const tests = patterns
		.map(([pattern, id]) => [pattern.toLowerCase().replace(/^\*\*\//, ''), id] as const)
		// One for a whole path says nothing about a name.
		.filter(([pattern]) => !pattern.includes('/'))
		.map(([pattern, id]) => [new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`), id] as const);
	return name => tests.find(([test]) => test.test(name))?.[1];
}

/** The language of a file by its name. What the user set in files.associations comes first. */
export function languageMatcher(languages: LanguageContribution[], associations: Record<string, string>): Find {
	const names = new Map<string, string>();
	const extensions = new Map<string, string>();
	const patterns: [string, string][] = [];
	for (const { id, ...by } of languages) {
		by.filenames?.forEach(name => names.set(name.toLowerCase(), id));
		by.extensions?.forEach(extension => extensions.set(extension.toLowerCase().replace(/^\./, ''), id));
		by.filenamePatterns?.forEach(pattern => patterns.push([pattern, id]));
	}
	const chosen = globs(Object.entries(associations));
	const contributed = globs(patterns);
	return given => {
		const name = given.toLowerCase();
		return chosen(name) ?? names.get(name) ?? contributed(name)
			?? endings(name).map(ending => extensions.get(ending)).find(Boolean);
	};
}
