import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, rstest, test } from "@rstest/core";
import { createApi } from "../src/api.js";
import { fakePageCapture, fakeScannerDirectory } from "../src/fake-scanner.js";
import { readSaneDevices, SaneScanner } from "../src/sane.js";

const { useFakeTimers: fakeTimers } = rstest;

test("SANE adapter queries source-dependent settings and runs bounded duplex capture", async () => {
	const temp = await mkdtemp(join(tmpdir(), "scanservts-test-sane-"));
	try {
		const executable = join(temp, "scanimage");
		const { value: fixture } = await fakePageCapture
			.capture(
				{ scannerId: "fake", sourceId: "flatbed", mode: "single", options: {} },
				new AbortController().signal,
			)
			[Symbol.asyncIterator]()
			.next();
		if (!fixture) throw new Error("Missing image fixture");
		await writeFile(
			executable,
			`#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const sample = Buffer.from(${JSON.stringify(Buffer.from(fixture.bytes).toString("base64"))}, "base64");
if (args.includes("--formatted-device-list")) {
  if (args[1] !== "%d\t%v %m%n") process.exit(1);
  fs.appendFileSync(require("node:path").join(__dirname, "discoveries"), "1");
  console.log("test:Office's Scanner\tA test scanner");
} else if (args.includes("--help") && (args.includes("test:offline") || (args.includes("test:intermittent") && args.includes("--source")))) {
  console.log("Usage: scanimage [OPTION]...");
  console.error("scanimage: open of device " + args[1] + " failed: Error during device I/O");
} else if (args.includes("--help") && args.includes("test:without-source")) {
  console.log("    --resolution 150|300dpi [300]");
} else if (args.includes("--help") && process.env.LC_ALL === "C") {
  console.log("    --source Flatbed|ADF Duplex [Flatbed]");
  console.log("    --deskew[=(yes|no)] [no]");
  if (args.includes("ADF Duplex")) console.log("    --resolution 150|300dpi [300]");
} else if (args.includes("--batch-count=1") && args.includes("--preview=yes")) {
  const pattern = args.find((arg) => arg.startsWith("--batch=")).slice(8);
  fs.writeFileSync(pattern.replace("%04d", "0001"), sample);
} else if (args.includes("--batch-count=2") && args.includes("--deskew=yes")) {
  const pattern = args.find((arg) => arg.startsWith("--batch=")).slice(8);
  fs.writeFileSync(pattern.replace("%04d", "0002"), sample);
  fs.writeFileSync(pattern.replace("%04d", "0001"), sample);
} else if (args.includes("--batch-count=500") && args.includes("Automatic Document Feeder(left aligned,Duplex)")) {
  const pattern = args.find((arg) => arg.startsWith("--batch=")).slice(8);
  fs.writeFileSync(pattern.replace("%04d", "0001"), sample);
  fs.writeFileSync(pattern.replace("%04d", "0002"), sample);
  process.exitCode = 7;
} else if (args.includes("--batch-count=500") && args.includes("ADF Empty")) {
  process.exitCode = 7;
} else if (args.includes("--batch-count=500") && args.includes("ADF Stalled")) {
  const pattern = args.find((arg) => arg.startsWith("--batch=")).slice(8);
  fs.writeFileSync(pattern.replace("%04d", "0001"), sample);
  setInterval(() => {}, 1000);
} else if (args.includes("--batch-count=500") && args.includes("ADF Simplex")) {
  const pattern = args.find((arg) => arg.startsWith("--batch=")).slice(8);
  fs.writeFileSync(pattern.replace("%04d", "0001"), sample);
  process.exitCode = 7;
} else if (args.includes("--batch-count=500")) {
  const pattern = args.find((arg) => arg.startsWith("--batch=")).slice(8);
  fs.writeFileSync(pattern.replace("%04d", "0001"), sample);
  const gate = require("node:path").join(__dirname, "release");
  const timer = setInterval(() => {
    if (!fs.existsSync(gate)) return;
    clearInterval(timer);
    fs.writeFileSync(pattern.replace("%04d", "0002"), sample.subarray(0, -12));
    console.error("Document jam");
    process.exitCode = 1;
  }, 20);
} else if (args.includes("--format=png") && args.includes("Flatbed")) {
  process.stdout.write(sample);
} else {
  process.exitCode = 1;
}
`,
			{ mode: 0o700 },
		);
		const sane = new SaneScanner(executable);
		expect(await sane.list()).toEqual([
			{ id: "test:Office's Scanner", label: "A test scanner" },
		]);

		await sane.list();
		expect(await readFile(join(temp, "discoveries"), "utf8")).toBe("1");
		await Promise.all([sane.list(true), sane.list(true)]);
		expect(await readFile(join(temp, "discoveries"), "utf8")).toBe("11");

		const manual = readSaneDevices(
			'[{"id":"test:0","label":"Manual scanner"}]',
		);
		const configured = new SaneScanner(executable, manual);
		expect(await configured.list(true)).toEqual([
			{ id: "test:0", label: "Manual scanner" },
		]);
		expect(await readFile(join(temp, "discoveries"), "utf8")).toBe("11");
		const capabilities = await configured.capabilities("test:0", "ADF Duplex");
		expect(capabilities.sources).toMatchObject([
			{ id: "Flatbed", duplex: false, feeder: false },
			{ id: "ADF Duplex", duplex: true, feeder: true },
		]);
		expect(capabilities.options).toMatchObject([
			{ id: "--deskew", kind: "boolean", default: false },
			{ id: "--resolution", kind: "choice", default: "300" },
		]);
		await expect(sane.capabilities("test:offline")).rejects.toThrow(
			"Error during device I/O",
		);
		await expect(
			sane.capabilities("test:intermittent", "ADF Duplex"),
		).rejects.toThrow("Error during device I/O");
		expect(
			(await sane.capabilities("test:without-source")).sources,
		).toMatchObject([{ id: "default" }]);
		expect(await sane.sourceOptions("test:0")).toMatchObject([
			{ id: "Flatbed", options: [{ id: "--deskew" }] },
			{ id: "ADF Duplex", options: capabilities.options },
		]);
		expect(await sane.sourceOptions("test:intermittent")).toMatchObject([
			{ id: "Flatbed", options: [{ id: "--deskew" }] },
			{ id: "ADF Duplex", options: null },
		]);

		for (const [sourceId, mode, count] of [
			["Flatbed", "single", 1],
			["ADF Duplex", "single", 2],
			["ADF Simplex", "continuous", 1],
			["Automatic Document Feeder(left aligned,Duplex)", "continuous", 2],
			["ADF Duplex", "preview", 1],
		] as const) {
			const pages = [];
			for await (const page of sane.capture(
				{
					scannerId: "test:0",
					sourceId,
					mode,
					options: { "--deskew": true, "--preview": mode === "preview" },
				},
				new AbortController().signal,
			))
				pages.push(page);
			expect(pages).toHaveLength(count);
			for (const page of pages) expect(page.bytes).toEqual(fixture.bytes);
		}
		const empty = sane.capture(
			{
				scannerId: "test:0",
				sourceId: "ADF Empty",
				mode: "batch",
				options: {},
			},
			new AbortController().signal,
		);
		await expect(empty.next()).rejects.toThrow(
			"The document feeder is empty. Load paper and try again.",
		);

		const exhausted = sane.capture(
			{
				scannerId: "test:0",
				sourceId: "ADF Simplex",
				mode: "batch",
				options: {},
			},
			new AbortController().signal,
		);
		expect((await exhausted.next()).value?.bytes).toEqual(fixture.bytes);
		expect((await exhausted.next()).done).toBe(true);
		const batch = sane.capture(
			{
				scannerId: "test:0",
				sourceId: "ADF Duplex",
				mode: "batch",
				options: {},
			},
			new AbortController().signal,
		);
		try {
			const first = await batch.next();
			expect(first.done).toBe(false);
			expect(first.value?.bytes).toEqual(fixture.bytes);
			await writeFile(join(temp, "release"), "");
			await expect(batch.next()).rejects.toThrow("Document jam");
		} finally {
			await batch.return(undefined);
		}

		using _clock = fakeTimers({
			toFake: ["setTimeout", "clearTimeout"],
		});
		const stalled = sane.capture(
			{
				scannerId: "test:0",
				sourceId: "ADF Stalled",
				mode: "continuous",
				options: {},
			},
			new AbortController().signal,
		);
		try {
			expect((await stalled.next()).value?.bytes).toEqual(fixture.bytes);
			const failure = expect(stalled.next()).rejects.toThrow(
				"The scanner stopped responding.",
			);
			await rstest.advanceTimersByTimeAsync(120_000);
			await failure;
		} finally {
			await stalled.return(undefined);
		}
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
});

test("a sensor script that starts heartbeating is stopped if it goes silent", async () => {
	const temp = await mkdtemp(join(tmpdir(), "scanservts-test-sensor-"));
	const controller = new AbortController();
	try {
		await writeFile(
			join(temp, "example"),
			`#!${process.execPath}
console.log("scanservts:heartbeat");
setInterval(() => {}, 1000);
`,
			{ mode: 0o700 },
		);
		const sensor = await new SaneScanner(undefined, [], temp).paperSensor(
			"example:0",
		);
		if (!sensor) throw new Error("Missing sensor");
		const realTimeout = setTimeout;
		using _clock = fakeTimers({
			toFake: ["setTimeout", "clearTimeout"],
		});
		const failure = expect(sensor(controller.signal)).rejects.toThrow(
			"The paper sensor stopped responding.",
		);
		for (let attempt = 0; attempt < 100 && !rstest.getTimerCount(); attempt++)
			await new Promise((resolve) => realTimeout(resolve, 10));
		expect(rstest.getTimerCount()).toBe(1);
		await rstest.advanceTimersByTimeAsync(30_000);
		await failure;
	} finally {
		controller.abort();
		await rm(temp, { recursive: true, force: true });
	}
});

test("cancelling a scan waits for scanimage to terminate and releases the scanner", async () => {
	const temp = await mkdtemp(join(tmpdir(), "scanservts-test-cancel-"));
	try {
		const executable = join(temp, "scanimage");
		await writeFile(
			executable,
			`#!${process.execPath}
const fs = require("node:fs");
const { join } = require("node:path");
const batch = process.argv.some((arg) => arg.startsWith("--batch="));
const mode = batch ? "batch" : "preview";
process.on("SIGTERM", () => {
  fs.writeFileSync(join(__dirname, mode + ".term"), "");
  if (!batch) setTimeout(() => process.exit(0), 400);
});
fs.writeFileSync(join(__dirname, mode + ".pid"), String(process.pid));
setTimeout(() => process.exit(1), 10000);
`,
			{ mode: 0o700 },
		);
		await Promise.all(
			(["preview", "batch"] as const).map(async (mode) => {
				const api = createApi(
					fakeScannerDirectory,
					new SaneScanner(executable),
				);
				const start = () =>
					api.request("/api/scans", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({
							scannerId: "fake",
							sourceId: mode === "batch" ? "duplex" : "flatbed",
							mode,
							options: {},
						}),
					});
				const response = await start();
				expect(response.status).toBe(202);
				const { id } = await response.json();
				const job = `/api/jobs/${id}`;
				const pidFile = join(temp, `${mode}.pid`);
				try {
					await expect
						.poll(() => readFile(pidFile, "utf8").catch(() => ""))
						.toMatch(/^\d+$/);
					const pid = Number(await readFile(pidFile, "utf8"));
					expect(
						(await api.request(`${job}/cancel`, { method: "POST" })).status,
					).toBe(200);
					if (mode === "batch") expect((await start()).status).toBe(409);
					await expect
						.poll(async () => (await (await api.request(job)).json()).state, {
							timeout: 4500,
						})
						.toBe("cancelled");
					expect(await readFile(join(temp, `${mode}.term`), "utf8")).toBe("");
					expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
					expect(await (await api.request("/api/scans/active")).json()).toEqual(
						[],
					);
				} finally {
					await api.request(`${job}/cancel`, { method: "POST" });
				}
			}),
		);
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
});
