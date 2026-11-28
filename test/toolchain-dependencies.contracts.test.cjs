"use strict";

const assert = require("node:assert/strict");
const { existsSync, readFileSync, realpathSync } = require("node:fs");
const { createRequire } = require("node:module");
const { dirname, join } = require("node:path");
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

test("strict typechecking targets the real extension without declaration stubs", () => {
	const config = JSON.parse(readFileSync(join(root, "tsconfig.json"), "utf8"));
	assert.equal(pkg.scripts.typecheck, "tsc --project tsconfig.json");
	assert.equal(pkg.scripts["test:sdk"], "node --test test/sdk/*.test.cjs");
	assert.equal(config.compilerOptions.strict, true);
	assert.equal(config.compilerOptions.noEmit, true);
	assert.notEqual(config.compilerOptions.skipLibCheck, true);
	assert.notEqual(config.compilerOptions.noCheck, true);
	assert.equal(config.compilerOptions.paths, undefined);
	assert.equal(config.compilerOptions.typeRoots, undefined);
	assert.ok(config.include.includes("extensions/**/*.ts"));
});

test("npm can load the committed lock without overriding direct optional peers", async () => {
	// Use the npm bundled with Node, as CI does. loadVirtual only reads the
	// committed metadata: no install, network, scripts or node_modules changes.
	const bin = dirname(process.execPath);
	const cli = [
		join(bin, "node_modules/npm/bin/npm-cli.js"),
		join(bin, "npm"),
	].find(existsSync);
	assert.ok(cli, "the Node installation must provide npm");
	const npmRequire = createRequire(realpathSync(cli));
	const Arborist = npmRequire("@npmcli/arborist");
	const tree = await new Arborist({
		path: root,
		packageLock: true,
		offline: true,
		ignoreScripts: true,
		omit: ["peer"],
	}).loadVirtual();
	const peer = tree.edgesOut.get("@earendil-works/pi-coding-agent");
	assert.equal(peer.rawSpec, "*");
	assert.equal(peer.spec, peer.rawSpec);
	assert.equal(
		tree.inventory.get("node_modules/typescript").version,
		pkg.devDependencies.typescript,
	);
});

test("both CI workflows install the lock without running lifecycle scripts", () => {
	for (const name of ["test.yml", "publish-npm.yml"]) {
		const workflow = readFileSync(
			join(root, ".github/workflows", name),
			"utf8",
		);
		assert.match(workflow, /npm ci --ignore-scripts --omit=peer/);
		assert.doesNotMatch(workflow, /--package-lock=false/);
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
