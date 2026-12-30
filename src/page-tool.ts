import { spawn } from "node:child_process";

export function runPageTool(
	executable: string,
	input: Uint8Array,
	args: string[],
): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const process = spawn(executable, args, { timeout: 30_000 });
		const chunks: Buffer[] = [];
		process.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
		process.stderr.resume();
		process.stdin.on("error", reject);
		process.on("error", reject);
		process.on("close", (code) => {
			if (code === 0) resolve(Buffer.concat(chunks));
			else reject(new Error("Image processing failed."));
		});
		process.stdin.end(input);
	});
}
