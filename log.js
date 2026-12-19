/**
 * @file Local interaction log feeding the training learning loop. Appends
 * proposal and feedback records as JSON lines to STW_ASSISTANT_LOG
 * (default .data/interactions.jsonl, "off" disables). The log stays on this
 * machine; proposal-write failures never interrupt a chat request.
 *
 * @author Copilot
 * @license AGPL-3.0-or-later
 */
import { appendFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const outcomes = ["accepted", "edited", "rejected"];

function logFile() {
	const configured = process.env.STW_ASSISTANT_LOG || ".data/interactions.jsonl";
	return configured === "off" ? null : resolve(configured);
}

async function append(record) {
	const file = logFile();
	if (!file) return;
	await mkdir(dirname(file), { recursive: true });
	await appendFile(file, JSON.stringify(record) + "\n");
}

async function logProposal({ provider, model, element, messages, answer, changes, targetUuid, edits, creates, moves }) {
	const id = randomUUID();
	try {
		await append({
			type: "proposal",
			id,
			time: new Date().toISOString(),
			...(provider !== undefined ? { provider } : {}),
			model,
			element,
			messages,
			answer,
			changes,
			...(targetUuid !== undefined ? { targetUuid } : {}),
			...(edits !== undefined ? { edits } : {}),
			...(creates !== undefined ? { creates } : {}),
			...(moves !== undefined ? { moves } : {})
		});
	} catch (error) {
		console.error("Could not log proposal:", error.message);
	}
	return id;
}

function isRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function logFeedback({ id, outcome, final } = {}) {
	if (typeof id !== "string" || !id || id.length > 100) throw new TypeError("Invalid proposal id");
	if (!outcomes.includes(outcome)) throw new TypeError("outcome must be accepted, edited or rejected");
	if (final !== undefined && !(isRecord(final) && Object.values(final).every((value) => typeof value === "string"))) {
		throw new TypeError("final must map fields to strings");
	}
	await append({ type: "feedback", id, time: new Date().toISOString(), outcome, ...(final ? { final } : {}) });
}

export { logFeedback, logProposal };
