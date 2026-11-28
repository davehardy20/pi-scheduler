"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");

const root = join(__dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));

test("compiler and Node declarations are exact development pins matching the lock", () => {
	for (const [name, version] of Object.entries({
		"@types/node": "22.19.19",
		typescript: "6.0.3",
	})) {
		assert.equal(pkg.devDependencies?.[name], version);
		assert.equal(lock.packages[""].devDependencies?.[name], version);
		assert.equal(lock.packages[`node_modules/${name}`]?.version, version);
	}
	assert.equal(lock.version, pkg.version);
	assert.equal(lock.packages[""].version, pkg.version);
});

test("the complete compiler dependency closure is development-only and integrity pinned", () => {
	for (const name of ["@types/node", "typescript", "undici-types"]) {
		const entry = lock.packages[`node_modules/${name}`];
		assert.ok(entry, `missing locked ${name}`);
		assert.equal(entry.dev, true);
		assert.match(entry.integrity, /^sha512-[A-Za-z0-9+/]+=*$/);
		assert.ok(entry.resolved.startsWith("https://registry.npmjs.org/"));
	}
	assert.deepEqual(lock.packages["node_modules/@types/node"].dependencies, {
		"undici-types": "~6.21.0",
	});
	assert.equal(lock.packages["node_modules/undici-types"].version, "6.21.0");
	for (const name of ["typescript", "undici-types"]) {
		assert.deepEqual(
			lock.packages[`node_modules/${name}`].dependencies ?? {},
			{},
		);
	}
});

test("tooling does not change production dependencies, bundles or optional host peers", () => {
	assert.deepEqual(pkg.dependencies, { croner: "10.0.1" });
	assert.deepEqual(pkg.bundleDependencies, ["croner"]);
	assert.deepEqual(lock.packages[""].dependencies, pkg.dependencies);
	assert.deepEqual(lock.packages[""].peerDependencies, pkg.peerDependencies);
	assert.deepEqual(
		lock.packages[""].peerDependenciesMeta,
		pkg.peerDependenciesMeta,
	);
	for (const name of [
		"@earendil-works/pi-ai",
		"@earendil-works/pi-coding-agent",
		"@earendil-works/pi-tui",
		"typebox",
	]) {
		assert.equal(pkg.peerDependencies[name], "*");
		assert.equal(pkg.peerDependenciesMeta[name].optional, true);
	}
});
