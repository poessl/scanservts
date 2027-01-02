import { type ChildProcess, execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, open, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { z } from "zod";
import type {
	PageCapture,
	Scanner,
	ScannerDirectory,
	ScannerOption,
	SourceOptions,
	WaitForPaper,
} from "./scanner.js";
import { reportServerError } from "./server-diagnostics.js";

const exec = promisify(execFile);
const saneStatusNoDocuments = 7;
const paperSensorTimeout = 30_000;
const feedCaptureTimeout = 120_000;

function watchCapture(
	child: ChildProcess,
	signal: AbortSignal,
	timeout: number,
	startOnActivity = false,
) {
	let forceStop: ReturnType<typeof setTimeout> | undefined;
	let deadline: ReturnType<typeof setTimeout> | undefined;
	let timedOut = false;
	function stop() {
		if (forceStop || child.exitCode !== null || child.signalCode !== null)
			return;
		child.kill("SIGTERM");
		forceStop = setTimeout(() => child.kill("SIGKILL"), 2000);
	}
	function activity() {
		if (forceStop || child.exitCode !== null || child.signalCode !== null)
			return;
		if (deadline) {
			deadline.refresh();
			return;
		}
		deadline = setTimeout(() => {
			timedOut = true;
			stop();
		}, timeout);
	}
	if (!startOnActivity) activity();
	const closed = new Promise<number | null>((resolve) => {
		child.once("close", (code) => {
			clearTimeout(deadline);
			clearTimeout(forceStop);
			signal.removeEventListener("abort", stop);
			resolve(code);
		});
	});
	signal.addEventListener("abort", stop, { once: true });
	if (signal.aborted) stop();
	return {
		closed,
		stop,
		activity,
		get timedOut() {
			return timedOut;
		},
	};
}

async function completedPage(path: string) {
	const file = await open(path, "r").catch((error: NodeJS.ErrnoException) => {
		if (error.code !== "ENOENT") throw error;
	});
	if (!file) return;
	try {
		const { size } = await file.stat();
		if (size < 20) return;
		const end = Buffer.alloc(12);
		const { bytesRead } = await file.read(
			end,
			0,
			end.length,
			size - end.length,
		);
		if (
			bytesRead !== end.length ||
			!end.equals(Buffer.from("0000000049454e44ae426082", "hex"))
		)
			return;
		return await file.readFile();
	} finally {
		await file.close();
	}
}

export function parseSaneOptions(help: string): ScannerOption[] {
	const options: ScannerOption[] = [];
	// Some drivers include bracketed qualifiers in both choices and defaults.
	for (const match of help.matchAll(
		/^[ \t]*(--[\w-]+|-[ltxy])(?:[ \t]+([^\r\n]+?)|\[=(\(yes\|no\))\])[ \t]+\[((?:[^[\]\r\n]|\[[^[\]\r\n]*\])+)\](?:[ \t]+\[[^\]\r\n]+\])*[ \t]*$/gm,
	)) {
		const [, flag, rawDescriptor, booleanDescriptor, rawDefault] = match;
		const descriptor = (rawDescriptor ?? booleanDescriptor).trim();
		if (rawDefault === "inactive" || rawDefault === "read-only") continue;
		const short = { "-l": "Left", "-t": "Top", "-x": "Width", "-y": "Height" };
		const label =
			short[flag as keyof typeof short] ?? flag.slice(2).replaceAll("-", " ");
		if (
			[
				"--device-name",
				"--source",
				"--format",
				"--output-file",
				"--icc-profile",
				"--batch",
				"--batch-count",
				"--batch-start",
				"--batch-increment",
				"--batch-double",
				"--batch-print",
				"--batch-prompt",
				"--accept-md5-only",
			].includes(flag)
		)
			continue;
		if (/^\[?\(?yes\|no\)?\]?$/i.test(descriptor)) {
			options.push({
				kind: "boolean",
				id: flag,
				label,
				default: rawDefault === "yes",
			});
			continue;
		}
		const range =
			/^(-?[\d.]+)\.\.(-?[\d.]+)(?:mm|dpi|%|deg|us)?(?:\s*\(in steps of ([\d.]+)\))?$/.exec(
				descriptor,
			);
		if (range) {
			const min = Number(range[1]);
			const max = Number(range[2]);
			const value = Number.parseFloat(rawDefault);
			if (
				Number.isFinite(min) &&
				Number.isFinite(max) &&
				Number.isFinite(value)
			) {
				options.push({
					kind: "number",
					id: flag,
					label,
					min,
					max,
					step: Number(range[3] ?? 0.1),
					default: value,
				});
			}
			continue;
		}
		const values = descriptor
			.replace(/(?<=\d)(?:dpi|mm|%)$/, "")
			.split("|")
			.map((value) => value.trim());
		if (values.length > 1 && values.includes(rawDefault)) {
			options.push({
				kind: "choice",
				id: flag,
				label,
				values,
				default: rawDefault,
			});
		}
	}
	return options;
}

