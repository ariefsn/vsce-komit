import type { FormValue } from '../../core/setting-values';
import { h, select } from '../dom';
import { act, store, type State } from '../store';

export type SettingState = NonNullable<State['settings']>[number];

/** The control for one setting. Saved on leaving it, and put back when the value is refused. */
export function settingField(s: SettingState): HTMLElement {
	const id = `s-${s.key}`;
	const save = (value: FormValue) => {
		if (value !== s.value) {
			store.redrawAnyway = true;
			act({ type: 'setting', key: s.key, value });
		}
	};
	const reset = s.changed && h('button', {
		type: 'button', class: 'link', 'aria-label': `Reset ${s.label}`, onclick: () => act({ type: 'resetSetting', key: s.key }),
	}, 'Reset');
	const notes = [
		s.hint !== undefined && h('p', { class: 'muted small' }, s.hint),
		s.overridden && h('p', { class: 'muted small' }, 'This workspace has its own value, which wins here.'),
	];

	if (s.type === 'boolean') {
		return h('div', { class: 'field' },
			h('div', { class: 'row' },
				h('label', { class: 'check grow' }, h('input', {
					id, type: 'checkbox', checked: s.value === true, onchange: (e: Event) => save((e.target as HTMLInputElement).checked),
				}), s.label),
				reset),
			...notes);
	}
	return h('div', { class: 'field' },
		h('div', { class: 'row' }, h('label', { for: id, class: 'grow' }, s.label), reset),
		control(s, id, save),
		...notes);
}

function control(s: SettingState, id: string, save: (value: string) => void): HTMLElement {
	const value = String(s.value);
	if (s.type === 'enum') {
		return select((s.values ?? []).map(v => [v, v] as const), value, save, { id });
	}
	const props = {
		id, value, 'data-draft': true, spellcheck: 'false',
		onchange: (e: Event) => save((e.target as HTMLInputElement | HTMLTextAreaElement).value),
		onkeydown: (e: KeyboardEvent) => leaveOnKey(e, value),
	};
	return s.type === 'array' || s.multiline
		? h('textarea', { ...props, rows: s.multiline ? '6' : '4' })
		: h('input', { ...props, type: 'text', inputmode: s.type === 'number' ? 'numeric' : undefined });
}

/** Enter saves by leaving the field, except where it starts a new line. Escape puts the old text back. */
export function leaveOnKey(event: KeyboardEvent, original: string): void {
	const field = event.target as HTMLInputElement | HTMLTextAreaElement;
	if (event.key === 'Escape') {
		field.value = original;
	}
	if (event.key === 'Escape' || (event.key === 'Enter' && field instanceof HTMLInputElement)) {
		field.blur();
	}
}
