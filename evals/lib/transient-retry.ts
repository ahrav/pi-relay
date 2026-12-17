import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Loaded in every eval arm. A model request that fails on a network or
 * capacity error is marked for pi's retry, so a connection drop during an
 * hour-long run costs one request and the run continues.
 */
const TRANSIENT = /proxy connection|socket hang up|econnreset|etimedout|epipe|econnrefused|und_err|premature close|stream (was )?(reset|closed|ended)|throttl|too many requests|overloaded|service ?unavailable|internal ?server|bad gateway|\b50[234]\b|operation was aborted/i;
const MARK = " (transient error; please retry your request)";

export default function transientRetry(pi: ExtensionAPI) {
	pi.on("message_end", (event) => {
		const message = event.message as { role?: string; stopReason?: string; errorMessage?: string };
		if (message.role !== "assistant" || message.stopReason !== "error") return undefined;
		const text = message.errorMessage ?? "";
		if (!text || text.endsWith(MARK) || !TRANSIENT.test(text)) return undefined;
		return { message: { ...event.message, errorMessage: text + MARK } as typeof event.message };
	});
}
