import type { Icon } from '../../panel/icon-theme';
import { h } from '../dom';
import { store } from '../store';

const fonts = new Set<string>();
/** Kept, so that drawing the panel again does not load every picture again. */
const pictures = new Map<string, HTMLImageElement>();

/** The fonts of the icon theme, each loaded once. */
export function loadIconFonts(): void {
	for (const { family, src, weight, style } of store.state?.icons?.fonts ?? []) {
		if (!fonts.has(family + src)) {
			fonts.add(family + src);
			const font = new FontFace(family, src, { weight, style });
			document.fonts.add(font);
			// One that does not load leaves its icons blank, and nothing else.
			font.load().catch(() => document.fonts.delete(font));
		}
	}
}

/** The icon the editor has for a file with this name. False when the editor shows none. */
export function fileIcon(name: string): HTMLElement | false {
	const { icons } = store.state ?? {};
	if (!icons) {
		return false;
	}
	const key = name.toLowerCase();
	const icon = Object.hasOwn(icons.files, key) ? icons.icons[icons.files[key]] : undefined;
	return h('span', { class: 'file-icon', 'aria-hidden': 'true' }, icon && (icon.src ? picture(icon.src) : letter(icon)));
}

/** What happened to the file, at the end of its row as in Source Control. Without a letter it only keeps the buttons before it in line. */
export function statusLetter(letter = '', status?: string): HTMLElement {
	return h('span', { class: `letter s-${letter === '!' ? 'D' : letter}`, 'aria-label': status, title: status }, letter);
}

function picture(src: string): Node {
	let image = pictures.get(src);
	if (!image) {
		image = h('img', { src, alt: '', decoding: 'sync', draggable: 'false' });
		pictures.set(src, image);
	}
	return image.cloneNode();
}

function letter({ character, color, size, font }: Icon): HTMLElement {
	const el = h('span', {}, character);
	// Properties, as the panel's security policy forbids style attributes.
	el.style.fontFamily = font ? `"${font}"` : '';
	el.style.color = color ?? '';
	el.style.fontSize = size ?? '';
	return el;
}
