import { readFile } from "node:fs/promises";

const stableTag = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

function versionParts(tag) {
	if (!stableTag.test(tag ?? ""))
		throw new Error(`Invalid stable release tag: ${tag}`);
	return tag.slice(1).split(".").map(BigInt);
}

const [tag, option] = process.argv.slice(2);
const version = versionParts(tag);
if (option === "--check") {
	process.exit(0);
}
if (option === "--older-than") {
	const other = versionParts(process.argv[4]);
	const difference = version.findIndex((part, index) => part !== other[index]);
	process.exit(
		difference !== -1 && version[difference] < other[difference] ? 0 : 1,
	);
}

const changelog = await readFile(option ?? "CHANGELOG.md", "utf8");
const headings = [...changelog.matchAll(/^## (.+)$/gm)];
const entries = headings.filter((heading) => heading[1].trim() === tag);
if (entries.length !== 1)
	throw new Error(`Expected one finalized changelog entry for ${tag}`);
const heading = entries[0];
const end = headings[headings.indexOf(heading) + 1]?.index ?? changelog.length;
const notes = changelog.slice(heading.index + heading[0].length, end).trim();
if (!notes) throw new Error(`Empty changelog entry for ${tag}`);
process.stdout.write(`${notes}\n`);
