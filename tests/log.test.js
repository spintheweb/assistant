/**
 * @fileoverview Tests for the assistant interaction JSONL logger.
 *
 * @author Gemini
 * @license AGPL-3.0-or-later
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logFeedback, logProposal } from "../log.js";

async function withLog(path, run) {
	const previous = process.env.STW_ASSISTANT_LOG;
	process.env.STW_ASSISTANT_LOG = path;
	try {
		await run();
	} finally {
		if (previous === undefined) delete process.env.STW_ASSISTANT_LOG;
		else process.env.STW_ASSISTANT_LOG = previous;
	}
}

test("logs proposals and feedback as linked JSON lines", async () => {
	const file = join(tmpdir(), `stw-assistant-log-${process.pid}.jsonl`);
	await rm(file, { force: true });
	await withLog(file, async () => {
		const id = await logProposal({
			provider: "gemini",
			model: "test", element: { uuid: "p1" },
			messages: [{ role: "user", content: "Rename this" }],
			answer: "Rename", changes: { name: "New" },
			targetUuid: "p1",
			creates: [{ type: "Page", parentUuid: "a1", name: "Child" }]
		});
		await logFeedback({ id, outcome: "edited", final: { name: "Newer" } });
		const lines = (await readFile(file, "utf8")).trim().split("\n").map(JSON.parse);
		assert.equal(lines.length, 2);
		assert.deepEqual(
			[
				lines[0].type, lines[0].id, lines[0].provider, lines[0].changes, lines[0].targetUuid, lines[0].creates,
				lines[1].type, lines[1].id, lines[1].outcome, lines[1].final
			],
			[
				"proposal", id, "gemini", { name: "New" }, "p1", [{ type: "Page", parentUuid: "a1", name: "Child" }],
				"feedback", id, "edited", { name: "Newer" }
			]
		);
	});
	await rm(file, { force: true });
});

test("honors STW_ASSISTANT_LOG=off and rejects invalid feedback", async () => {
	await withLog("off", async () => {
		assert.ok(await logProposal({ model: "test", element: null, messages: [], answer: "Hi", changes: {} }));
		await assert.rejects(logFeedback({ id: "", outcome: "accepted" }), /Invalid proposal id/);
		await assert.rejects(logFeedback({ id: "x", outcome: "maybe" }), /accepted, edited or rejected/);
		await assert.rejects(logFeedback({ id: "x", outcome: "edited", final: { name: 1 } }), /map fields to strings/);
	});
});
