"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createRequire } = require("node:module");

const ROOT = join(__dirname, "../..");
let fixture;

function schedulerTool() {
	fixture ??= (async () => {
		// Use the SDK's own loader dependency: this is the same mixed TS/CJS
		// loading model as Pi, not transpilation without runtime validation.
		const sdkRequire = createRequire(
			join(
				ROOT,
				"node_modules",
				"@earendil-works",
				"pi-coding-agent",
				"package.json",
			),
		);
		const { createJiti } = sdkRequire("jiti");
		const jiti = createJiti(__filename, { fsCache: false });
		const extension = await jiti.import(
			join(ROOT, "extensions", "scheduler", "index.ts"),
			{ default: true },
		);
		const tools = new Map();
		// Registration creates no store transactions or timers. Do not invoke
		// session_start, tool execution, or commands in this fixture.
		extension({
			registerTool: (tool) => tools.set(tool.name, tool),
			registerCommand() {},
			registerMessageRenderer() {},
			on() {},
		});
		const { validateToolArguments } = await import("@earendil-works/pi-ai");
		const { Value } = await import("typebox/value");
		return { tool: tools.get("schedule_task"), validateToolArguments, Value };
	})();
	return fixture;
}

function call(tool, args) {
	return {
		type: "toolCall",
		id: "scheduler-contract",
		name: tool.name,
		arguments: args,
	};
}

// Characterize the pre-typecheck shim, followed by Pi's actual validator.
function legacyPreparation(args) {
	if (!args || typeof args !== "object") return args;
	if (
		args.schedule === undefined &&
		args.when === undefined &&
		typeof args.whenText === "string"
	) {
		return { ...args, when: args.whenText };
	}
	return args;
}

test("development SDK alone overrides Undici to the security-patched release", () => {
	const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
	assert.deepEqual(pkg.overrides, {
		"@earendil-works/pi-coding-agent": { undici: "8.12.3" },
	});
	const sdkRequire = createRequire(
		join(
			ROOT,
			"node_modules",
			"@earendil-works",
			"pi-coding-agent",
			"package.json",
		),
	);
	const installed = JSON.parse(
		readFileSync(sdkRequire.resolve("undici/package.json"), "utf8"),
	);
	assert.equal(installed.version, "8.12.3");
});

test("argument preparation returns schema-conforming values after SDK coercion", async () => {
	const { tool, Value } = await schedulerTool();
	const args = {
		action: "notify",
		whenText: "5m",
		timeoutMs: "2500",
		name: null,
	};
	const prepared = tool.prepareArguments(args);
	assert.equal(Value.Check(tool.parameters, prepared), true);
	assert.equal(prepared.when, "5m");
	assert.equal(prepared.timeoutMs, 2500);
	assert.equal(prepared.name, undefined);
	assert.deepEqual(args, {
		action: "notify",
		whenText: "5m",
		timeoutMs: "2500",
		name: null,
	});
});

test("preparation preserves alias precedence, coercion, nulls, and invalid-input rejection", async () => {
	const { tool, validateToolArguments } = await schedulerTool();
	const cases = [
		{ action: "notify", whenText: "5m" },
		{ action: "notify", whenText: "5m", when: "10m" },
		{ action: "notify", whenText: "5m", schedule: "15m" },
		{ action: "notify", whenText: "5m", when: null },
		{ action: "prompt", schedule: "5m", enabled: "true", maxRuns: "3" },
		{ action: "message", message: "hello", name: null, timeoutMs: null },
		{ action: "unknown", schedule: "5m" },
		{ action: "notify", timeoutMs: "not-a-number" },
		{},
		null,
		[],
		"invalid",
		123,
	];
	for (const args of cases) {
		let expected;
		try {
			expected = validateToolArguments(
				tool,
				call(tool, legacyPreparation(args)),
			);
		} catch {
			assert.throws(() => {
				validateToolArguments(tool, call(tool, tool.prepareArguments(args)));
			});
			continue;
		}
		const actual = validateToolArguments(
			tool,
			call(tool, tool.prepareArguments(args)),
		);
		assert.deepEqual(actual, expected);
	}
});


test("renderer accepts partial and malformed streaming arguments", async () => {
  const { tool } = await schedulerTool();
  const theme = {
    fg(_color, text) { assert.equal(typeof text, "string"); return text; },
    bold(text) { assert.equal(typeof text, "string"); return text; },
  };
  const cases = [
    [{}, "schedule_task prompt/once "],
    [{ action: "notify", type: "cron", schedule: "5m", when: "10m" }, "schedule_task notify/cron 5m"],
    [{ when: "10m" }, "schedule_task prompt/once 10m"],
    [{ action: 3, type: {}, schedule: [], when: "10m" }, "schedule_task prompt/once 10m"],
    [{ action: null, type: false, schedule: { toString() { throw Error("unsafe coercion"); } } }, "schedule_task prompt/once "],
  ];
  for (const [args, expected] of cases) {
    const rendered = tool.renderCall(args, theme);
    assert.equal(rendered.render(200).join("").trimEnd(), expected.trimEnd());
  }
});
