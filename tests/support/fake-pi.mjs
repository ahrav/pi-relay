// A minimal stand-in for pi's ExtensionAPI and ExtensionContext. It records
// what the extension registers and lets a test fire events at the handlers.

export function createFakePi({ tools = ["read", "bash", "Agent"], active = ["read", "bash", "Agent"] } = {}) {
	const handlers = new Map();
	const commands = new Map();
	const entries = [];
	const listeners = new Map();
	let activeTools = [...active];
	let loading = false;
	const pi = {
		on: (event, handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
		registerCommand: (name, options) => commands.set(name, options),
		getAllTools: () => tools.map((name) => ({ name })),
		getActiveTools: () => {
			if (loading) throw new Error("Extension runtime not initialized.");
			return [...activeTools];
		},
		setActiveTools: (names) => {
			activeTools = [...names];
		},
		events: {
			on: (channel, handler) => listeners.set(channel, [...(listeners.get(channel) ?? []), handler]),
			emit: (channel, data) => {
				for (const handler of listeners.get(channel) ?? []) handler(data);
			},
		},
		appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }),
	};
	return {
		pi,
		handlers,
		commands,
		listeners,
		entries,
		activeTools: () => [...activeTools],
		/** Runs `ask` as pi runs an extension that it loads: each question about the session throws. */
		whileLoading: (ask) => {
			loading = true;
			ask();
			loading = false;
		},
		/** Fires an event and returns the last handler result that is not undefined. */
		async fire(event, payload, ctx) {
			let result;
			for (const handler of handlers.get(event) ?? []) {
				const value = await handler(payload, ctx);
				if (value !== undefined) result = value;
			}
			return result;
		},
	};
}

export function createContext({ cwd, model = { provider: "prov", id: "big-model" }, trusted = true, branch = [], hasUI = true } = {}) {
	const status = new Map();
	const notifications = [];
	const context = {
		statusCalls: 0,
		cwd,
		hasUI,
		model,
		isProjectTrusted: () => trusted,
		sessionManager: { getBranch: () => branch, getSessionId: () => "session-1" },
		ui: {
			setStatus: (key, text) => {
				context.statusCalls++;
				if (text === undefined) status.delete(key);
				else status.set(key, text);
			},
			notify: (message, level) => notifications.push({ message, level }),
		},
		status,
		notifications,
	};
	return context;
}

/**
 * A before_agent_start event with an empty section map. Like pi's event, its
 * `systemPrompt` renders the section map, unless `forced` is given: then an
 * earlier handler has replaced the whole prompt and the map is not rendered.
 */
export function startEvent(prompt = "do the work", forced) {
	const systemPromptOptions = { sections: {} };
	return {
		type: "before_agent_start",
		messageType: "user",
		prompt,
		systemPromptOptions,
		get systemPrompt() {
			if (forced !== undefined) return forced;
			return ["base prompt", ...Object.entries(systemPromptOptions.sections).map(([tag, text]) => `<${tag}>\n${text}\n</${tag}>`)].join("\n\n");
		},
	};
}
