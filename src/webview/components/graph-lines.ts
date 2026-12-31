import type { GraphRow, Lane } from '../../git/lanes';
import { h } from '../dom';

const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 40;
const STEP = 12;
const COLORS = 6;
/** More lanes than this would leave no room for the text. The rest share the last one. */
const MAX_LANES = 7;

const x = (lane: number) => 7 + Math.min(lane, MAX_LANES - 1) * STEP;

function element(name: string, attributes: Record<string, string>): SVGElement {
	const el = document.createElementNS(SVG, name);
	Object.entries(attributes).forEach(([key, value]) => el.setAttribute(key, value));
	return el;
}

const line = ({ color }: Lane, d: string) => element('path', { d, class: `lane c${color % COLORS}` });

/** How many lanes to leave room for, so that all texts start at the same place. */
export function lanesIn(rows: GraphRow[]): number {
	return Math.min(MAX_LANES, Math.max(1, ...rows.map(r => 1 + Math.max(r.lane, ...[...r.up, ...r.down, ...r.pass].map(l => l.lane)))));
}

/** The lines and the dot of one commit. */
export function graphLines(row: GraphRow, lanes: number, hollow: boolean): SVGElement {
	const width = String(lanes * STEP + 4);
	const middle = HEIGHT / 2;
	const at = x(row.lane);
	const svg = element('svg', { width, height: String(HEIGHT), viewBox: `0 0 ${width} ${HEIGHT}`, class: 'lines', 'aria-hidden': 'true' });
	svg.append(
		...row.pass.map(l => line(l, `M${x(l.lane)} 0V${HEIGHT}`)),
		...row.up.map(l => line(l, `M${x(l.lane)} 0C${x(l.lane)} ${middle / 2} ${at} ${middle / 2} ${at} ${middle}`)),
		...row.down.map(l => line(l, `M${at} ${middle}C${at} ${middle * 1.5} ${x(l.lane)} ${middle * 1.5} ${x(l.lane)} ${HEIGHT}`)),
		element('circle', { cx: String(at), cy: String(middle), r: '4', class: `dot c${row.color % COLORS}${hollow ? ' hollow' : ''}` }),
	);
	return svg;
}

/** The same for a commit whose text takes more than one line. */
export function tallLines(row: GraphRow, lanes: number, hollow: boolean): HTMLElement {
	return h('div', { class: 'tall' }, graphLines(row, lanes, hollow), linesBelow(row, lanes));
}

/** Only the lines that go on below a commit, to stretch beside its details. */
export function linesBelow(row: GraphRow, lanes: number): HTMLElement {
	const width = String(lanes * STEP + 4);
	const svg = element('svg', { width, viewBox: `0 0 ${width} 10`, preserveAspectRatio: 'none', class: 'lines stretch', 'aria-hidden': 'true' });
	const below = new Map([...row.pass, ...row.down].map(l => [l.lane, l]));
	svg.append(...[...below.values()].map(l => line(l, `M${x(l.lane)} 0V10`)));
	// Holds the width open. A style attribute would do, but the panel's security policy forbids those.
	const space = element('svg', { width, height: '1', class: 'lines' });
	return h('div', { class: 'beside' }, space, svg);
}
