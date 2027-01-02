import { expect, test } from "@rstest/core";
import { runPageTool } from "../src/page-tool.js";

test("page tools report missing executables and bounded diagnostics on exit", async () => {
	await expect(
		runPageTool("/scape-tool-not-installed", new Uint8Array(), []),
	).rejects.toMatchObject({
		reason: "missing",
		cause: { code: "ENOENT" },
	});
	await expect(
		runPageTool(process.execPath, new Uint8Array(), [
			"-e",
			'process.stderr.write("decode error: " + "x".repeat(9000)); process.exitCode = 7;',
		]),
	).rejects.toMatchObject({
		reason: "failed",
		exitCode: 7,
		stderr: `decode error: ${"x".repeat(8178)}`,
	});
});
