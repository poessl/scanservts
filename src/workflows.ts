import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const exec = promisify(execFile);
const absolute = z.string().startsWith("/");
const name = z.string().min(1);
const workflowConfig = z.record(
	z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
	z.discriminatedUnion("kind", [
		z.object({
			kind: z.literal("directory"),
			label: name,
			directory: absolute,
		}),
		z.object({
			kind: z.literal("command"),
			label: name,
			executable: absolute,
			args: z.array(z.string()),
		}),
	]),
);
export type Workflows = z.infer<typeof workflowConfig>;

export function readWorkflows(value?: string): Workflows {
	return value ? workflowConfig.parse(JSON.parse(value)) : {};
}

export async function runWorkflow(
	workflow: Workflows[string],
	file: { name: string; bytes: Uint8Array },
) {
	if (workflow.kind === "directory") {
		await mkdir(workflow.directory, { recursive: true });
		const id = randomUUID();
		const destination = join(workflow.directory, `${id}-${file.name}`);
		const staging = await mkdtemp(join(workflow.directory, ".scanservts-"));
		const input = join(staging, file.name);
		try {
			await writeFile(input, file.bytes, { mode: 0o600 });
			await rename(input, destination);
		} finally {
			await rm(staging, { recursive: true, force: true });
		}
		return;
	}
	const temp = await mkdtemp(join(tmpdir(), "scanservts-"));
	try {
		const input = join(temp, file.name);
		await writeFile(input, file.bytes, { mode: 0o600 });
		await exec(
			workflow.executable,
			workflow.args.map((arg) => (arg === "{file}" ? input : arg)),
			{
				timeout: 30_000,
				maxBuffer: 1024 * 1024,
			},
		);
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
}
