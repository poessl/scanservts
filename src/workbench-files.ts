import { randomUUID } from "node:crypto";
import {
	mkdir,
	readdir,
	readFile,
	rename,
	unlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
	type WorkbenchInput,
	workbenchInputSchema,
} from "./workbench-types.js";

const record = workbenchInputSchema.extend({
	id: z.uuid(),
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

export class WorkbenchFiles {
	// Serialize changes to saved workbenches within the app process.
	private mutations: Promise<unknown> = Promise.resolve();

	private mutate<T>(run: () => Promise<T>) {
		const next = this.mutations.then(run);
		this.mutations = next.catch(() => {});
		return next;
	}

	constructor(private readonly root: string) {}

	async save(input: WorkbenchInput) {
		const saved = {
			...input,
			id: randomUUID(),
			savedAt: new Date().toISOString(),
		};
		await mkdir(this.root, { recursive: true, mode: 0o700 });
		const path = join(this.root, `${saved.id}.json`);
		await writeFile(`${path}.tmp`, JSON.stringify(saved), { mode: 0o600 });
		await rename(`${path}.tmp`, path);
		return saved;
	}

	async load(id: string) {
		if (!z.uuid().safeParse(id).success) return;
		try {
			return record.parse(
				JSON.parse(await readFile(join(this.root, `${id}.json`), "utf8")),
			);
		} catch (error) {
			if (!missing(error)) throw error;
		}
	}

	rename(id: string, name: string) {
		return this.mutate(async () => {
			const saved = await this.load(id);
			if (!saved) return;
			const path = join(this.root, `${id}.json`);
			const pending = `${path}.${randomUUID()}.tmp`;
			try {
				await writeFile(pending, JSON.stringify({ ...saved, name }), {
					mode: 0o600,
					flag: "wx",
				});
				await rename(pending, path);
			} finally {
				await unlink(pending).catch((error) => {
					if (!missing(error)) throw error;
				});
			}
			return {
				id,
				name,
				savedAt: saved.savedAt,
				pageCount: saved.pages.length,
			};
		});
	}

	delete(id: string) {
		return this.mutate(async () => {
			if (!z.uuid().safeParse(id).success) return false;
			try {
				await unlink(join(this.root, `${id}.json`));
				return true;
			} catch (error) {
				if (!missing(error)) throw error;
				return false;
			}
		});
	}

	async list() {
		try {
			const names = await readdir(this.root);
			const summaries = [];
			for (const name of names) {
				if (!name.endsWith(".json")) continue;
				const saved = await this.load(name.slice(0, -5));
				if (saved) {
					const { id, name, savedAt, pages } = saved;
					summaries.push({ id, name, savedAt, pageCount: pages.length });
				}
			}
			return summaries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
		} catch (error) {
			if (!missing(error)) throw error;
			return [];
		}
	}
}