const configuredDevices = z
	.array(
		z.strictObject({
			id: z.string().trim().min(1),
			label: z.string().trim().min(1),
		}),
	)
	.min(1)
	.refine(
		(devices) => new Set(devices.map(({ id }) => id)).size === devices.length,
		"Scanner IDs must be unique.",
	);

export function readSaneDevices(value?: string): Scanner[] | undefined {
	return value ? configuredDevices.parse(JSON.parse(value)) : undefined;
}

export class SaneScanner implements ScannerDirectory, PageCapture {
	private discovery?: { devices: Scanner[]; expiresAt: number };
	private discovering?: Promise<Scanner[]>;

	constructor(
		private readonly executable = "scanimage",
		private readonly devices?: Scanner[],
		private readonly sensorDirectory?: string,
	) {}

	list(refresh = false): Promise<Scanner[]> {
		if (this.devices) return this.withSensorSupport(this.devices);
		if (this.discovering) return this.discovering;
		if (
			!refresh &&
			this.discovery &&
			this.discovery.expiresAt > performance.now()
		)
			return Promise.resolve(this.discovery.devices);
		this.discovery = undefined;
		this.discovering = this.discover()
			.then((devices) => this.withSensorSupport(devices))
			.then((devices) => {
				this.discovery = { devices, expiresAt: performance.now() + 15_000 };
				return devices;
			})
			.finally(() => {
				this.discovering = undefined;
			});
		return this.discovering;
	}

	private withSensorSupport(devices: Scanner[]) {
		return Promise.all(
			devices.map(async (device) =>
				(await this.paperSensor(device.id))
					? { ...device, continuous: true }
					: device,
			),
		);
	}

	async paperSensor(id: string): Promise<WaitForPaper | undefined> {
		const backend = /^([a-zA-Z0-9][a-zA-Z0-9_-]*):/.exec(id)?.[1];
		if (!backend || !this.sensorDirectory) return;
		const script = resolve(this.sensorDirectory, backend);
		try {
			if (!(await stat(script)).isFile()) return;
			await access(script, constants.X_OK);
		} catch {
			return;
		}
		return async (signal) => {
			signal.throwIfAborted();
			const waiting = spawn(script, [id], {
				stdio: ["ignore", "pipe", "pipe"],
			});
			const lifecycle = watchCapture(waiting, signal, paperSensorTimeout, true);
			let failure: Error | undefined;
			waiting.once("error", (error) => {
				failure = error;
			});
			waiting.stderr.resume();
			createInterface({ input: waiting.stdout }).on("line", (line) => {
				if (line === "scape:heartbeat" || line === "scanservts:heartbeat") {
					lifecycle.activity();
				}
			});
			const exitCode = await lifecycle.closed;
			signal.throwIfAborted();
			if (lifecycle.timedOut)
				throw new Error("The paper sensor stopped responding.");
			if (exitCode !== 0)
				throw new Error("Could not read the paper sensor.", { cause: failure });
		};
	}

	private async discover() {
		const { stdout } = await exec(
			this.executable,
			["--formatted-device-list", "%d\t%v %m%n"],
			{ timeout: 20_000 },
		);
		return Array.from(
			stdout.matchAll(/^([^\t\r\n]+)\t([^\r\n]*)/gm),
			([, id, label]) => ({
				id,
				label: label.trim() || id,
			}),
		);
	}

	private async deviceHelp(id: string, sourceId?: string) {
		const { stdout, stderr } = await exec(
			this.executable,
			[
				"--device-name",
				id,
				...(sourceId ? ["--source", sourceId] : []),
				"--help",
			],
			{ timeout: 20_000, env: { ...process.env, LC_ALL: "C" } },
		);
		// scanimage can exit successfully after printing generic help on an open failure.
		const openFailure = /^scanimage: open of device .* failed:.*$/m.exec(
			stderr,
		);
		if (openFailure) throw new Error(openFailure[0]);
		return stdout;
	}

