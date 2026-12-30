import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@rstest/core";

function dockerScript(name: string) {
	return fileURLToPath(new URL(`../docker/${name}`, import.meta.url));
}

test("container startup runs optional initializers before dropping privileges", async () => {
	const directory = await mkdtemp(join(tmpdir(), "scanservts-init-"));
	try {
		const path = join(directory, "entrypoint.sh");
		await copyFile(dockerScript("entrypoint.sh"), path);
		for (const [name, script] of Object.entries({
			id: 'echo "$TEST_UID"',
			setpriv: 'printf "%s\n" "$HOME" "$@"',
			"install-drivers.sh": 'printf "install %s\n" "$SCANSERVTS_DRIVERS"',
			"custom.sh":
				'echo custom; if [ -n "$TEST_INIT_STATUS" ]; then exit "$TEST_INIT_STATUS"; fi',
		})) {
			await writeFile(join(directory, name), `#!/bin/sh\n${script}\n`, {
				mode: 0o700,
			});
		}
		const run = (env: NodeJS.ProcessEnv = {}) =>
			spawnSync("/bin/sh", [path, "/bin/echo", "started"], {
				encoding: "utf8",
				env: {
					PATH: [directory, process.env.PATH].join(delimiter),
					TEST_UID: "0",
					...env,
				},
			});
		const node = [
			"/home/node",
			"--reuid=node",
			"--regid=node",
			"--init-groups",
			"--",
			"/bin/echo",
			"started",
		];
		expect(run().stdout.trim().split("\n")).toEqual(node);
		const init = {
			SCANSERVTS_DRIVERS: "airscan",
			SCANSERVTS_INIT_SCRIPT: join(directory, "custom.sh"),
		};
		expect(run(init).stdout.trim().split("\n")).toEqual([
			"install airscan",
			"custom",
			...node,
		]);
		const nonroot = run({ TEST_UID: "1000" });
		expect(nonroot.status).toBe(0);
		expect(nonroot.stdout.trim()).toBe("started");
		expect(run({ ...init, TEST_UID: "1000" }).status).toBe(1);
		const failed = run({ ...init, TEST_INIT_STATUS: "2" });
		expect(failed.status).toBe(2);
		expect(failed.stdout).not.toContain("started");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("driver startup refreshes APT once and skips already installed packages", async () => {
	const directory = await mkdtemp(join(tmpdir(), "scanservts-driver-"));
	try {
		for (const [name, script] of Object.entries({
			"apt-get":
				'printf "%s\n" "$*"; if [ "$1" = install ]; then touch "$TEST_STATE/$4"; fi',
			"dpkg-query": '[ -f "$TEST_STATE/$3" ] && printf installed',
			grep: "exit 0",
			rm: "exit 0",
		})) {
			await writeFile(join(directory, name), `#!/bin/sh\n${script}\n`, {
				mode: 0o700,
			});
		}
		const run = (drivers: string) =>
			spawnSync("/bin/sh", [dockerScript("install-drivers.sh")], {
				encoding: "utf8",
				env: {
					PATH: [directory, process.env.PATH].join(delimiter),
					TEST_STATE: directory,
					SCANSERVTS_DRIVERS: drivers,
				},
			});
		const invalid = run("airscan unknown");
		expect(invalid.status).toBe(1);
		expect(invalid.stdout).toBe("");
		const first = run("airscan hplip");
		expect(first.status).toBe(0);
		expect(first.stdout.trim().split("\n")).toEqual([
			"update -o APT::Update::Error-Mode=any",
			"install -y --no-install-recommends sane-airscan",
			"install -y --no-install-recommends libsane-hpaio",
		]);
		const restarted = run("airscan hplip");
		expect(restarted.status).toBe(0);
		expect(restarted.stdout).toBe("");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
