import { randomUUID } from "node:crypto";
import { detectDocumentCrop } from "./document-crop.js";
import type { ImportedPage } from "./document-import.js";
import type { JobFiles, JobState } from "./job-files.js";
import {
	defaultEdit,
	type PageEdit,
	type ScanOrientation,
} from "./page-edit-types.js";
import type {
	CapturedPage,
	PageCapture,
	ScanRequest,
	WaitForPaper,
} from "./scanner.js";
import { reportServerError } from "./server-diagnostics.js";

const defaultFeedDisconnectTimeout = 5 * 60_000;

export function readFeedDisconnectTimeout(value?: string) {
	if (value === undefined) return defaultFeedDisconnectTimeout;
	const seconds = Number(value);
	if (!Number.isInteger(seconds) || seconds < 1 || seconds > 2_147_483)
		throw new Error(
			"SCAPE_FEED_DISCONNECT_TIMEOUT_SECONDS must be an integer from 1 to 2147483.",
		);
	return seconds * 1000;
}

export function readAbandonedFeedRetention(value?: string) {
	if (value === undefined) return;
	const seconds = Number(value);
	const duration = seconds * 1000;
	if (
		!value.trim() ||
		!Number.isSafeInteger(seconds) ||
		seconds < 0 ||
		!Number.isSafeInteger(Date.now() + duration)
	)
		throw new Error(
			"SCAPE_ABANDONED_FEED_RETENTION_SECONDS must be a non-negative whole number of seconds in the supported date range.",
		);
	return duration || undefined;
}

type Job = {
	id: string;
	state: JobState;
	pages: CapturedPage[];
	importedPdf?: Uint8Array;
	pageCount: number;
	orientation?: ScanOrientation;
	crops: Record<string, NonNullable<PageEdit["crop"]>>;
	controller: AbortController;
	feedDisconnectTimer?: ReturnType<typeof setTimeout>;
	abandoned?: boolean;
	waitingForPaper?: boolean;
	error?: string;
};

export class ScanJobs {
	private readonly jobs = new Map<string, Job>();
	private readonly busy = new Map<
		string,
		{ id: string; mode: ScanRequest["mode"] }
	>();

	constructor(
		private readonly driver: PageCapture,
		private readonly files?: JobFiles,
		private readonly feedDisconnectTimeoutMs = defaultFeedDisconnectTimeout,
	) {}

	start(request: ScanRequest, waitForPaper?: WaitForPaper) {
		if (this.busy.has(request.scannerId)) return;
		const job: Job = {
			id: randomUUID(),
			state: "scanning",
			pages: [],
			pageCount: 0,
			orientation: request.orientation,
			crops: {},
			controller: new AbortController(),
		};
		this.jobs.set(job.id, job);
		this.busy.set(request.scannerId, { id: job.id, mode: request.mode });
		if (request.mode === "continuous") {
			job.feedDisconnectTimer = setTimeout(() => {
				if (job.state !== "scanning" || job.controller.signal.aborted) return;
				job.error =
					"Scan feed stopped because no browser tab checked its progress.";
				job.abandoned = true;
				job.controller.abort();
			}, this.feedDisconnectTimeoutMs).unref();
		}
		void this.run(job, request, waitForPaper);
		return this.snapshot(job);
	}

	activeScans() {
		return [...this.busy.entries()].flatMap(([scannerId, scan]) => {
			const job = this.jobs.get(scan.id);
			return job?.state === "scanning"
				? [{ ...scan, scannerId, pageCount: job.pageCount }]
				: [];
		});
	}

	async addImported(pages: ImportedPage[]) {
		const id = randomUUID();
		const importedPdf = pages[0]?.pdf?.bytes;
		if (this.files) {
			for (const [index, page] of pages.entries())
				await this.files.writePage(id, index, page.bytes);
			if (importedPdf) await this.files.writeImportedPdf(id, importedPdf);
			await this.files.saveStatus(id, "done");
		} else {
			this.jobs.set(id, {
				id,
				pages: pages.map(({ bytes, contentType }) => ({ bytes, contentType })),
				importedPdf,
				pageCount: pages.length,
				crops: {},
				state: "done",
				controller: new AbortController(),
			});
		}
		return { id, pageCount: pages.length };
	}