	private async readSources(id: string) {
		const stdout = await this.deviceHelp(id);
		const [, descriptor, defaultSource = "default"] =
			/^\s+--source\s+([^\n[\]]+)\s+\[([^\]\n]+)\]/m.exec(stdout) ?? [];
		const sources = descriptor
			?.trim()
			.split("|")
			.map((label) => ({
				id: label.trim(),
				label: label.trim(),
				duplex: /duplex|double.sided/i.test(label),
				feeder: /adf|feeder|duplex/i.test(label),
			})) ?? [
			{ id: "default", label: "Default", duplex: false, feeder: false },
		];
		return { sources, defaultSource, stdout };
	}

	async sourceOptions(id: string): Promise<SourceOptions[]> {
		const { sources, defaultSource, stdout } = await this.readSources(id);
		const result: SourceOptions[] = [];
		// Query one source at a time because the device may only allow one open session.
		for (const source of sources) {
			const help =
				source.id === defaultSource
					? stdout
					: await this.deviceHelp(id, source.id).catch((error: unknown) => {
							reportServerError("scan-source-unavailable", error, {
								scannerId: id,
								source: source.id,
							});
						});
			result.push({ ...source, options: help ? parseSaneOptions(help) : null });
		}
		return result;
	}

	async capabilities(id: string, sourceId?: string) {
		const { sources, defaultSource, stdout } = await this.readSources(id);
		const settings =
			sourceId &&
			sourceId !== defaultSource &&
			sources.some((source) => source.id === sourceId)
				? await this.deviceHelp(id, sourceId)
				: stdout;
		return { sources, options: parseSaneOptions(settings) };
	}

	async *capture(
		request: Parameters<PageCapture["capture"]>[0],
		signal: AbortSignal,
	) {
		signal.throwIfAborted();
		const args = ["--device-name", request.scannerId];
		if (request.sourceId !== "default") args.push("--source", request.sourceId);
		for (const [flag, value] of Object.entries(request.options)) {
			if (flag === "--preview") continue;
			const text =
				typeof value === "boolean" ? (value ? "yes" : "no") : String(value);
			if (flag.startsWith("--")) args.push(`${flag}=${text}`);
			else args.push(flag, text);
		}
		if (Object.hasOwn(request.options, "--preview"))
			args.push(request.mode === "preview" ? "--preview=yes" : "--preview=no");
		args.push("--format=png");
		const duplex =
			/duplex|double.sided/i.test(request.sourceId) ||
			request.options["--duplex"] === true ||
			request.options["--adf-mode"] === "Duplex";
		const continuous = request.mode === "continuous";
		const batchMode = request.mode === "batch" || continuous;
		if (!batchMode && !duplex) {
			const capture = exec(this.executable, args, {
				encoding: "buffer",
				maxBuffer: 128 * 1024 * 1024,
			});
			const lifecycle = watchCapture(capture.child, signal, 300_000);
			// Keep the job's scanner reservation until scanimage has actually exited.
			const { stdout } = await capture
				.catch((error) => {
					signal.throwIfAborted();
					if (lifecycle.timedOut)
						throw new Error("The scanner stopped responding.", {
							cause: error,
						});
					throw new Error(
						"Could not capture a page. Check the scanner and try again.",
						{ cause: error },
					);
				})
				.finally(() => lifecycle.closed);
			signal.throwIfAborted();
			if (!stdout.length) throw new Error("The scanner returned no page.");
			yield { bytes: stdout, contentType: "image/png" as const };
			return;
		}
		const temporary = await mkdtemp(join(tmpdir(), "scape-sane-"));
		const count =
			request.mode === "preview" ? 1 : request.mode === "single" ? 2 : 500;
		const batch = spawn(
			this.executable,
			[
				...args,
				...(continuous ? ["--progress"] : []),
				`--batch=${join(temporary, "%04d.png")}`,
				"--batch-start=1",
				`--batch-count=${count}`,
			],
			{
				stdio: ["ignore", "ignore", "pipe"],
				env: continuous ? { ...process.env, LC_ALL: "C" } : undefined,
			},
		);
		const lifecycle = watchCapture(
			batch,
			signal,
			continuous ? feedCaptureTimeout : 600_000,
		);
		let finished = false;
		let failed: Error | undefined;
		let stderr = "";
		batch.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			const messages = continuous
				? chunk.replace(/Progress:[^\r\n]*/g, "")
				: chunk;
			if (messages !== chunk) lifecycle.activity();
			stderr = `${stderr}${messages}`.slice(-8192);
		});
		batch.on("error", (error) => {
			failed = error;
		});
		const closed = lifecycle.closed.then((code) => {
			finished = true;
			return code;
		});
		try {
			let captured = 0;
			while (captured < count) {
				signal.throwIfAborted();
				const name = `${String(captured + 1).padStart(4, "0")}.png`;
				const path = join(temporary, name);
				const wasFinished = finished;
				const bytes = await completedPage(path);
				if (bytes) {
					captured++;
					if (continuous) lifecycle.activity();
					yield { bytes, contentType: "image/png" as const };
				} else if (wasFinished) {
					break;
				} else {
					await wait(120, undefined, { signal });
				}
			}
			const exitCode = await closed;
			signal.throwIfAborted();
			if (failed) throw failed;
			if (continuous && lifecycle.timedOut)
				throw new Error("The scanner stopped responding.");
			if (exitCode !== 0 && exitCode !== saneStatusNoDocuments)
				throw new Error(stderr.trim() || "Feeder scan failed.");
			if (!captured)
				throw new Error(
					exitCode === saneStatusNoDocuments
						? "The document feeder is empty. Load paper and try again."
						: stderr.trim() || "The feeder returned no pages.",
				);
		} finally {
			if (!finished) lifecycle.stop();
			await closed;
			await rm(temporary, { recursive: true, force: true });
		}
	}
}
