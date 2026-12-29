type Field = HTMLInputElement | HTMLTextAreaElement;

interface Focus {
	id: string;
	scroll: number;
	selection?: [number | null, number | null];
	/** A provider field is saved on leaving it, so a redraw halfway keeps what is typed. */
	draft?: string;
}

/** Remembers where the user was, for a redraw that replaces every element. */
export function captureFocus(app: HTMLElement): Focus | undefined {
	const el = document.activeElement as HTMLElement | null;
	if (!el?.id || !app.contains(el)) {
		return undefined;
	}
	const field = isTextField(el) ? el : undefined;
	return {
		id: el.id,
		scroll: el.scrollTop,
		selection: field && [field.selectionStart, field.selectionEnd],
		draft: field?.hasAttribute('data-draft') ? field.value : undefined,
	};
}

export function restoreFocus(focus: Focus | undefined): void {
	const el = focus && document.getElementById(focus.id);
	if (!el) {
		return;
	}
	const field = isTextField(el) ? el : undefined;
	if (field && focus.draft !== undefined) {
		field.value = focus.draft;
	}
	el.focus({ preventScroll: true });
	if (field && focus.selection) {
		field.setSelectionRange(...focus.selection);
		field.scrollTop = focus.scroll;
	}
}

function isTextField(el: Element): el is Field {
	return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && (el.type === 'text' || el.type === 'password'));
}
