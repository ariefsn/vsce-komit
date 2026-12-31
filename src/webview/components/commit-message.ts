import { h } from '../dom';
import { store } from '../store';

/** As in the stylesheet, where a longer message is cut off. */
const MAX_LINES = 8;
const BULLET = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;

let watcher: ResizeObserver | undefined;

/** A message without its title, which the row of the commit already shows. */
export function bodyOf(message: string): string {
	const cut = /\n[ \t]*\n/.exec(message);
	return cut ? message.slice(cut.index).replace(/^\s*\n/, '').trimEnd() : '';
}

/** Lines as they are, and bullets with their text lined up when it wraps. */
function lines(body: string): HTMLElement[] {
	const blocks: HTMLElement[] = [];
	let bullet: HTMLElement | undefined;
	for (const line of body.split('\n')) {
		const [, indent, sign, text] = BULLET.exec(line) ?? [];
		if (sign) {
			bullet = h('span', { class: 'grow' }, text);
			const depth = Math.min(3, Math.floor(indent.replace(/\t/g, '  ').length / 2));
			blocks.push(h('div', { class: `bullet n${depth}` }, h('span', {}, /\d/.test(sign) ? sign : '•'), bullet));
		} else if (bullet && /^\s+\S/.test(line)) {
			bullet.append(`\n${line.trim()}`);
		} else {
			bullet = undefined;
			blocks.push(h('div', {}, line || ' '));
		}
	}
	return blocks;
}

/** Cut off after some lines, with a button for the rest when there is any. */
export function commitMessage(id: string, message: string): HTMLElement[] {
	watcher?.disconnect();
	const body = bodyOf(message);
	if (!body.trim()) {
		return [];
	}
	const whole = store.wholeMessage === id;
	const text = h('div', { class: whole ? 'commit-message' : 'commit-message cut' }, lines(body));
	const more = h('button', {
		type: 'button', class: 'link small more-text', id: 'whole-message', 'aria-expanded': String(whole),
		onclick: () => {
			store.wholeMessage = whole ? undefined : id;
			store.redraw();
		},
	}, whole ? 'Show less' : 'Show more');
	more.hidden = true;
	// How much fits depends on the width of the panel.
	watcher = new ResizeObserver(() => {
		more.hidden = text.scrollHeight <= parseFloat(getComputedStyle(text).lineHeight) * MAX_LINES + 1;
	});
	watcher.observe(text);
	return [text, more];
}
