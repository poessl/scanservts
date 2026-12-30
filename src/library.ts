import { randomUUID } from "node:crypto";
import {
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { fileNameSchema } from "./api-contracts.js";

const entrySchema = z.object({
	id: z.uuid(),
	name: fileNameSchema,
	type: z.string(),
	size: z.number().int().nonnegative(),
	savedAt: z.iso.datetime(),
});

function missing(error: unknown) {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

export class Library {
	constructor(private readonly root: string) {}

	async save(file: { name: string; type: string; bytes: Uint8Array }) {
		const entry = {
			id: randomUUID(),
			name: file.name,
			type: file.type,
			size: file.bytes.length,
			savedAt: new Date().toISOString(),
		};
		await mkdir(this.root, { recursive: true, mode: 0o700 });
		const staging = join(this.root, `${entry.id}.tmp`);
		await mkdir(staging, { mode: 0o700 });
		try {
			await writeFile(join(staging, "file"), file.bytes, { mode: 0o600 });
			await writeFile(join(staging, "entry.json"), JSON.stringify(entry), {
				mode: 0o600,
			});
			await rename(staging, join(this.root, entry.id));
			return entry;
		} finally {
			await rm(staging, { recursive: true, force: true });
		}
	}

	async entry(id: string) {
		if (!z.uuid().safeParse(id).success) return;
		try {
			return entrySchema.parse(
				JSON.parse(await readFile(join(this.root, id, "entry.json"), "utf8")),
			);
		} catch (error) {
			if (!missing(error)) throw error;
		}
	}

	async list() {
		try {
			const entries = await Promise.all(
				(await readdir(this.root)).map((id) => this.entry(id)),
			);
			return entries
				.filter((entry) => entry !== undefined)
				.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
		} catch (error) {
			if (!missing(error)) throw error;
			return [];
		}
	}

	async read(id: string) {
		const entry = await this.entry(id);
		if (!entry) return;
		try {
			return { ...entry, bytes: await readFile(join(this.root, id, "file")) };
		} catch (error) {
			if (!missing(error)) throw error;
		}
	}

	async rename(id: string, name: string) {
		const entry = await this.entry(id);
		if (!entry) return;
		const updated = { ...entry, name };
		const staged = join(this.root, id, `${randomUUID()}.tmp`);
		try {
			await writeFile(staged, JSON.stringify(updated), { mode: 0o600 });
			await rename(staged, join(this.root, id, "entry.json"));
			return updated;
		} catch (error) {
			if (!missing(error)) throw error;
		} finally {
			await rm(staged, { force: true });
		}
	}

	async delete(id: string) {
		if (!(await this.entry(id))) return false;
		try {
			const tomb = join(this.root, `${randomUUID()}.deleted`);
			await rename(join(this.root, id), tomb);
			await rm(tomb, { recursive: true, force: true });
			return true;
		} catch (error) {
			if (!missing(error)) throw error;
			return false;
		}
	}
}
