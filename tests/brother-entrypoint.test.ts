import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@rstest/core";

test("Brother startup registers configured scanners and rejects invalid settings", async () => {
	const directory = await mkdtemp(join(tmpdir(), "scanservts-brother-"));
	try {
		await writeFile(
			join(directory, "brsaneconfig5"),
			'#!/bin/sh\n[ "$1" != -r ] || exit 1\nprintf "<%s>\\n" "$@"\n',
			{ mode: 0o700 },
		);
		const path = fileURLToPath(
			new URL("../docker/configure-brother.sh", import.meta.url),
		);
		const run = (settings: NodeJS.ProcessEnv = {}, backend = "brscan5") =>
			spawnSync("/bin/sh", [path, backend], {
				encoding: "utf8",
				env: {
					PATH: [directory, process.env.PATH].join(delimiter),
					...settings,
				},
			});
		expect(run().stdout).toBe("");
		const one = run({ BRSCAN5_MODEL: "MFC-L2800DW", BRSCAN5_IP: "192.0.2.1" });
		expect(one.status).toBe(0);
		expect(one.stdout.trim().split("\n")).toEqual([
			"<-a>",
			"<name=scanservts>",
			"<model=MFC-L2800DW>",
			"<ip=192.0.2.1>",
		]);
		const multiple = run({
			BRSCAN5_DEVICES: "Front Office,model,192.0.2.1;Warehouse,model,192.0.2.2",
		});
		expect(multiple.status).toBe(0);
		expect(multiple.stdout.trim().split("\n")).toEqual([
			"<-a>",
			"<name=Front Office>",
			"<model=model>",
			"<ip=192.0.2.1>",
			"<-a>",
			"<name=Warehouse>",
			"<model=model>",
			"<ip=192.0.2.2>",
		]);
		await writeFile(
			join(directory, "brsaneconfig4"),
			'#!/bin/sh\n[ "$1" != -r ] || exit 1\nprintf "<%s>\\n" legacy "$@"\n',
			{ mode: 0o700 },
		);
		const older = run(
			{
				BRSCAN4_DEVICES: "Office,legacy-model,192.0.2.3",
			},
			"brscan4",
		);
		expect(older.status).toBe(0);
		expect(older.stdout.trim().split("\n")).toEqual([
			"<legacy>",
			"<-a>",
			"<name=Office>",
			"<model=legacy-model>",
			"<ip=192.0.2.3>",
		]);
		for (const settings of [
			{ BRSCAN5_MODEL: "model" },
			{ BRSCAN5_IP: "192.0.2.1" },
			{ BRSCAN5_DEVICES: "Office,,192.0.2.1" },
			{ BRSCAN5_DEVICES: "Office,model,192.0.2.1,extra" },
			{ BRSCAN5_DEVICES: "Office,model,192.0.2.1", BRSCAN5_IP: "192.0.2.2" },
		]) {
			const invalid = run(settings);
			expect(invalid.status).toBe(1);
			expect(invalid.stdout).toBe("");
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
