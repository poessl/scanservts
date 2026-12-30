import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3000");

async function request(path, { status = 200, json } = {}) {
	const options =
		json === undefined
			? {}
			: {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(json),
				};
	const response = await fetch(new URL(path, origin), {
		...options,
		signal: AbortSignal.timeout(10_000),
	});
	assert.equal(response.status, status, `${path}: HTTP ${response.status}`);
	return response;
}

async function poll(check, description) {
	const deadline = Date.now() + 60_000;
	do {
		const result = await check();
		if (result) return result;
		await wait(250);
	} while (Date.now() < deadline);
	throw new Error(`Timed out waiting for ${description}`);
}

await poll(async () => {
	const response = await request("/health").catch(() => undefined);
	return response && (await response.text()) === "OK";
}, "/health");

const scanners = await (await request("/api/scanners")).json();
assert(
	scanners.some(({ id }) => id === "fake"),
	"Fake scanner is unavailable",
);

const scan = await request("/api/scans", {
	status: 202,
	json: { scannerId: "fake", sourceId: "flatbed", mode: "single", options: {} },
});
const { id } = await scan.json();
assert.equal(typeof id, "string", "Scan returned no job ID");
const job = await poll(async () => {
	const state = await (await request(`/api/jobs/${id}`)).json();
	return state.state === "scanning" ? undefined : state;
}, `scan ${id}`);
assert.equal(job.state, "done", job.error);
assert.equal(job.pageCount, 1);

const exported = await request("/api/exports", {
	json: { pages: [{ jobId: id, index: 0 }], format: "pdf" },
});
assert.equal(exported.headers.get("content-type"), "application/pdf");
const pdf = Buffer.from(await exported.arrayBuffer());
assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
assert(pdf.toString("latin1").trimEnd().endsWith("%%EOF"), "Incomplete PDF");
console.log(
	`Health, fake scan ${id}, and PDF export passed (${pdf.length} bytes).`,
);
