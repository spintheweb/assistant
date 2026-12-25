/**
 * @fileoverview Tests for the Spin the Web Studio AI Assistant generation engine.
 *
 * @author Gemini
 * @license AGPL-3.0-or-later
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSystemPrompt, DEFAULT_GEMINI_MODEL, generate, isTruncatedAnswer, knowledgeStatus, loadKnowledgeCards, resolveOllamaUrl, searchSchemaCatalog } from "../assistant.js";

test("base prompt distinguishes localization authoring from future translation", () => {
	const prompt = buildSystemPrompt({ includeKnowledge: false });
	assert.match(prompt, /webbaselet's default language/);
	assert.match(prompt, /Automatic cultural translation is not implemented/);
	assert.match(prompt, /UUIDs for internal WBLL destinations/);
});

test("sends architectural guidance to both providers without a knowledge bundle", async () => {
	for (const provider of ["ollama", "gemini"]) {
		let systemPrompt;
		await generate({ messages: [{ role: "user", content: "How should I build this?" }] }, {
			provider,
			model: "test",
			apiKey: "test",
			includeKnowledge: false,
			fetchImpl: async (_url, options) => {
				const body = JSON.parse(options.body);
				systemPrompt = provider === "ollama" ? body.messages[0].content : body.system_instruction;
				const answer = JSON.stringify({ answer: "Use the existing capabilities.", changes: {} });
				return new Response(JSON.stringify(provider === "ollama"
					? { message: { content: answer } }
					: { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: answer }] }] }));
			}
		});
		assert.match(systemPrompt, /Architectural coherence takes precedence/);
		assert.match(systemPrompt, /existing WBOL content types, WBLL symbols, connectors, commands, and actions/);
		assert.match(systemPrompt, /\\a\(\) event attribute/);
		assert.match(systemPrompt, /content-specific behavior in that content's j\(\) script/);
		assert.match(systemPrompt, /when architectural intent is unclear, ask the developer/i);
		assert.match(systemPrompt, /theme provide general styling/);
		assert.match(systemPrompt, /element-specific override, use a WBLL \\a\('style="\.\.\."'\)/);
		assert.match(systemPrompt, /Do not automatically add the CSS !important flag/);
		assert.match(systemPrompt, /genuinely shared assets or when complexity justifies them/);
		assert.match(systemPrompt, /a couple of references alone do not justify a Resource/);
	}
});

test("sends context to Ollama and returns a structured proposal", async () => {
	const result = await generate({
		messages: [{ role: "user", content: "Rename this" }],
		element: { uuid: "p1", name: "Old" }
	}, {
		model: "test",
		fetchImpl: async (url, options) => {
			assert.equal(url, "http://127.0.0.1:11434/api/chat");
			const body = JSON.parse(options.body);
			assert.match(body.messages[1].content, /"uuid":"p1"/);
			return new Response(JSON.stringify({ message: { content: JSON.stringify({ answer: "Rename", changes: { name: "New" } }) } }));
		}
	});
	assert.deepEqual(result, { answer: "Rename", changes: { name: "New" } });
});

test("rejects malformed or unsolicited changes and reports model failures", async () => {
	const messages = [{ role: "user", content: "Hello" }];
	const reply = (content) => async () => new Response(JSON.stringify({ message: { content: JSON.stringify(content) } }));
	await assert.rejects(generate({ messages, element: null }, { model: "test", fetchImpl: reply({ answer: "x", changes: { name: "x" } }) }), /selected element/);
	await assert.rejects(generate({ messages, element: {} }, { model: "test", fetchImpl: reply({ answer: "x", changes: { visibility: "x" } }) }), /invalid response/);
	await assert.rejects(generate({ messages, element: {} }, { model: "test", fetchImpl: async () => new Response("missing model", { status: 404 }) }), /missing model/);
	await assert.rejects(generate({ messages, element: {} }, { model: "test", fetchImpl: async () => { throw new TypeError("fetch failed"); } }), /Cannot reach local Ollama/);
});

test("cancels in-flight and pre-aborted requests without wrapping the abort", async () => {
	const messages = [{ role: "user", content: "Hello" }];
	const pre = new AbortController();
	pre.abort(new Error("stopped"));
	await assert.rejects(generate({ messages, element: {} }, {
		model: "test", signal: pre.signal, fetchImpl: async () => { throw new Error("must not be called"); }
	}), /stopped/);
	const hanging = async (_url, options) => new Promise((_, reject) => {
		options.signal.addEventListener("abort", () => reject(options.signal.reason));
	});
	for (const extra of [{}, { provider: "gemini", apiKey: "k", model: DEFAULT_GEMINI_MODEL }]) {
		const controller = new AbortController();
		setTimeout(() => controller.abort(new Error("stopped")), 10);
		await assert.rejects(generate({ messages, element: {} }, {
			model: "test", ...extra, signal: controller.signal, fetchImpl: hanging
		}), (error) => error.message === "stopped");
	}
});

test("includes webbase contents and schema-only connectors and supports targetUuid, params, and cssClass", async () => {
	const result = await generate({
		messages: [{ role: "user", content: "Update the offices table" }],
		element: null,
		webbase: { locale: "en", elements: [{ uuid: "c-offices", type: "Content", subtype: "Table", name: "Offices", connector: "db" }] },
		connectors: [{ id: "db", type: "mysql", tables: [{ name: "offices", columns: [{ name: "id", type: "int", pk: true }] }] }]
	}, {
		model: "test",
		fetchImpl: async (url, options) => {
			assert.equal(url, "http://127.0.0.1:11434/api/chat");
			const body = JSON.parse(options.body);
			assert.ok(body.messages.some((m) => m.content.includes('"c-offices"')));
			assert.ok(body.messages.some((m) => m.content.includes('"offices"')));
			return new Response(JSON.stringify({
				message: {
					content: JSON.stringify({
						answer: "Updated params, class, section, and sequence",
						targetUuid: "c-offices",
						changes: { params: "limit=10", cssClass: "stwTable stwCompact", section: "main", sequence: "2" }
					})
				}
			}));
		}
	});
	assert.deepEqual(result, {
		answer: "Updated params, class, section, and sequence",
		targetUuid: "c-offices",
		changes: { params: "limit=10", cssClass: "stwTable stwCompact", section: "main", sequence: "2" }
	});
});

test("loads only verified source cards and rejects duplicate or missing knowledge", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "stw-knowledge-source-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await writeFile(join(dir, "cards.yaml"), `- id: confirmed-rule
  statement: Confirmed framework rule
  source: maintainer
  status: verified
- id: draft-rule
  statement: Unconfirmed framework rule
  source: maintainer
  status: provisional
`);
	assert.deepEqual(loadKnowledgeCards(dir).map((card) => card.id), ["confirmed-rule"]);
	const prompt = buildSystemPrompt({ knowledgeDir: dir });
	assert.match(prompt, /Confirmed framework rule/);
	assert.doesNotMatch(prompt, /Unconfirmed framework rule/);
	assert.throws(() => loadKnowledgeCards(join(dir, "missing")), /not found/);
	const duplicates = await mkdtemp(join(tmpdir(), "stw-knowledge-duplicate-"));
	t.after(() => rm(duplicates, { recursive: true, force: true }));
	const card = "- id: repeated-rule\n  statement: Rule\n  source: maintainer\n  status: verified\n";
	await writeFile(join(duplicates, "cards.yaml"), card + card);
	assert.throws(() => loadKnowledgeCards(duplicates), /Duplicate knowledge card/);
});

test("loads versioned bundles and refuses invalid or unverified bundles without falling back", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "stw-knowledge-bundle-"));
	const oldPath = process.env.STW_ASSISTANT_KNOWLEDGE;
	t.after(async () => {
		if (oldPath === undefined) delete process.env.STW_ASSISTANT_KNOWLEDGE;
		else process.env.STW_ASSISTANT_KNOWLEDGE = oldPath;
		await rm(dir, { recursive: true, force: true });
	});
	const path = join(dir, "bundle.json");
	process.env.STW_ASSISTANT_KNOWLEDGE = path;
	assert.throws(() => knowledgeStatus(), /not found/);
	await writeFile(path, "{broken");
	assert.throws(() => knowledgeStatus(), SyntaxError);
	const card = { id: "approved-rule", statement: "Approved rule", source: "maintainer", status: "verified" };
	const bundle = { format: "stw.knowledge.v1", version: "beta-1", cards: [card] };
	for (const invalid of [
		{ ...bundle, format: "unknown" },
		{ ...bundle, version: "<invalid>" },
		{ ...bundle, cards: [] },
		{ ...bundle, cards: [{ ...card, status: "provisional" }] },
		{ ...bundle, cards: [card, card] }
	]) {
		await writeFile(path, JSON.stringify(invalid));
		assert.throws(() => knowledgeStatus(), TypeError);
	}
	await writeFile(path, JSON.stringify(bundle));
	assert.deepEqual(knowledgeStatus(), { source: "bundle", version: "beta-1", cardCount: 1 });
	assert.match(buildSystemPrompt(), /\[approved-rule\] Approved rule/);
});

test("forwards peer blueprints", async () => {
	const seen = [];
	const result = await generate({
		messages: [{ role: "user", content: "Inspect peer blueprint" }],
		element: null,
		webbase: { locale: "en", elements: [] },
		peers: [{ id: "erp-peer", name: "ERP Portal", blueprint: { contract: "stw.agent.v1" } }]
	}, {
		provider: "ollama",
		model: "test",
		fetchImpl: async (_url, options) => {
			seen.push(JSON.parse(options.body));
			return new Response(JSON.stringify({ message: { content: JSON.stringify({ answer: "Reviewed peer", changes: {} }) } }));
		}
	});
	assert.equal(result.answer, "Reviewed peer");
	assert.ok(seen[0].messages.some((m) => m.content.includes("erp-peer")));
});

test("calls Gemini Interactions API v1 with zero-live-data schema search tool and multi-element creates", async () => {
	const requests = [];
	const schemaCatalog = [
		{
			id: "sap",
			name: "SAP ERP",
			type: "mssql",
			tables: [
				{
					name: "KNA1",
					kind: "table",
					comment: "Customer Master",
					columns: [
						{ name: "KUNNR", type: "varchar", pk: true, comment: "Customer Number" },
						{ name: "NAME1", type: "varchar" }
					]
				},
				{
					name: "VBAK",
					kind: "table",
					comment: "Sales Orders",
					columns: [
						{ name: "VBELN", type: "varchar", pk: true },
						{ name: "KUNNR", type: "varchar" }
					],
					foreignKeys: [{ column: "KUNNR", refTable: "KNA1", refColumn: "KUNNR" }]
				}
			]
		}
	];

	const proposalPayload = {
		answer: "Scaffolded Customer 360 page and SAP contents.",
		changes: {},
		creates: [
			{ refId: "pg-cust", parentUuid: "a1", type: "Page", name: "Customer Card", slug: "customer-card" },
			{
				refId: "cnt-info", parentRefId: "pg-cust", type: "Content", subtype: "Form",
				name: "General Info", slug: "general-info", section: "", connector: "sap",
				query: "SELECT KUNNR, NAME1 FROM KNA1 WHERE KUNNR = '@kunnr'", layout: "l('Code')f l('Name')f"
			},
			{
				parentRefId: "pg-cust", type: "Content", subtype: "Tabs",
				name: "Customer Tabs", slug: "customer-tabs", section: "main", sequence: "1",
				options: [{ name: "General", ref: "cnt-info", parameters: "kunnr=@kunnr" }]
			}
		]
	};

	let turn = 0;
	const result = await generate({
		messages: [{ role: "user", content: "Create a Customer Card page using SAP" }],
		element: null,
		webbase: { locale: "en", elements: [{ uuid: "a1", type: "Area", name: "Customers" }] },
		connectors: [{ id: "sap", name: "SAP ERP", type: "mssql", tables: [] }],
		schemaCatalog
	}, {
		provider: "gemini",
		model: DEFAULT_GEMINI_MODEL,
		apiKey: "test-gemini-key",
		fetchImpl: async (url, options) => {
			turn++;
			assert.equal(url, "https://generativelanguage.googleapis.com/v1/interactions");
			assert.equal(options.headers["x-goog-api-key"], "test-gemini-key");
			const body = JSON.parse(options.body);
			requests.push(body);
			assert.equal(body.store, false);
			assert.equal(body.model, DEFAULT_GEMINI_MODEL);
			assert.equal(body.response_format.mime_type, "application/json");
			if (turn === 1) {
				return new Response(JSON.stringify({
					id: "int_1",
					status: "completed",
					steps: [
						{ type: "thought", signature: "sig_abc", summary: [{ type: "text", text: "Searching SAP schema" }] },
						{ type: "function_call", id: "fc_1", name: "search_connector_schema", arguments: { connector: "sap", query: "kunnr" } }
					]
				}));
			}
			// Turn 2 must preserve prior thought & function_call steps verbatim plus function_result.
			assert.ok(body.input.some((s) => s.type === "thought" && s.signature === "sig_abc"));
			const fnRes = body.input.find((s) => s.type === "function_result" && s.call_id === "fc_1");
			assert.ok(fnRes, "function_result included on turn 2");
			const parsedTool = JSON.parse(fnRes.result[0].text);
			assert.equal(parsedTool.totalMatches, 2);
			assert.equal(parsedTool.matches[0].connector, "sap");
			return new Response(JSON.stringify({
				id: "int_2",
				status: "completed",
				steps: [
					{ type: "model_output", content: [{ type: "text", text: JSON.stringify(proposalPayload) }] }
				]
			}));
		}
	});

	assert.equal(requests.length, 2);
	assert.equal(result.creates.length, 3);
	assert.equal(result.creates[2].options[0].ref, "cnt-info");
});

test("rejects deprecated Gemini models and malformed creates", async () => {
	const messages = [{ role: "user", content: "Hello" }];
	await assert.rejects(
		generate({ messages, element: {} }, { provider: "gemini", model: "gemini-2.5-pro", apiKey: "k" }),
		/Deprecated Gemini model/
	);
	await assert.rejects(
		generate({ messages, element: {}, webbase: { elements: [] } }, {
			provider: "gemini",
			apiKey: "k",
			fetchImpl: async () => new Response(JSON.stringify({
				steps: [{
					type: "model_output",
					content: [{
						type: "text",
						text: JSON.stringify({
							answer: "bad",
							changes: {},
							creates: [{ parentRefId: "missing", type: "Page", name: "X", slug: "x" }]
						})
					}]
				}]
			}))
		}),
		/Unknown parentRefId/
	);
	const found = searchSchemaCatalog([], { query: "orders" });
	assert.equal(found.totalMatches, 0);
});

test("supports combined edits, moves (including parentRefId), and creates while rejecting invalid moves", async () => {
	const messages = [{ role: "user", content: "Create Customer page, move Customer form into it, and update Customers table and Registry" }];
	const payload = {
		answer: "Created Customer page, moved Customer form, and updated layouts.",
		changes: {},
		creates: [{ refId: "pg-customer", parentUuid: "a-registry", type: "Page", name: "Customer", slug: "customer" }],
		moves: [{ uuid: "c-customer", parentRefId: "pg-customer", section: "main", sequence: "1" }],
		edits: [
			{ uuid: "c-customers", changes: { layout: "l('Customer')a('/registry/customer')t('@@name')" } },
			{ uuid: "a-registry", changes: { metadata: "{\"purpose\":\"Registry area\"}" } }
		]
	};
	const result = await generate({
		messages,
		element: { uuid: "a-registry", type: "Area", name: "Registry" },
		webbase: { locale: "en", elements: [] }
	}, {
		model: "test",
		fetchImpl: async () => new Response(JSON.stringify({ message: { content: JSON.stringify(payload) } }))
	});
	assert.equal(result.creates.length, 1);
	assert.equal(result.moves.length, 1);
	assert.equal(result.edits.length, 2);

	const badMove = async (moves, creates) => generate({
		messages,
		element: { uuid: "a-registry" },
		webbase: { locale: "en", elements: [] }
	}, {
		model: "test",
		fetchImpl: async () => new Response(JSON.stringify({
			message: { content: JSON.stringify({ answer: "x", changes: {}, ...(creates ? { creates } : {}), moves }) }
		}))
	});
	await assert.rejects(badMove([{ uuid: "c-1", parentRefId: "missing" }]), /Unknown parentRefId/);
	await assert.rejects(badMove([{ uuid: "c-1", parentUuid: "p-1" }, { uuid: "c-1", parentUuid: "p-2" }]), /Duplicate move uuid/);
});

test("resolveOllamaUrl supports default, bare host:port, and full URLs while rejecting invalid schemes", () => {
	assert.equal(resolveOllamaUrl(""), "http://127.0.0.1:11434/api/chat");
	assert.equal(resolveOllamaUrl("gpu-box.lan:11434"), "http://gpu-box.lan:11434/api/chat");
	assert.equal(resolveOllamaUrl("https://ollama.internal:11434"), "https://ollama.internal:11434/api/chat");
	assert.equal(resolveOllamaUrl("http://gpu-box:11434/api/chat"), "http://gpu-box:11434/api/chat");
	assert.throws(() => resolveOllamaUrl("ftp://gpu-box:11434"), /http or https/);
});

test("isTruncatedAnswer detects clipped quotes and triggers Gemini plain-text recovery", async () => {
	assert.equal(isTruncatedAnswer("1. **Orders** (`/registry/customer/orders`, `section="), true);
	assert.equal(isTruncatedAnswer("Created Orders table and Order details modal."), false);

	let callCount = 0;
	const result = await generate({
		messages: [{ role: "user", content: "Add Orders table and Order details modal" }],
		element: { uuid: "p6J0NxukuNOpxjfvLNmV7XN", type: "Page", name: "Customer" },
		webbase: { locale: "en", elements: [] }
	}, {
		provider: "gemini",
		model: DEFAULT_GEMINI_MODEL,
		apiKey: "test-key",
		fetchImpl: async (_url, options) => {
			callCount++;
			const body = JSON.parse(options.body);
			if (callCount === 1) {
				assert.ok(body.response_format);
				return new Response(JSON.stringify({
					steps: [{
						type: "model_output",
						content: [{
							type: "text",
							text: JSON.stringify({
								creates: [{ refId: "orders_tbl", parentUuid: "p6J0NxukuNOpxjfvLNmV7XN", type: "Content", subtype: "Table", name: "Orders", slug: "orders", section: "main", sequence: "2" }],
								moves: [],
								edits: [],
								changes: {},
								answer: "I propose creating **Orders** (`section="
							})
						}]
					}]
				}));
			}
			assert.equal(body.response_format, undefined);
			return new Response(JSON.stringify({
				steps: [{
					type: "model_output",
					content: [{
						type: "text",
						text: "Proposed creating the **Orders** table under `p6J0NxukuNOpxjfvLNmV7XN` in section `main`."
					}]
				}]
			}));
		}
	});
	assert.equal(callCount, 2);
	assert.equal(result.creates.length, 1);
	assert.equal(result.answer, "Proposed creating the **Orders** table under `p6J0NxukuNOpxjfvLNmV7XN` in section `main`.");
});

test("Gemini allowLiveSchemaSearch pauses for client live lookup and resumes via continuation", async () => {
	const schemaCatalog = [{
		id: "sap",
		name: "SAP ERP",
		description: "SAP ECC 6.0",
		type: "mssql",
		totalTables: 1200,
		truncated: true,
		tables: [{ name: "AAA_DUMMY", kind: "table", columns: [{ name: "ID", type: "varchar" }] }]
	}];
	let geminiCalls = 0;
	const fetchImpl = async (_url, options) => {
		geminiCalls++;
		const body = JSON.parse(options.body);
		assert.match(body.system_instruction, /-- Draft for <System>/);
		if (geminiCalls === 1) {
			return new Response(JSON.stringify({
				id: "int_live_1",
				status: "completed",
				steps: [
					{ type: "thought", signature: "sig_live", summary: [{ type: "text", text: "Checking SAP KNA1" }] },
					{ type: "function_call", id: "fc_live_1", name: "search_connector_schema", arguments: { connector: "sap", query: "KNA1 KUNNR NAME1" } }
				]
			}));
		}
		const fnRes = body.input.find((s) => s.type === "function_result" && s.call_id === "fc_live_1");
		assert.ok(fnRes);
		const parsed = JSON.parse(fnRes.result[0].text);
		assert.equal(parsed.matches[0].name, "KNA1");
		return new Response(JSON.stringify({
			id: "int_live_2",
			status: "completed",
			steps: [{
				type: "model_output",
				content: [{
					type: "text",
					text: JSON.stringify({
						answer: "Use `KNA1` for SAP customers.",
						changes: { query: "SELECT KUNNR, NAME1, ORT01 FROM KNA1" }
					})
				}]
			}]
		}));
	};

	const paused = await generate({
		messages: [{ role: "user", content: "Give me a customer list with code and name" }],
		element: { uuid: "c1", type: "Content", subtype: "Table", name: "Customers" },
		webbase: { locale: "en", elements: [] },
		connectors: schemaCatalog,
		schemaCatalog,
		allowLiveSchemaSearch: true
	}, {
		provider: "gemini",
		model: DEFAULT_GEMINI_MODEL,
		apiKey: "test-key",
		fetchImpl
	});

	assert.equal(geminiCalls, 1);
	assert.equal(paused.pendingToolCalls.length, 1);
	assert.equal(paused.pendingToolCalls[0].id, "fc_live_1");
	assert.ok(paused.continuation);

	const resumed = await generate({
		continuation: paused.continuation,
		toolResults: [{
			id: "fc_live_1",
			name: "search_connector_schema",
			response: {
				totalMatches: 1,
				matches: [{
					connector: "sap",
					type: "mssql",
					name: "KNA1",
					kind: "table",
					columns: [{ name: "KUNNR", type: "nvarchar", pk: true }, { name: "NAME1", type: "nvarchar" }]
				}]
			}
		}]
	}, {
		provider: "gemini",
		model: DEFAULT_GEMINI_MODEL,
		apiKey: "test-key",
		fetchImpl
	});

	assert.equal(geminiCalls, 2);
	assert.equal(resumed.changes.query, "SELECT KUNNR, NAME1, ORT01 FROM KNA1");
});
