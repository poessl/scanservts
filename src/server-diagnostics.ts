import { randomUUID } from "node:crypto";
import { PageToolError } from "./page-tool.js";

function errorDetails(error: unknown): unknown {
	if (!(error instanceof Error)) return;
	const failure = error as NodeJS.ErrnoException & {
		stdout?: unknown;
		stderr?: string | Buffer;
		signal?: string | null;
		killed?: boolean;
	};
	if (error instanceof PageToolError) {
		return {
			executable: error.executable,
			reason: error.reason,
			exitCode: error.exitCode,
			signal: error.signal,
			stderr: error.stderr,
			cause: errorDetails(error.cause),
		};
	}
	if ("stdout" in failure || "stderr" in failure) {
		return {
			code: failure.code,
			signal: failure.signal,
			killed: failure.killed,
			stderr: failure.stderr?.slice(0, 8192).toString().trim(),
		};
	}
	return {
		code: failure.code,
		message: error.message.slice(0, 8192),
		cause: errorDetails(error.cause),
	};
}

export function reportServerError(
	code: string,
	error: unknown,
	context: Record<string, unknown> = {},
) {
	const reference = randomUUID();
	console.error("Scape operation failed.", {
		code,
		reference,
		...context,
		error: errorDetails(error),
	});
	return { code, reference };
}
