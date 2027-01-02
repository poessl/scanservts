import { spawn } from "node:child_process";

const stderrLimit = 8192;

export class PageToolError extends Error {
	constructor(
		readonly executable: string,
		readonly reason: "missing" | "timeout" | "failed",
		readonly exitCode: number | null,
		readonly signal: NodeJS.Signals | null,
		readonly stderr: string,
		cause?: Error,
	) {
		super(
			`${executable} ${reason === "timeout" ? "timed out" : "could not process the page"}.`,
			{ cause },
		);
	}
}

export function runPageTool(
	executable: string,
	input: Uint8Array,
	args: string[],
): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const child = spawn(executable, args);
		const chunks: Buffer[] = [];
		let stderr = Buffer.alloc(0);
		let spawnError: NodeJS.ErrnoException | undefined;
		let inputError: Error | undefined;
		let timedOut = false;
		const timeout = setTimeout(() => {
			timedOut = child.kill("SIGKILL");
		}, 30_000).unref();
		child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => {
			if (stderr.length < stderrLimit)
				stderr = Buffer.concat([
					stderr,
					chunk.subarray(0, stderrLimit - stderr.length),
				]);
		});
		child.stdin.on("error", (error) => {
			inputError = error;
		});
		child.on("error", (error) => {
			spawnError = error;
		});
		child.on("close", (code, signal) => {
			clearTimeout(timeout);
			if (code === 0 && !inputError && !spawnError) {
				resolve(Buffer.concat(chunks));
				return;
			}
			reject(
				new PageToolError(
					executable,
					timedOut
						? "timeout"
						: spawnError?.code === "ENOENT"
							? "missing"
							: "failed",
					code,
					signal,
					stderr.toString().trim(),
					spawnError ?? inputError,
				),
			);
		});
		child.stdin.end(input);
	});
}
