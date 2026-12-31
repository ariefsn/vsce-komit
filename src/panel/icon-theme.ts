import { parse } from 'jsonc-parser';
import * as vscode from 'vscode';
import { output } from '../core/errors';
import { iconMatcher, type LanguageContribution, languageMatcher, type ThemeFile, type Variant } from './icon-match';

interface Found {
	id: string;
	/** Of the extension the theme is from. */
	root: vscode.Uri;
	file: vscode.Uri;
}

interface Loaded extends Found {
	theme: ThemeFile;
	iconFor: (name: string) => string | undefined;
}

/** What draws one icon: a picture, or a letter of a font. */
export interface Icon {
	src?: string;
	character?: string;
	color?: string;
	size?: string;
	font?: string;
}

export interface IconSet {
	fonts: { family: string; src: string; weight: string; style: string }[];
	icons: Record<string, Icon>;
	/** Which icon each file name has, in lower case. */
	files: Record<string, string>;
}

/**
 * The file icons of the editor. It has no way to use them in a webview, so the
 * theme is read from the extension it comes with.
 */
export class IconTheme {
	private loading: Promise<Loaded | undefined> | undefined;

	/** Another theme, other colors, or other languages. */
	reset(): void {
		this.loading = undefined;
	}

	/** Undefined when no icon theme is chosen, or its extension is not in reach. */
	private find(): Found | undefined {
		const id = vscode.workspace.getConfiguration('workbench').get<string | null>('iconTheme');
		for (const extension of id ? vscode.extensions.all : []) {
			const themes: unknown = extension.packageJSON?.contributes?.iconThemes;
			const theme = Array.isArray(themes) ? (themes as { id?: string; path?: string }[]).find(t => t?.id === id) : undefined;
			if (theme?.path) {
				return { id: id!, root: extension.extensionUri, file: vscode.Uri.joinPath(extension.extensionUri, theme.path) };
			}
		}
		return undefined;
	}

	/** The folder the webview has to be allowed to load from. */
	get root(): vscode.Uri | undefined {
		return this.find()?.root;
	}

	private async load(): Promise<Loaded | undefined> {
		const found = this.find();
		if (!found) {
			return undefined;
		}
		try {
			const theme: unknown = parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(found.file)), [], { allowTrailingComma: true });
			if (typeof theme !== 'object' || theme === null) {
				throw new Error('It is not a JSON object.');
			}
			const languages = vscode.extensions.all.flatMap(e => {
				const own: unknown = e.packageJSON?.contributes?.languages;
				return Array.isArray(own) ? (own as LanguageContribution[]).filter(l => typeof l?.id === 'string') : [];
			});
			const associations = vscode.workspace.getConfiguration('files').get<Record<string, string>>('associations') ?? {};
			return { ...found, theme, iconFor: iconMatcher(theme, variant(), languageMatcher(languages, associations)) };
		} catch (error) {
			output().warn(`Could not read the file icon theme ${found.id}, so the panel shows no icons. ${(error as Error).message}`);
			return undefined;
		}
	}

	/** The icons for these files, and nothing of the theme beyond that. */
	async describe(names: Iterable<string>, toWebview: (uri: vscode.Uri) => string): Promise<IconSet | undefined> {
		const loaded = await (this.loading ??= this.load());
		if (!loaded) {
			return undefined;
		}
		const { id: themeId, file, theme, iconFor } = loaded;
		const address = (path: string) => toWebview(vscode.Uri.joinPath(file, '..', path));
		const family = (font: string) => `komit ${themeId} ${font}`.replace(/[^\w -]/g, '-');
		const set: IconSet = { fonts: [], icons: {}, files: {} };
		const used = new Set<string>();
		for (const name of new Set([...names].map(n => n.toLowerCase()))) {
			const id = iconFor(name);
			const definition = id === undefined ? undefined : theme.iconDefinitions?.[id];
			if (id === undefined || !definition) {
				continue;
			}
			set.files[name] = id;
			if (definition.iconPath) {
				set.icons[id] ??= { src: address(definition.iconPath) };
			} else if (definition.fontCharacter) {
				const font = theme.fonts?.find(f => f.id === definition.fontId) ?? theme.fonts?.[0];
				set.icons[id] ??= {
					character: character(definition.fontCharacter), color: definition.fontColor,
					size: definition.fontSize ?? font?.size, font: font && family(font.id),
				};
				if (font) {
					used.add(font.id);
				}
			}
		}
		set.fonts = (theme.fonts ?? []).filter(f => used.has(f.id)).map(f => ({
			family: family(f.id), weight: f.weight ?? 'normal', style: f.style ?? 'normal',
			src: f.src.map(({ path, format }) => `url("${address(path)}") format("${format}")`).join(', '),
		}));
		return set;
	}
}

/** Themes write it the way a stylesheet does, such as `\E001`. */
function character(text: string): string {
	const code = /^\\([0-9a-f]{1,6})$/i.exec(text)?.[1];
	return code && parseInt(code, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(code, 16)) : text;
}

function variant(): Variant {
	switch (vscode.window.activeColorTheme.kind) {
		case vscode.ColorThemeKind.Light: return 'light';
		case vscode.ColorThemeKind.Dark: return 'dark';
		default: return 'highContrast';
	}
}
