import { randomUUID } from "node:crypto";
import { PageToolError } from "./page-tool.js";

function errorDetails(error: unknown, depth = 0): unknown {
	if (!(error instanceof Error) || depth >= 4) return;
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
			cause: errorDetails(error.cause, depth + 1),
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
		cause: errorDetails(error.cause, depth + 1),
	};
}

export function storageErrorMessage(error: unknown, fallback: string) {
	switch ((error as NodeJS.ErrnoException | undefined)?.code) {
		case "EACCES":
		case "EPERM":
		case "EROFS":
			return "Scape cannot write to its data directory. Check the volume permissions and mount settings.";
		case "ENOSPC":
		case "EDQUOT":
			return "Scape storage is full or over quota. Free some space and try again.";
		default:
			return fallback;
	}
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
