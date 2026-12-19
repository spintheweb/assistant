/**
 * @file Token-authenticated local HTTP server for the Spin the Web assistant.
 * Listens on 127.0.0.1 and forwards chat requests to Gemini (Interactions API v1)
 * or local Ollama, returning proposals only; it never applies changes. Exchanges
 * and review outcomes are appended to a local interaction log for the learning loop.
 *
 * @author Copilot
 * @license AGPL-3.0-or-later
 */
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { DEFAULT_GEMINI_MODEL, DEFAULT_OLLAMA_MODEL, generate, knowledgeStatus, resolveOllamaUrl } from "./assistant.js";
import { logFeedback, logProposal } from "./log.js";

const token = process.env.STW_ASSISTANT_TOKEN;
if (!token || token.length < 32) throw new Error("STW_ASSISTANT_TOKEN must contain at least 32 characters");
const port = Number(process.env.STW_ASSISTANT_PORT || 11435);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid STW_ASSISTANT_PORT");

const provider = (process.env.STW_ASSISTANT_PROVIDER || (process.env.GEMINI_API_KEY ? "gemini" : "ollama")).toLowerCase();
if (!["ollama", "gemini"].includes(provider)) {
	throw new Error(`Unsupported STW_ASSISTANT_PROVIDER: ${provider}`);
}
if (provider === "gemini" && !process.env.GEMINI_API_KEY) {
	throw new Error("GEMINI_API_KEY is required when STW_ASSISTANT_PROVIDER=gemini");
}
const model = process.env.STW_ASSISTANT_MODEL || (provider === "gemini" ? DEFAULT_GEMINI_MODEL : DEFAULT_OLLAMA_MODEL);
const apiKey = process.env.GEMINI_API_KEY;
const apiBase = process.env.GEMINI_API_BASE;
const ollamaUrl = provider === "ollama" ? resolveOllamaUrl(process.env.OLLAMA_HOST) : undefined;
const maxBodyBytes = Number(process.env.STW_ASSISTANT_MAX_REQUEST_BYTES || 8 * 1024 * 1024);
const knowledge = knowledgeStatus();

function authorized(header) {
	const supplied = Buffer.from(header || "");
	const expected = Buffer.from(`Bearer ${token}`);
	return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

createServer(async (request, response) => {
	response.setHeader("Content-Type", "application/json");
	response.setHeader("Cache-Control", "no-store");
	const controller = new AbortController();
	response.on("close", () => {
		if (!response.writableFinished) controller.abort(new Error("Client cancelled the request"));
	});
	try {
		if (!authorized(request.headers.authorization)) {
			response.writeHead(401).end(JSON.stringify({ error: "Unauthorized" }));
			return;
		}
		if (request.method === "GET" && request.url === "/health") {
			response.writeHead(200).end(JSON.stringify({ ok: true, provider, model, knowledge, ...(ollamaUrl ? { ollamaUrl } : {}) }));
			return;
		}
		if (request.method !== "POST" || !["/chat", "/feedback"].includes(request.url)) {
			response.writeHead(404).end(JSON.stringify({ error: "Not found" }));
			return;
		}
		let size = 0;
		const chunks = [];
		for await (const chunk of request) {
			size += chunk.length;
			if (size > maxBodyBytes) {
				response.writeHead(413).end(JSON.stringify({ error: "Request too large" }));
				return;
			}
			chunks.push(chunk);
		}
		const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		if (request.url === "/feedback") {
			await logFeedback(body);
			response.writeHead(204).end();
			return;
		}
		const result = await generate(body, { provider, model, apiKey, apiBase, ollamaUrl, signal: controller.signal });
		if (controller.signal.aborted) return;
		if (Array.isArray(result?.pendingToolCalls) && result?.continuation) {
			response.writeHead(200).end(JSON.stringify({ ...result, provider, model }));
			return;
		}
		const proposalId = await logProposal({ provider, model, element: body.element, messages: body.messages, ...result });
		response.writeHead(200).end(JSON.stringify({ ...result, proposalId, provider, model }));
	} catch (error) {
		if (controller.signal.aborted) {
			console.log("Assistant request cancelled by client");
			return;
		}
		if (response.headersSent || response.destroyed) return;
		const status = error instanceof TypeError || error instanceof SyntaxError ? 400 : 502;
		console.error("Assistant request failed:", error.message);
		response.writeHead(status).end(JSON.stringify({ error: error.message }));
	}
}).listen(port, "127.0.0.1", () => console.log(`STW Assistant listening on 127.0.0.1:${port} (${provider}: ${model})`));
