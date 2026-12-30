import {
	access,
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	unlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

import {
	cropSchema,
	type PageEdit,
	type ScanOrientation,
	scanOrientationSchema,
} from "./page-edit-types.js";

export type JobState = "scanning" | "done" | "cancelled" | "failed";

const metadata = z.object({
	state: z.enum(["scanning", "done", "cancelled", "failed"]),
	error: z.string().optional(),
	crops: z.record(z.string(), cropSchema).optional(),
	orientation: scanOrientationSchema.optional(),
});

function missing(error: unknown) {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

export class JobFiles {
	private readonly pending: string;
	private readonly expired: string;
	private retentionWork: Promise<unknown> = Promise.resolve();

	constructor(
		private readonly root: string,
		private readonly abandonedFeedRetentionMs?: number,
	) {
		this.pending = join(root, ".abandoned-feeds");
		this.expired = join(root, ".expired-feeds");
		if (abandonedFeedRetentionMs !== undefined) {
			const interval = Math.min(abandonedFeedRetentionMs, 60_000);
			const sweep = async () => {
				try {
					await this.sweep();
				} catch (error) {
					console.error("Could not clean up abandoned scans.", error);
				} finally {
					setTimeout(sweep, interval).unref();
				}
			};
			void sweep();
		}
	}

	// Serialize retention changes so reopening or protecting a job cannot race its removal.
	private withRetention<T>(run: () => Promise<T>) {
		const next = this.retentionWork.then(run);
		this.retentionWork = next.catch(() => {});
		return next;
	}

	private folder(id: string) {
		return z.uuid().safeParse(id).success ? join(this.root, id) : undefined;
	}

	private clearDeadline(id: string) {
		return unlink(join(this.pending, id)).catch((error) => {
			if (!missing(error)) throw error;
		});
	}

	private async isProtected(folder: string) {
		try {
			await access(join(folder, "protected"));
			return true;
		} catch (error) {
			if (!missing(error)) throw error;
			return false;
		}
	}

	retain(id: string, savedProject = false) {
		const folder = this.folder(id);
		if (!folder) return Promise.resolve(false);
		return this.withRetention(async () => {
			if (savedProject) {
				try {
					await writeFile(join(folder, "protected"), "", { mode: 0o600 });
				} catch (error) {
					if (!missing(error)) throw error;
					return false;
				}
			}
			await this.clearDeadline(id);
			return true;
		});
	}

	async wasExpired(id: string) {
		if (!this.folder(id)) return false;
		try {
			await access(join(this.expired, id));
			return true;
		} catch (error) {
			if (!missing(error)) throw error;
			return false;
		}
	}

	private async sweep() {
		const ids = await readdir(this.pending).catch((error) => {
			if (!missing(error)) throw error;
			return [];
		});
		for (const id of ids) {
			const folder = this.folder(id);
			if (!folder) continue;
			await this.withRetention(async () => {
				const value = await readFile(join(this.pending, id), "utf8").catch(
					(error) => {
						if (!missing(error)) throw error;
						return "";
					},
				);
				const deadline = Number(value);
				if (
					!Number.isSafeInteger(deadline) ||
					deadline <= 0 ||
					deadline > Date.now()
				)
					return;
				if (await this.isProtected(folder)) {
					await this.clearDeadline(id);
					return;
				}
				await mkdir(this.expired, { recursive: true, mode: 0o700 });
				await rm(folder, { recursive: true, force: true });
				await rename(join(this.pending, id), join(this.expired, id));
			}).catch((error) =>
				console.error("Could not clean up an abandoned scan.", error),
			);
		}
	}

	async writePage(id: string, index: number, bytes: Uint8Array) {
		const folder = this.folder(id);
		if (!folder) throw new Error("Invalid job ID");
		await mkdir(folder, { recursive: true, mode: 0o700 });
		const path = join(folder, `${index}.png`);
		await writeFile(`${path}.tmp`, bytes, { mode: 0o600 });
		await rename(`${path}.tmp`, path);
	}

	async saveStatus(
		id: string,
		state: JobState,
		error?: string,
		crops?: Record<string, NonNullable<PageEdit["crop"]>>,
		orientation?: ScanOrientation,
		abandoned = false,
	) {
		const folder = this.folder(id);
		if (!folder) throw new Error("Invalid job ID");
		const save = async () => {
			await mkdir(folder, { recursive: true, mode: 0o700 });
			const path = join(folder, "job.json");
			await writeFile(
				`${path}.tmp`,
				JSON.stringify({ state, error, crops, orientation }),
				{
					mode: 0o600,
				},
			);
			await rename(`${path}.tmp`, path);
		};
		const retention = this.abandonedFeedRetentionMs;
		if (!abandoned || retention === undefined) return save();
		return this.withRetention(async () => {
			await save();
			if (await this.isProtected(folder)) return;
			await mkdir(this.pending, { recursive: true, mode: 0o700 });
			const marker = join(this.pending, id);
			const temp = `${marker}.tmp`;
			await writeFile(temp, String(Date.now() + retention), {
				mode: 0o600,
			});
			await rename(temp, marker);
		});
	}

	async writeImportedPdf(id: string, bytes: Uint8Array) {
		const folder = this.folder(id);
		if (!folder) throw new Error("Invalid job ID");
		const path = join(folder, "original.pdf");
		await writeFile(`${path}.tmp`, bytes, { mode: 0o600 });
		await rename(`${path}.tmp`, path);
	}

	async readImportedPdf(id: string) {
		const folder = this.folder(id);
		if (!folder) return;
		try {
			return await readFile(join(folder, "original.pdf"));
		} catch (error) {
			if (!missing(error)) throw error;
		}
	}

	async readPage(id: string, index: number) {
		const folder = this.folder(id);
		if (!folder || !Number.isSafeInteger(index) || index < 0) return;
		await this.retain(id);
		try {
			return {
				bytes: await readFile(join(folder, `${index}.png`)),
				contentType: "image/png" as const,
			};
		} catch (error) {
			if (!missing(error)) throw error;
		}
	}

	async status(id: string) {
		const folder = this.folder(id);
		if (!folder) return;
		await this.retain(id);
		try {
			const names = await readdir(folder);
			const pageCount = names.filter((name) => /^\d+\.png$/.test(name)).length;
			const saved = names.includes("job.json")
				? metadata.parse(
						JSON.parse(await readFile(join(folder, "job.json"), "utf8")),
					)
				: {
						state: "failed" as const,
						error: "Scan interrupted by a server restart.",
						crops: undefined,
						orientation: undefined,
					};
			return {
				id,
				pageCount,
				crops: saved.crops ?? {},
				orientation: saved.orientation,
				state: saved.state === "scanning" ? ("failed" as const) : saved.state,
				error:
					saved.state === "scanning"
						? "Scan interrupted by a server restart."
						: saved.error,
			};
		} catch (error) {
			if (!missing(error)) throw error;
		}
	}
}
