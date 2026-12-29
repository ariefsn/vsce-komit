// @ts-check
(() => {
	// @ts-ignore: provided by the webview host
	const vscode = acquireVsCodeApi();
	const app = /** @type {HTMLElement} */ (document.getElementById('app'));
	const saved = vscode.getState() ?? {};

	const TABS = [['commit', 'Commit'], ['pr', 'PR'], ['providers', 'Providers'], ['settings', 'Settings']];
	let tab = TABS.some(([id]) => id === saved.tab) ? saved.tab : 'commit';
	let expanded = saved.expanded ?? null;
	const collapsed = new Set(saved.collapsed ?? []);
	let state = null;
	// Set after saving a field: a refused value leaves the state as it was, and the
	// field still has to go back to it.
	let redraw = false;

	// Text is sent with a number. State that has not seen the latest number yet
	// was built before the last keystroke, and must not overwrite it.
	let seq = 0;
	/** @type {Map<string, () => void>} */
	const pending = new Map();
	/** @type {Map<string, any>} */
	const timers = new Map();

	const send = message => vscode.postMessage(message);
	const remember = () => vscode.setState({ tab, expanded, collapsed: [...collapsed] });

	function later(key, action) {
		clearTimeout(timers.get(key));
		pending.set(key, action);
		timers.set(key, setTimeout(() => flush(key), 250));
	}
	function flush(key) {
		for (const [name, action] of [...pending]) {
			if (key === undefined || key === name) {
				clearTimeout(timers.get(name));
				pending.delete(name);
				action();
			}
		}
	}
	/** For buttons: whatever is still being typed goes first, so the action sees it. */
	function act(message) {
		flush(undefined);
		send({ root: state?.root, ...message });
	}

	/** Builds an element. Text only ever goes in as text, never as markup. */
	function h(tag, props = {}, ...children) {
		const el = document.createElement(tag);
		for (const [key, value] of Object.entries(props)) {
			if (value === undefined || value === null || value === false) {
				continue;
			}
			if (key.startsWith('on')) {
				el.addEventListener(key.slice(2), value);
			} else if (key === 'class') {
				el.className = value;
			} else if (key === 'value' || key === 'checked' || key === 'selected' || key === 'disabled') {
				el[key] = value;
			} else {
				el.setAttribute(key, value === true ? '' : value);
			}
		}
		el.append(...children.flat().filter(c => c !== undefined && c !== null && c !== false));
		return el;
	}

	const button = (label, message, props = {}) =>
		h('button', { type: 'button', ...props, onclick: () => act(message) }, label);

	const select = (options, value, onchange, props = {}) =>
		h('select', { ...props, onchange: e => onchange(e.target.value) },
			options.map(([id, label]) => h('option', { value: id, selected: id === value }, label)));

	function render() {
		if (!state) {
			return;
		}
		const focus = captureFocus();
		const scroll = [...app.querySelectorAll('[data-scroll]')].map(el => [el.getAttribute('data-scroll'), el.scrollTop]);
		const top = document.scrollingElement?.scrollTop ?? 0;

		app.replaceChildren(
			h('div', { class: 'tabs', role: 'tablist', onkeydown: moveTab }, TABS.map(([id, label]) =>
				h('button', {
					type: 'button', role: 'tab', id: `tab-${id}`, 'aria-selected': String(id === tab), 'aria-controls': 'view',
					tabindex: id === tab ? '0' : '-1', onclick: () => openTab(id),
				}, id === 'pr' && state.pr?.noun === 'MR' ? 'MR' : label))),
			h('main', { id: 'view', role: 'tabpanel', 'aria-labelledby': `tab-${tab}` }, VIEWS[tab]()),
		);

		for (const [name, position] of scroll) {
			const el = app.querySelector(`[data-scroll="${name}"]`);
			if (el) {
				el.scrollTop = position;
			}
		}
		if (document.scrollingElement) {
			document.scrollingElement.scrollTop = top;
		}
		restoreFocus(focus);
	}

	function openTab(id) {
		flush(undefined);
		tab = id;
		remember();
		send({ type: 'tab', value: id });
		render();
	}

	function moveTab(event) {
		const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
		if (step) {
			const index = TABS.findIndex(([id]) => id === tab);
			openTab(TABS[(index + step + TABS.length) % TABS.length][0]);
			document.getElementById(`tab-${tab}`)?.focus();
		}
	}

	function captureFocus() {
		const el = /** @type {any} */ (document.activeElement);
		if (!el?.id || !app.contains(el)) {
			return undefined;
		}
		const typed = (el.tagName === 'INPUT' && el.type === 'text') || el.tagName === 'TEXTAREA';
		return {
			id: el.id,
			start: typed ? el.selectionStart : undefined,
			end: typed ? el.selectionEnd : undefined,
			scroll: el.scrollTop,
			// A provider field is saved on leaving it, so a redraw halfway keeps what is typed.
			draft: el.hasAttribute('data-draft') ? el.value : undefined,
		};
	}

	function restoreFocus(focus) {
		const el = /** @type {any} */ (focus && document.getElementById(focus.id));
		if (!el) {
			return;
		}
		if (focus.draft !== undefined) {
			el.value = focus.draft;
		}
		el.focus({ preventScroll: true });
		if (focus.start !== undefined) {
			el.setSelectionRange(focus.start, focus.end);
			el.scrollTop = focus.scroll;
		}
	}

	// ---- shared pieces

	function repoBar() {
		const refresh = h('button', { type: 'button', class: 'link', onclick: () => act({ type: 'refresh' }) }, 'Refresh');
		return h('div', { class: 'row card repo' },
			state.repos.length > 1
				? select(state.repos.map(r => [r.root, `${[r.name, r.branch].filter(Boolean).join(' · ')} (${r.count})`]), state.root,
					root => act({ type: 'selectRepo', root }), { id: 'repo', class: 'grow', 'aria-label': 'Repository' })
				: h('div', { class: 'grow ellipsis' }, h('strong', {}, state.repos[0].name), state.branch ? ` · ${state.branch}` : ''),
			refresh);
	}

	function providerLine() {
		const { provider } = state;
		if (!provider) {
			return h('div', { class: 'row muted' }, h('span', { class: 'grow' }, 'No provider yet'),
				button('Add provider', { type: 'addProvider' }, { class: 'link' }));
		}
		return h('div', { class: 'row muted' },
			button(provider.label, { type: 'command', value: 'komit.selectProvider' }, { class: 'link ellipsis', title: 'Switch provider' }),
			h('span', {}, '·'),
			button(provider.model, { type: 'command', value: 'komit.selectModel' }, { class: 'link ellipsis', title: 'Change model' }));
	}

	function unavailable() {
		if (!state.gitAvailable) {
			return h('p', { class: 'empty' }, 'The built-in Git extension is turned off. Turn it on and reload the window.');
		}
		if (!state.repos.length) {
			return h('p', { class: 'empty' }, 'No Git repository is open. Open a folder that has one.');
		}
		return undefined;
	}

	const busyLine = (label, cancel) => h('div', { class: 'row busy', role: 'status' },
		h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { class: 'grow' }, label),
		cancel && button('Cancel', cancel, { class: 'secondary' }));

	// ---- commit

	/** Collapsed cards and folders. Everything not in here is open. */
	const isOpen = key => !collapsed.has(key);
	function toggle(key) {
		if (!collapsed.delete(key)) {
			collapsed.add(key);
		}
		remember();
		render();
	}
	const chevron = open => h('span', { class: 'chevron', 'aria-hidden': 'true' }, open ? '▾' : '▸');

	/** Shows what clicking gives: the list icon while the tree is up, and the other way round. */
	function viewButton(group) {
		const next = state.commit.view === 'tree' ? 'list' : 'tree';
		return iconButton(`view-${group}`, `View as ${next}`,
			next === 'list' ? 'M2 4h12M2 8h12M2 12h12' : 'M2 3h7M5 8h9M5 13h9M2.500 3v10H5M2.500 8H5',
			() => act({ type: 'fileView', value: next }));
	}

	/** One button for both: it collapses while anything is open, and expands once nothing is. */
	function foldButton(group, base, tree) {
		const keys = folderPaths(tree).map(path => base + path);
		// With the top level closed nothing shows as open, whatever is inside.
		const anyOpen = tree.folders.some(f => isOpen(base + f.path));
		return iconButton(`fold-${group}`, anyOpen ? 'Collapse all' : 'Expand all',
			anyOpen ? 'M4 2l4 4 4-4M4 14l4-4 4 4' : 'M4 6l4-4 4 4M4 10l4 4 4-4',
			() => {
				keys.forEach(key => anyOpen ? collapsed.add(key) : collapsed.delete(key));
				remember();
				render();
			});
	}

	const folderPaths = node => node.folders.flatMap(f => [f.path, ...folderPaths(f)]);

	function iconButton(id, label, drawing, onclick) {
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
		svg.setAttribute('viewBox', '0 0 16 16');
		svg.setAttribute('aria-hidden', 'true');
		path.setAttribute('d', drawing);
		svg.append(path);
		const button = h('button', { type: 'button', class: 'icon', id, title: label, 'aria-label': label, onclick });
		button.append(svg);
		return button;
	}

	function fileGroup(group, title, { files, tree, total }) {
		const staged = group === 'staged';
		const type = staged ? 'unstage' : 'stage';
		const verb = staged ? 'Unstage' : 'Stage';
		const base = `${state.root}|${group}|`;
		const open = isOpen(base);
		const move = (what, message) => button(staged ? '−' : '+', { type, ...message }, {
			class: 'icon', title: verb, 'aria-label': `${verb} ${what}`,
		});
		const indent = depth => `d${Math.min(depth, 8)}`;

		const fileRow = (f, depth) => h('li', { class: `row ${indent(depth)}` },
			h('button', {
				type: 'button', class: 'file grow', id: `${base}file|${f.path}`, title: `${f.folder ? `${f.folder}/` : ''}${f.name} (${f.status})`,
				onclick: () => act({ type: 'open', path: f.path, staged }),
			},
				h('span', { class: `letter s-${f.letter}`, 'aria-label': f.status }, f.letter),
				h('span', { class: f.letter === 'D' ? 'name gone' : 'name' }, f.name),
				!tree && h('span', { class: 'folder' }, f.folder)),
			move(f.name, { path: f.path }));

		const folderRows = (folder, depth) => {
			const key = base + folder.path;
			const shown = isOpen(key);
			return [
				h('li', { class: `row ${indent(depth)}` },
					h('button', {
						type: 'button', class: 'file grow', id: key, title: folder.path, 'aria-expanded': String(shown), onclick: () => toggle(key),
					},
						chevron(shown), h('span', { class: 'name' }, folder.name),
						!shown && h('span', { class: 'muted small' }, String(folder.count))),
					move(`folder ${folder.path}`, { folder: folder.path })),
				...(shown ? treeRows(folder, depth + 1) : []),
			];
		};
		const treeRows = (node, depth) => [
			...node.folders.flatMap(f => folderRows(f, depth)),
			...node.files.map(f => fileRow(f, depth)),
		];

		return h('section', { class: 'card files' },
			h('div', { class: 'row head' },
				h('h2', { class: 'grow' }, h('button', {
					type: 'button', class: 'toggle', id: base, 'aria-expanded': String(open), onclick: () => toggle(base),
				}, chevron(open), title, h('span', { class: 'badge' }, String(total)))),
				open && tree?.folders.length > 0 && foldButton(group, base, tree),
				total > 0 && open && viewButton(group),
				total > 0 && button(`${verb} all`, { type }, { class: 'link' })),
			open && (total === 0
				? h('p', { class: 'muted none' }, staged ? 'Nothing staged' : 'No other changes')
				: h('ul', { 'data-scroll': group },
					tree ? treeRows(tree, 0) : files.map(f => fileRow(f, 0)),
					total > files.length && h('li', { class: 'muted none' }, `and ${total - files.length} more in Source Control`))));
	}

	function commitView() {
		const problem = unavailable();
		if (problem) {
			return problem;
		}
		const c = state.commit;
		const empty = c.staged.total + c.changes.total === 0;
		const busy = c.generating || c.committing;
		return [
			repoBar(),
			c.conflicts > 0 && h('p', { class: 'note' }, `${c.conflicts} file${c.conflicts === 1 ? ' has' : 's have'} conflicts. Resolve them in Source Control first.`),
			fileGroup('staged', 'Staged', c.staged),
			fileGroup('changes', 'Changes', c.changes),
			h('label', { for: 'message' }, 'Message'),
			h('textarea', {
				id: 'message', rows: '9', value: c.message, disabled: busy, spellcheck: 'true',
				placeholder: 'Generate a message, or type what the change is for and generate from that',
				oninput: e => {
					const { value } = e.target;
					const { root } = state;
					c.message = value;
					const mine = ++seq;
					later('message', () => send({ type: 'message', root, value, seq: mine }));
				},
				onkeydown: e => {
					if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
						act({ type: 'commit' });
					}
				},
			}),
			c.generating
				? busyLine('Generating message…', { type: 'cancel' })
				: h('div', { class: 'row' },
					button('Generate', { type: 'generate' }, { class: 'secondary grow', disabled: busy || empty }),
					button('Regenerate', { type: 'regenerate' }, {
						class: 'secondary grow', disabled: busy || empty, title: 'Ask for a different take on the same changes',
					})),
			button(c.committing ? 'Committing…' : 'Commit', { type: 'commit' }, { class: 'primary', disabled: busy || empty }),
			providerLine(),
		];
	}

	// ---- pull request

	function prView() {
		const problem = unavailable();
		if (problem) {
			return problem;
		}
		const p = state.pr;
		const { noun } = p;
		const busy = p.generating || p.creating;
		const typed = field => e => {
			p[field] = field === 'draft' ? e.target.checked : e.target.value;
			const { root } = state;
			const { title, body, draft } = p;
			const mine = ++seq;
			later('pr', () => send({ type: 'prText', root, title, body, draft, seq: mine }));
			if (field === 'title') {
				syncPrButtons();
			}
		};
		return [
			repoBar(),
			h('label', { for: 'base' }, 'Merge into'),
			p.bases.length
				? select(p.bases.map(b => [b, b]), p.base, value => act({ type: 'base', value }), { id: 'base', disabled: busy })
				: h('p', { class: 'muted none' }, p.loading ? 'Looking for branches…' : 'No other branch to compare against'),
			p.generating
				? busyLine(`Generating ${noun} description…`, { type: 'cancelPr' })
				: button(p.title ? 'Generate again' : 'Generate description', { type: 'generatePr' }, {
					class: p.title ? 'secondary' : 'primary', disabled: busy || !p.base,
				}),
			h('div', { class: 'row heading' }, h('label', { for: 'title', class: 'grow' }, 'Title'),
				button('Copy title', { type: 'copyTitle' }, { class: 'link', disabled: !p.title, 'data-needs-title': true })),
			h('input', { id: 'title', type: 'text', value: p.title, disabled: busy, oninput: typed('title') }),
			h('div', { class: 'row heading' }, h('label', { for: 'body', class: 'grow' }, 'Description'),
				button('Copy description', { type: 'copyBody' }, { class: 'link', disabled: !p.title, 'data-needs-title': true })),
			h('textarea', { id: 'body', rows: '14', value: p.body, disabled: busy, oninput: typed('body') }),
			button('Open in editor', { type: 'openPr' }, { class: 'secondary', disabled: !p.title, 'data-needs-title': true }),
			h('label', { class: 'check' },
				h('input', { id: 'draft', type: 'checkbox', checked: p.draft, disabled: busy || !p.canCreate, onchange: typed('draft') }),
				`Create as draft`),
			button(p.creating ? `Creating ${noun}…` : `Create ${noun}`, { type: 'createPr' }, {
				class: p.title ? 'primary' : 'secondary', disabled: busy || !p.canCreate || !p.title,
				...(p.canCreate ? { 'data-needs-title': true } : {}),
			}),
			p.canCreate
				? h('p', { class: 'muted small' }, `On ${p.target}. You confirm before anything is pushed or created.`)
				: !p.loading && h('p', { class: 'note' }, `${p.reason ?? ''} Copy the title and description into the web form instead.`),
			p.url && h('p', { class: 'note' }, button(p.url, { type: 'openUrl' }, { class: 'link wrap' })),
			providerLine(),
		];
	}

	/** Typing the first or last letter of a title changes which buttons work, without a redraw. */
	function syncPrButtons() {
		for (const el of app.querySelectorAll('[data-needs-title]')) {
			/** @type {HTMLButtonElement} */ (el).disabled = !state.pr.title;
		}
	}

	// ---- providers

	const chars = n => n > 0 ? `${n} characters` : 'no limit';
	const FIELDS = {
		label: { label: 'Name' },
		baseUrl: { label: 'Base URL' },
		model: { label: 'Model' },
		maxTokens: { label: 'Max tokens', placeholder: () => `Default: ${state.defaults.maxTokens}`, optional: true, hint: 'Raise it for reasoning models that run out before answering.' },
		reasoningEffort: { label: 'Reasoning effort' },
		messageChars: { label: 'Message length', placeholder: () => `Default: ${chars(state.defaults.messageChars)}`, optional: true, hint: 'Most characters in a commit message, trailers included. 0 for no limit.' },
	};

	function providerField(p, field) {
		const { label, placeholder, optional, hint } = FIELDS[field];
		const id = `p-${p.id}-${field}`;
		const value = p.values[field];
		const save = next => {
			if (next.trim() !== value) {
				redraw = true;
				send({ type: 'provider', id: p.id, action: 'field', field, value: next });
			}
		};

		if (field === 'model') {
			return h('div', { class: 'field' }, h('span', { class: 'label' }, label), h('div', { class: 'row' },
				h('span', { class: 'grow ellipsis' }, value || (p.type === 'cli' ? 'CLI default' : 'Not set')),
				button('Change', { type: 'provider', id: p.id, action: 'model' }, { class: 'link', 'aria-label': `Change model of ${p.label}` })));
		}
		if (field === 'reasoningEffort') {
			return h('div', { class: 'field' }, h('label', { for: id }, label),
				select([['', 'Not sent (model default)'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], value, save, { id }));
		}
		return h('div', { class: 'field' },
			h('div', { class: 'row' }, h('label', { for: id, class: 'grow' }, label),
				optional && value !== '' && h('button', { type: 'button', class: 'link', onclick: () => save('') }, 'Use default')),
			h('input', {
				id, type: 'text', value, placeholder: placeholder?.(), 'data-draft': true,
				inputmode: optional ? 'numeric' : undefined,
				onchange: e => save(e.target.value),
				onkeydown: e => {
					if (e.key === 'Enter') {
						e.target.blur();
					} else if (e.key === 'Escape') {
						e.target.value = value;
						e.target.blur();
					}
				},
			}),
			hint && h('p', { class: 'muted small' }, hint));
	}

	function providerCard(p) {
		const open = expanded === p.id;
		const detail = p.type === 'cli' ? p.command : p.values.baseUrl;
		return h('li', { class: p.active ? 'card active' : 'card' },
			h('button', {
				type: 'button', class: 'summary', id: `card-${p.id}`, 'aria-expanded': String(open),
				onclick: () => {
					expanded = open ? null : p.id;
					remember();
					render();
				},
			},
				h('span', { class: 'chevron', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
				h('span', { class: 'grow' },
					h('span', { class: 'title' }, p.label, p.active && h('span', { class: 'badge' }, 'Active')),
					h('span', { class: 'muted small ellipsis' }, [p.type === 'cli' ? 'CLI' : p.type === 'openai' ? 'OpenAI-compatible' : 'Anthropic', p.values.model, detail].filter(Boolean).join(' · ')))),
			open && h('div', { class: 'details' },
				p.fields.map(f => [
					providerField(p, f),
					f === 'baseUrl' && h('div', { class: 'field' }, h('span', { class: 'label' }, 'API key'), h('div', { class: 'row' },
						h('span', { class: 'grow' }, p.key === 'set' ? 'Set, in the OS keychain' : 'Not set'),
						button('Change', { type: 'provider', id: p.id, action: 'apiKey' }, { class: 'link', 'aria-label': `Change API key of ${p.label}` }))),
				]).flat(),
				h('div', { class: 'row' },
					!p.active && button('Activate', { type: 'provider', id: p.id, action: 'activate' }, { class: 'primary grow' }),
					button('Delete', { type: 'provider', id: p.id, action: 'delete' }, { class: 'secondary grow' }))));
	}

	function providersView() {
		return [
			state.providers.length
				? h('ul', { class: 'cards' }, state.providers.map(providerCard))
				: h('p', { class: 'empty' }, 'No providers yet. Add an AI CLI you are logged in to, or an API with a key.'),
			button('Add provider', { type: 'addProvider' }, { class: state.providers.length ? 'secondary' : 'primary' }),
		];
	}

	// ---- settings

	function settingsView() {
		const command = (label, value) => button(label, { type: 'command', value }, { class: 'secondary' });
		const permission = (field, label) => h('div', { class: 'field' },
			h('label', { for: `agent-${field}` }, label),
			select([['ask', 'Ask me in the editor'], ['allow', 'Allow without asking'], ['never', 'Never']], state.agent[field],
				value => act({ type: 'agentPermission', field, value }), { id: `agent-${field}` }));
		return [
			h('h2', {}, 'AI agents'),
			state.trusted
				? h('p', { class: 'muted small' }, 'Let Claude Code, Codex and other agents write messages, commit and open pull requests through Komit.')
				: h('p', { class: 'note' }, 'Agents cannot use Komit in this window until you trust the folder. ',
					button('Manage trust', { type: 'command', value: 'workbench.trust.manage' }, { class: 'link' })),
			command('Connect AI agents', 'komit.connectAgents'),
			permission('commit', 'When an agent wants to commit'),
			permission('createPr', 'When an agent wants to create a PR or MR'),
			h('h2', {}, 'Messages'),
			command('Edit prompt', 'komit.editPrompt'),
			command('Edit signature', 'komit.editSignature'),
			h('h2', {}, 'Everything else'),
			command('Configure', 'komit.configure'),
			command('Open settings', 'komit.openSettings'),
		];
	}

	const VIEWS = { commit: commitView, pr: prView, providers: providersView, settings: settingsView };

	window.addEventListener('message', event => {
		if (event.data?.type !== 'state') {
			return;
		}
		const next = event.data.state;
		// Keep text that is newer here than in this state.
		if (state && next.seq < seq && next.root === state.root) {
			if (next.commit && state.commit) {
				next.commit.message = state.commit.message;
			}
			if (next.pr && state.pr) {
				Object.assign(next.pr, { title: state.pr.title, body: state.pr.body, draft: state.pr.draft });
			}
		}
		if (!redraw && JSON.stringify(next) === JSON.stringify(state)) {
			return;
		}
		redraw = false;
		state = next;
		render();
	});
	window.addEventListener('blur', () => flush(undefined));

	send({ type: 'tab', value: tab, seq: 0 });
})();
