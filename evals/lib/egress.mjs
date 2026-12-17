// Network access for sandboxed runs. A run's sandbox allows connections to
// this machine only. The runner starts one loopback server that:
//
//   - forwards HTTPS (CONNECT) to hosts on the allowlist and refuses every
//     other host, recording the refusal against the run that asked;
//   - serves AWS credentials for one named profile, so a run reaches its model
//     provider without reading the user's AWS configuration or running a
//     credential helper that needs wider network access.
//
// Each run reaches the server through a proxy URL that carries the run's id as
// the proxy user name.

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { connect } from "node:net";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const CONNECT_ATTEMPTS = 6;

/** Turns a host pattern with `*` wildcards into an anchored expression. */
function hostPattern(pattern) {
	return new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^.]*")}$`, "i");
}

function runIdFrom(request) {
	const header = request.headers["proxy-authorization"] ?? "";
	const match = /^Basic (.+)$/.exec(header);
	return match ? Buffer.from(match[1], "base64").toString().split(":")[0] : "unknown";
}

/**
 * Starts the egress server on a loopback port.
 * `allowHosts` are host patterns; `*` matches within one DNS label.
 * `awsProfile` names the profile whose credentials the server hands out.
 */
export async function startEgress({ allowHosts, awsProfile }) {
	const allowed = allowHosts.map(hostPattern);
	const denied = new Map();
	const token = randomBytes(24).toString("hex");
	let credentials;

	/** Credentials in the `credential_process` format, refreshed when they are within five minutes of expiry. */
	async function awsCredentials() {
		const fresh = credentials && Date.parse(credentials.Expiration ?? "") - Date.now() > 5 * 60_000;
		if (!fresh) {
			const { stdout } = await execFileAsync("aws", ["configure", "export-credentials", "--profile", awsProfile, "--format", "process"], { encoding: "utf8" });
			credentials = JSON.parse(stdout);
		}
		return credentials;
	}

	const server = createServer(async (request, response) => {
		const path = request.url.startsWith("http") ? new URL(request.url).pathname : request.url;
		if (awsProfile && path === `/credentials/${token}`) {
			try {
				response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(await awsCredentials()));
			} catch (error) {
				response.writeHead(500).end(String(error.message).slice(0, 300));
			}
			return;
		}
		response.writeHead(403).end("this run has no access to that address\n");
	});

	server.on("clientError", (_error, socket) => socket.destroy());
	server.on("connect", (request, client, head) => {
		// A client that resets its connection at any point ends that connection only.
		client.on("error", () => client.destroy());
		const [host, port = "443"] = request.url.split(":");
		if (!allowed.some((pattern) => pattern.test(host))) {
			const run = runIdFrom(request);
			if (!denied.has(run)) denied.set(run, new Set());
			denied.get(run).add(host);
			client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
			return;
		}
		// A connection attempt that fails is tried again, so a brief network
		// fault on this machine does not end a run that is an hour in.
		const open = (attempt) => {
			const upstream = connect(Number(port), host);
			upstream.once("connect", () => {
				upstream.removeAllListeners("error");
				client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
				if (head.length) upstream.write(head);
				upstream.pipe(client);
				client.pipe(upstream);
				upstream.on("error", () => client.destroy());
				upstream.on("close", () => client.destroy());
				client.on("close", () => upstream.destroy());
			});
			upstream.once("error", () => {
				upstream.destroy();
				if (client.destroyed) return;
				if (attempt >= CONNECT_ATTEMPTS) client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
				else setTimeout(() => open(attempt + 1), 500 * 2 ** attempt);
			});
		};
		open(1);
	});

	const sockets = new Set();
	server.on("connection", (socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	return {
		/** Proxy URL for one run. */
		proxyUrl: (runId) => `http://${encodeURIComponent(runId)}:x@127.0.0.1:${port}`,
		/** Shell command that prints the profile's credentials, for an AWS `credential_process` entry. */
		credentialCommand: awsProfile ? `/usr/bin/curl -s --noproxy 127.0.0.1 http://127.0.0.1:${port}/credentials/${token}` : undefined,
		/** Hosts a run asked for and was refused, in first-seen order. The record is cleared when read. */
		takeDenied(runId) {
			const hosts = [...(denied.get(runId) ?? [])];
			denied.delete(runId);
			return hosts;
		},
		/** Stops the server and drops the connections it still holds. */
		close() {
			for (const socket of sockets) socket.destroy();
			server.closeAllConnections();
			return new Promise((resolve) => server.close(resolve));
		},
	};
}
