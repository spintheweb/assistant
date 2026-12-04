/**
 * @file Token-authenticated local HTTP server for the Spin the Web assistant.
 * Listens on 127.0.0.1 and forwards chat requests to the local Ollama model,
 * returning proposals only; it never applies changes. Exchanges and review
 * outcomes are appended to a local interaction log for the learning loop.
 * 
 * @author Copilot
 * @license Apache-2.0
 */
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { generate } from "./assistant.js";
import { logFeedback, logProposal } from "./log.js";

const token = process.env.STW_ASSISTANT_TOKEN;
if (!token || token.length < 32) throw new Error("STW_ASSISTANT_TOKEN must contain at least 32 characters");
const port = Number(process.env.STW_ASSISTANT_PORT || 11435);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid STW_ASSISTANT_PORT");
const model = process.env.STW_ASSISTANT_MODEL || "qwen2.5-coder:7b";

function authorized(header) {
	const supplied = Buffer.from(header || "");
	const expected = Buffer.from(`Bearer ${token}`);
	return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

createServer(async (request, response) => {
	response.setHeader("Content-Type", "application/json");
	response.setHeader("Cache-Control", "no-store");
	try {
		if (!authorized(request.headers.authorization)) {
			response.writeHead(401).end(JSON.stringify({ error: "Unauthorized" }));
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
			if (size > 2097152) {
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
		const result = await generate(body, { model });
		const proposalId = await logProposal({ model, element: body.element, messages: body.messages, ...result });
		response.writeHead(200).end(JSON.stringify({ ...result, proposalId }));
	} catch (error) {
		const status = error instanceof TypeError || error instanceof SyntaxError ? 400 : 502;
		console.error("Assistant request failed:", error.message);
		response.writeHead(status).end(JSON.stringify({ error: error.message }));
	}
}).listen(port, "127.0.0.1", () => console.log(`STW Assistant listening on 127.0.0.1:${port}`));