	private snapshot(job: Job) {
		return {
			id: job.id,
			state: job.state,
			pageCount: job.pageCount,
			crops: job.crops,
			orientation: job.orientation,
			error: job.error,
			waitingForPaper: job.waitingForPaper,
		};
	}

	async status(id: string, keepFeedAlive = false) {
		const job = this.jobs.get(id);
		if (
			keepFeedAlive &&
			job?.state === "scanning" &&
			!job.controller.signal.aborted
		)
			job.feedDisconnectTimer?.refresh();
		if (keepFeedAlive && job?.abandoned && job.state !== "scanning")
			await this.files?.retain(id);
		return job ? this.snapshot(job) : this.files?.status(id);
	}

	async importedPdf(id: string) {
		return this.files
			? this.files.readImportedPdf(id)
			: this.jobs.get(id)?.importedPdf;
	}

	page(id: string, index: number) {
		return this.files
			? this.files.readPage(id, index)
			: this.jobs.get(id)?.pages[index];
	}

	cancel(id: string) {
		this.jobs.get(id)?.controller.abort();
		return this.status(id);
	}

	private async *captureContinuously(
		job: Job,
		request: ScanRequest,
		waitForPaper: WaitForPaper,
	) {
		const { signal } = job.controller;
		while (!signal.aborted) {
			job.waitingForPaper = true;
			try {
				await waitForPaper(signal);
			} finally {
				job.waitingForPaper = false;
			}
			signal.throwIfAborted();
			yield* this.driver.capture(request, signal);
		}
	}

	private async run(
		job: Job,
		request: ScanRequest,
		waitForPaper?: WaitForPaper,
	) {
		const { signal } = job.controller;
		try {
			await this.files?.saveStatus(
				job.id,
				"scanning",
				undefined,
				undefined,
				job.orientation,
			);
			const capture = waitForPaper
				? this.captureContinuously(job, request, waitForPaper)
				: this.driver.capture(request, signal);
			for await (const page of capture) {
				signal.throwIfAborted();
				if (this.files)
					await this.files.writePage(job.id, job.pageCount, page.bytes);
				else job.pages.push(page);
				const index = job.pageCount;
				if (request.autoCropPasses && request.mode !== "preview") {
					const crop = await detectDocumentCrop(
						page,
						{ ...defaultEdit, ...job.orientation },
						request.autoCropPasses,
					).catch((error: unknown) => {
						reportServerError("scan-auto-crop-failed", error, {
							jobId: job.id,
							index,
						});
					});
					if (crop) {
						job.crops[index] = crop;
						await this.files?.saveStatus(
							job.id,
							"scanning",
							undefined,
							job.crops,
							job.orientation,
						);
					}
				}
				job.pageCount++;
			}
			signal.throwIfAborted();
			await this.files?.saveStatus(
				job.id,
				"done",
				undefined,
				job.crops,
				job.orientation,
			);
			job.state = "done";
			if (this.files) this.jobs.delete(job.id);
		} catch (error) {
			job.state = signal.aborted ? "cancelled" : "failed";
			if (!signal.aborted) {
				reportServerError("scan-failed", error, {
					jobId: job.id,
					scannerId: request.scannerId,
					source: request.sourceId,
					mode: request.mode,
					capturedPages: job.pageCount,
				});
				job.error = error instanceof Error ? error.message : "Scan failed";
			}
			await this.files
				?.saveStatus(
					job.id,
					job.state,
					job.error,
					job.crops,
					job.orientation,
					job.abandoned,
				)
				.then(() => this.jobs.delete(job.id))
				.catch((error: unknown) => {
					reportServerError("scan-status-write-failed", error, {
						jobId: job.id,
					});
					job.error ??= "Could not save scan status.";
				});
		} finally {
			clearTimeout(job.feedDisconnectTimer);
			this.busy.delete(request.scannerId);
		}
	}
}
