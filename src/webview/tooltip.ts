const DELAY_MS = 500;

/**
 * Tooltips drawn by the panel itself. RSCode shows the name of the panel for
 * every element instead of the element's own title, so `data-tip` stands in.
 */
export function startTooltips(): void {
	const tip = document.createElement('div');
	tip.className = 'tooltip';
	tip.hidden = true;
	document.body.append(tip);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let current: Element | null = null;

	const hide = () => {
		clearTimeout(timer);
		current = null;
		tip.hidden = true;
	};
	const consider = (target: EventTarget | null, delay: number) => {
		const el = target instanceof Element ? target.closest('[data-tip]') : null;
		if (el === current) {
			return;
		}
		hide();
		current = el;
		if (el) {
			timer = setTimeout(() => show(tip, el), delay);
		}
	};
	document.addEventListener('mouseover', e => consider(e.target, DELAY_MS));
	document.addEventListener('focusin', e => {
		if (e.target instanceof Element && e.target.matches(':focus-visible')) {
			consider(e.target, 0);
		}
	});
	for (const event of ['mousedown', 'keydown', 'focusout', 'scroll']) {
		document.addEventListener(event, hide, true);
	}
	document.documentElement.addEventListener('mouseleave', hide);
}

function show(tip: HTMLElement, el: Element): void {
	// A redraw may have replaced the element while the delay ran.
	if (!el.isConnected) {
		return;
	}
	tip.textContent = el.getAttribute('data-tip');
	tip.hidden = false;
	const box = el.getBoundingClientRect();
	const { offsetWidth: width, offsetHeight: height } = tip;
	const left = Math.max(4, Math.min(box.left, innerWidth - width - 4));
	const below = box.bottom + 4;
	tip.style.left = `${left}px`;
	tip.style.top = `${below + height > innerHeight ? box.top - height - 4 : below}px`;
}
