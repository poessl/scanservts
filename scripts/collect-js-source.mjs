import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
const [output, ...images] = process.argv.slice(2);
if (!output || !images.length)
	throw new Error(
		"Usage: node scripts/collect-js-source.mjs OUTPUT_DIR IMAGE [IMAGE...]",
	);

const packageSources = new Map([
	["@pdf-lib/standard-fonts@1.0.0", "41a6440267de5456042c7bcbac5ec65065e2ef69"],
	["pdf-lib@1.17.1", "4beebbef7a261ed0be089bb1d63a5b6e28cc488a"],
]);
const downloads = new Map();

async function request(url) {
	for (let attempt = 0; ; attempt++) {
		try {
			const response = await fetch(url, {
				signal: AbortSignal.timeout(180_000),
			});
			if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
			return response;
		} catch (error) {
			if (attempt === 2) throw error;
			await setTimeout(1000 * (attempt + 1));
		}
	}
}

function download(file, url, expected) {
	if (downloads.has(file)) return downloads.get(file);
	const operation = (async () => {
		const response = await request(url);
		const sha256 = createHash("sha256");
		const sha512 = createHash("sha512");
		await pipeline(
			Readable.fromWeb(response.body),
			async function* (chunks) {
				for await (const chunk of chunks) {
					sha256.update(chunk);
					sha512.update(chunk);
					yield chunk;
				}
			},
			createWriteStream(join(output, file), { flags: "wx" }),
		);
		const digest = sha256.digest("hex");
		const integrity = `sha512-${sha512.digest("base64")}`;
		if (expected && expected !== digest && expected !== integrity)
			throw new Error(`Checksum mismatch for ${file}`);
		return { file, url, sha256: digest };
	})();
	downloads.set(file, operation);
	return operation;
}

function gitArchive(repository, revision) {
	const [owner, repo] = repository.split("/");
	return download(
		`${owner}+${repo}-${revision}.tar.gz`,
		`https://codeload.github.com/${repository}/tar.gz/${revision}`,
	);
}

async function gitRevision(repo, name, version) {
	for (const tag of [`${name}@${version}`, `v${version}`, version]) {
		const ref = `refs/tags/${tag}`;
		const { stdout } = await exec("git", [
			"ls-remote",
			"--tags",
			`https://github.com/${repo}.git`,
			ref,
			`${ref}^{}`,
		]);
		const tags = new Map(
			stdout
				.trim()
				.split("\n")
				.filter(Boolean)
				.map((line) => line.split("\t").reverse()),
		);
		const revision = tags.get(`${ref}^{}`) ?? tags.get(ref);
		if (revision) return revision;
	}
}

async function collectPackage({ name, version }) {
	const id = `${name}@${version}`;
	const metadata = await (
		await request(
			`https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`,
		)
	).json();
	const { integrity, tarball } = metadata.dist ?? {};
	if (
		!tarball?.startsWith("https://registry.npmjs.org/") ||
		!integrity?.startsWith("sha512-")
	)
		throw new Error(`npm source URL or integrity missing for ${id}`);
	const npm = await download(
		`${name.replace("/", "+")}@${version}.tgz`,
		tarball,
		integrity,
	);
	const repository = (metadata.repository?.url ?? "").match(
		/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/,
	)?.[1];
	let source;
	// The declarations and upng's JS are already shipped as editable source.
	if (repository && !name.startsWith("@types/") && name !== "@pdf-lib/upng") {
		const revision =
			packageSources.get(id) ??
			metadata.gitHead ??
			(await gitRevision(repository, name, version));
		if (!/^[0-9a-f]{40}$/.test(revision ?? ""))
			throw new Error(`No source revision for ${id} in ${repository}`);
		source = await gitArchive(repository, revision);
	}
	return { name, version, npm, source };
}

await mkdir(output, { recursive: false });
const packages = new Map();
const nodeVersions = new Set();
const imageRun = (image, entrypoint, args) =>
	exec("docker", [
		"run",
		"--rm",
		"--network",
		"none",
		"--entrypoint",
		entrypoint,
		image,
		...args,
	]);

for (const image of images) {
	for (const location of ["frontend", "runtime"]) {
		const { stdout } = await imageRun(image, "cat", [
			`/usr/share/doc/scanservts/${location}/packages.json`,
		]);
		for (const pkg of JSON.parse(stdout))
			packages.set(`${pkg.name}@${pkg.version}`, pkg);
	}
	const { stdout } = await imageRun(image, "node", [
		"-e",
		`const fs = require("node:fs");
		const yarn = fs.readdirSync("/opt").find(name => name.startsWith("yarn-v"));
		const packages = ["npm", "corepack"].map(name => require("/usr/local/lib/node_modules/" + name + "/package.json"));
		packages.push(require("/opt/" + yarn + "/package.json"));
		console.log(JSON.stringify({ node: process.version, packages: packages.map(({name,version}) => ({name,version})) }));`,
	]);
	const versions = JSON.parse(stdout);
	nodeVersions.add(versions.node);
	for (const pkg of versions.packages)
		packages.set(`${pkg.name}@${pkg.version}`, pkg);
}

const js = [];
const sortedPackages = [...packages.entries()].sort(([a], [b]) =>
	a.localeCompare(b),
);
for (let index = 0; index < sortedPackages.length; index += 5) {
	js.push(
		...(await Promise.all(
			sortedPackages
				.slice(index, index + 5)
				.map(([, pkg]) => collectPackage(pkg)),
		)),
	);
}
for (const version of nodeVersions) {
	if (!/^v\d+\.\d+\.\d+$/.test(version))
		throw new Error(`Unexpected Node version: ${version}`);
	const directory = `https://nodejs.org/dist/${version}`;
	const file = `node-${version}.tar.xz`;
	const sums = await (await request(`${directory}/SHASUMS256.txt`)).text();
	const checksum = sums
		.split("\n")
		.map((line) => line.trim().split(/\s+/))
		.find(([, filename]) => filename === file)?.[0];
	if (!/^[a-f0-9]{64}$/.test(checksum ?? ""))
		throw new Error(`Missing Node checksum for ${file}`);
	await download(file, `${directory}/${file}`, checksum);
}

const extras = await readFile(
	new URL("../legal/component-sources.tsv", import.meta.url),
	"utf8",
);
for (const line of extras.trim().split("\n").slice(1)) {
	const [file, url, sha256] = line.split("\t");
	if (
		!file.match(/^[\w.+-]+$/) ||
		!url?.startsWith("https://") ||
		(sha256 && !/^[a-f0-9]{64}$/.test(sha256))
	)
		throw new Error(`Invalid component source row: ${line}`);
	await download(file, url, sha256);
}

const files = (await Promise.all(downloads.values())).sort((a, b) =>
	a.file.localeCompare(b.file),
);
await writeFile(
	join(output, "sources.json"),
	`${JSON.stringify({ packages: js, files }, null, 2)}\n`,
);
