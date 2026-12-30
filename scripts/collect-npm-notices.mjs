import {
	copyFile,
	mkdir,
	readdir,
	readFile,
	realpath,
	writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const [mode, output] = process.argv.slice(2);
if (!["frontend", "runtime"].includes(mode) || !output)
	throw new Error(
		"Usage: node scripts/collect-npm-notices.mjs frontend|runtime OUTPUT_DIR",
	);

async function installedPackages() {
	const store = "node_modules/.pnpm";
	const locations = [];
	for (const entry of await readdir(store, { withFileTypes: true })) {
		if (!entry.isDirectory() || !entry.name.includes("@")) continue;
		const modules = join(store, entry.name, "node_modules");
		for (const pkg of await readdir(modules, { withFileTypes: true })) {
			if (!pkg.isDirectory()) continue;
			const path = join(modules, pkg.name);
			if (!pkg.name.startsWith("@")) {
				locations.push(path);
				continue;
			}
			for (const scoped of await readdir(path, { withFileTypes: true })) {
				if (scoped.isDirectory()) locations.push(join(path, scoped.name));
			}
		}
	}
	return locations;
}

async function frontendPackages() {
	const locations = ["node_modules/tailwindcss", "node_modules/pdfjs-dist"];
	const fromRsbuild = createRequire(
		await realpath("node_modules/@rsbuild/core/package.json"),
	);
	locations.push(dirname(fromRsbuild.resolve("@rspack/core/package.json")));
	return locations;
}

const packages = new Map();
for (const location of mode === "frontend"
	? await frontendPackages()
	: await installedPackages()) {
	const { name, version, license } = JSON.parse(
		await readFile(join(location, "package.json"), "utf8"),
	);
	const id = `${name}@${version}`;
	if (packages.has(id)) continue;
	const files = (await readdir(location, { withFileTypes: true })).filter(
		(entry) =>
			entry.isFile() &&
			/^(LICENSE|LICENCE|COPYING|NOTICE|COPYRIGHT)([._-]|$)/i.test(entry.name),
	);
	if (!files.length) throw new Error(`Missing notice files for ${id}`);
	const directory = join(output, "licenses", name, version);
	await mkdir(directory, { recursive: true });
	for (const { name: file } of files) {
		await copyFile(join(location, file), join(directory, file));
	}
	packages.set(id, { name, version, license });
}
if (!packages.size) throw new Error("No package notices collected");
await writeFile(
	join(output, "packages.json"),
	`${JSON.stringify(
		[...packages.values()].sort(
			(a, b) =>
				a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
		),
		null,
		2,
	)}\n`,
);
