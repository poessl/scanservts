import { execFile } from "node:child_process";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	realpath,
	rename,
	rm,
	stat,
	unlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { zValidator } from "@hono/zod-validator";
import { createAjv } from "@jsonforms/core";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { parse, parseDocument, stringify } from "yaml";
import { z } from "zod";
import { fileNameSchema } from "./api-contracts.js";
import type { ImportedPage } from "./document-import.js";
import {
	type ExportFile,
	OcrError,
	packageFiles,
	renderExportFiles,
	zipFiles,
} from "./export.js";
import type { ExportOptions } from "./export-format.js";
import type { Library } from "./library.js";
import { magick } from "./page-edit.js";
import { pageToolMessage } from "./page-tool.js";
import {
	anyFiles,
	type CatalogStep,
	editWorkflow,
	matchesFiles,
	noSettings,
	type Pipeline,
	pipelineIssues,
	processingRun,
	publishStep,
	renameStep,
	renameWorkflow,
	type Selection,
	type StepDefinition,
	savedWorkflow,
	serverSubfolderPattern,
	stepDefinition,
	stepId,
	workflowInput,
} from "./processing-contracts.js";
import {
	reportServerError,
	storageErrorMessage,
} from "./server-diagnostics.js";
import { runWorkflow, type Workflows } from "./workflows.js";

const exec = promisify(execFile);
const digest = (value: string) =>
	createHash("sha256").update(value).digest("hex");
const isMissing = (error: unknown) =>
	(error as NodeJS.ErrnoException).code === "ENOENT";
const imageInputs = ["png", "jpeg", "tiff"].map((type) => ({
	type: `image/${type}`,
	min: 1,
}));
const serverFolderId = "server-folder";
function serverFolderStep(roots: string[]): CatalogStep {
	return {
		id: serverFolderId,
		label: "Save to server folder",
		shortLabel: "Server folder",
		kind: "destination",
		accepts: anyFiles,
		produces: [],
		settingsSchema: {
			type: "object",
			properties: {
				root: {
					type: "string",
					title: "Export root",
					enum: roots,
					...(roots.length === 1 && { default: roots[0] }),
				},
				subpath: {
					type: "string",
					title: "Subfolder",
					description:
						"Path below the export root, such as invoices/2026. Missing folders are created on export. Leave blank to use the root.",
					pattern: serverSubfolderPattern,
					maxLength: 4096,
				},
			},
			required: ["root"],
			additionalProperties: false,
		},
	};
}

const absoluteFolder = z
	.string()
	.max(4096)
	.refine(
		(path) =>
			isAbsolute(path) &&
			!path.includes("\0") &&
			!path.split(sep).includes(".."),
	);

export function readServerExportRoots(value?: string) {
	return value ? z.array(absoluteFolder).parse(JSON.parse(value)) : [];
}

function within(root: string, folder: string) {
	const path = relative(root, folder);
	return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

type ExportRoot = { configured: string; canonical: string };
type ServerFolder = { folder: string; missing: string[] };

async function resolveServerFolder(
	roots: (ExportRoot | undefined)[],
	{ root, subpath = "" }: Selection["settings"],
): Promise<ServerFolder | undefined> {
	const selected = roots.find((candidate) => candidate?.configured === root);
	const relativeFolder = z
		.string()
		.regex(new RegExp(serverSubfolderPattern))
		.safeParse(subpath);
	if (!selected || !relativeFolder.success) return;
	const parts = relativeFolder.data
		.split(sep)
		.filter((part) => part && part !== ".");
	const missing: string[] = [];
	try {
		while (true) {
			const path = join(selected.configured, ...parts);
			const entry = await lstat(path).catch((error: unknown) => {
				if (!isMissing(error)) throw error;
			});
			if (entry) {
				const folder = await realpath(path);
				if (
					within(selected.canonical, folder) &&
					(await stat(folder)).isDirectory()
				)
					return { folder, missing: missing.reverse() };
				return;
			}
			const part = parts.pop();
			if (part === undefined) return;
			missing.push(part);
		}
	} catch {
		// Treat dangling links and inaccessible folders like other disallowed paths.
	}
}

// Use a child with the verified folder as its working directory so writes use
// that directory even if its pathname is replaced after the check.
const writeServerFile = `import { copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { writeSync } from "node:fs";
import { join } from "node:path";
// Report the errno separately from Node's diagnostic on stderr.
process.on("uncaughtExceptionMonitor", (error) => {
	if (typeof error.code === "string") writeSync(1, error.code);
});
const [folder, input, name, ...missing] = process.argv.slice(1);
if (process.cwd() !== folder) throw new Error("Export folder changed.");
let expected = folder;
for (const part of missing) {
	try {
		await mkdir(part);
	} catch (error) {
		if (error.code !== "EEXIST") throw error;
	}
	process.chdir(part);
	expected = join(expected, part);
	if (process.cwd() !== expected) throw new Error("Export folder changed.");
}
const staging = await mkdtemp(".scape-");
try {
	const staged = join(staging, "file");
	await copyFile(input, staged);
	await rename(staged, name);
} finally {
	await rm(staging, { recursive: true, force: true });
}`;

async function saveServerFile(
	{ folder, missing }: ServerFolder,
	file: ExportFile,
) {
	const name = `${randomUUID()}-${fileNameSchema.parse(file.name)}`;
	await withTemporary(async (path) => {
		const input = join(path, "export");
		await writeFile(input, file.bytes, { mode: 0o600 });
		await exec(
			process.execPath,
			[
				"--input-type=module",
				"--eval",
				writeServerFile,
				"--",
				folder,
				input,
				name,
				...missing,
			],
			{
				cwd: folder,
				timeout: 30_000,
			},
		);
	});
	return name;
}

function serverFolderError(code?: string) {
	switch (code) {
		case "EACCES":
		case "EPERM":
			return "Scape does not have permission to write to the server folder. Check the folder permissions for the Scape service account.";
		case "EROFS":
			return "The server folder is mounted read-only. Check the export mount settings.";
		case "ENOSPC":
		case "EDQUOT":
			return "The server folder is out of space or has reached its storage quota.";
		default:
			return "Could not save to the server folder. Check the Scape server logs for details.";
	}
}

const builtins: CatalogStep[] = [
	{
		id: "ocr-pdf",
		label: "OCR to PDF",
		shortLabel: "OCR",
		kind: "processor",
		accepts: imageInputs,
		produces: [{ type: "application/pdf", min: 1, max: 1 }],
		settingsSchema: {
			type: "object",
			properties: {
				language: {
					type: "string",
					title: "OCR language",
					description:
						"Installed Tesseract language code. Leave blank for the server default.",
					pattern: "^([a-zA-Z0-9_]+(\\+[a-zA-Z0-9_]+)*)?$",
					maxLength: 80,
				},
			},
			additionalProperties: false,
		},
	},
	{
		id: "zip",
		label: "Create ZIP",
		shortLabel: "ZIP",
		kind: "processor",
		accepts: anyFiles,
		produces: [{ type: "application/zip", min: 1, max: 1 }],
		settingsSchema: noSettings,
	},
	{
		id: "download",
		label: "Download",
		kind: "destination",
		accepts: anyFiles,
		produces: [],
		settingsSchema: noSettings,
	},
	{
		id: "library",
		label: "Saved files",
		kind: "destination",
		accepts: anyFiles,
		produces: [],
		settingsSchema: noSettings,
	},
];

const reservedStepIds = new Set([
	serverFolderId,
	...builtins.map(({ id }) => id),
]);

function publicStep({
	source: _source,
	...definition
}: StepDefinition): CatalogStep {
	return definition;
}

async function entries(path: string) {
	try {
		return await readdir(path, { withFileTypes: true });
	} catch (error) {
		if (isMissing(error)) return [];
		throw error;
	}
}

async function read(path: string) {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if (isMissing(error)) return;
		throw error;
	}
}

async function replace(path: string, text: string) {
	const pending = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(pending, text, { mode: 0o600, flag: "wx" });
		await rename(pending, path);
	} finally {
		await rm(pending, { force: true });
	}
}

function parseDefinition(text: string, syntax: "json" | "yaml"): unknown {
	return syntax === "json"
		? JSON.parse(text)
		: parse(text, { maxAliasCount: 0 });
}

function compileSettings(schema: CatalogStep["settingsSchema"]) {
	if (schema.type !== "object")
		throw new Error("The settings schema must describe an object.");
	return createAjv({ strict: true, verbose: false, useDefaults: true }).compile(
		schema,
	);
}

class ProcessingError extends Error {
	constructor(
		readonly status: 404 | 422 | 502 | 503,
		readonly stage: "configuration" | "format" | "processing" | "destination",
		message: string,
		readonly stepId?: string,
		readonly details?: {
			code?: string;
			reference?: string;
			stepIndex?: number;
		},
	) {
		super(message);
	}
}

function validatePipeline(
	pipeline: Pipeline,
	catalog: CatalogStep[],
	pageCount?: number,
) {
	const problem = pipelineIssues(pipeline, catalog, pageCount)[0];
	if (problem) {
		const { id } = [...pipeline.steps, pipeline.destination][problem.index];
		const label = catalog.find((step) => step.id === id)?.label ?? id;
		throw new ProcessingError(
			422,
			"configuration",
			problem.problem === "missing"
				? `Step unavailable: ${label}.`
				: `Incompatible input for ${label}.`,
			id,
			{ stepIndex: problem.index },
		);
	}
	for (const [index, { id, settings }] of [
		...pipeline.steps,
		pipeline.destination,
	].entries()) {
		const step = catalog.find((candidate) => candidate.id === id);
		if (!step) continue; // Already covered by pipelineIssues.
		const validate = compileSettings(step.settingsSchema);
		if (!validate(settings)) {
			const details = validate.errors
				?.map(({ instancePath, message }) =>
					[instancePath, message].filter(Boolean).join(" "),
				)
				.join(", ");
			throw new ProcessingError(
				422,
				"configuration",
				`Check settings for ${step.label}. ${details ?? ""}`.trim(),
				id,
				{ stepIndex: index },
			);
		}
	}
}

const manifest = z
	.array(
		z.strictObject({
			name: fileNameSchema,
			type: z
				.string()
				.max(100)
				.regex(/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/),
		}),
	)
	.min(1)
	.max(500);
const deliveryResult = z.strictObject({
	message: z.string().trim().min(1).max(500).optional(),
});

function verifyType(file: ExportFile) {
	const header = Buffer.from(file.bytes.subarray(0, 8)).toString("hex");
	switch (file.type) {
		case "image/png":
			return header === "89504e470d0a1a0a";
		case "image/jpeg":
			return header.startsWith("ffd8ff");
		case "image/tiff":
			return /^(49492a00|4d4d002a|49492b00|4d4d002b)/.test(header);
		case "application/pdf":
			return header.startsWith("255044462d");
		case "application/zip":
			return /^504b(0304|0506)/.test(header);
		case "text/plain":
			try {
				return !new TextDecoder("utf-8", { fatal: true })
					.decode(file.bytes)
					.includes("\0");
			} catch {
				return false;
			}
		default:
			return true;
	}
}

const scriptRunner = `import { readFile, writeFile } from "node:fs/promises";
const { default: run } = await import("./step.mjs");
const input = JSON.parse(await readFile("request.json", "utf8"));
await writeFile("result.json", JSON.stringify(await run(input) ?? {}));`;

async function withTemporary<T>(run: (path: string) => Promise<T>) {
	const path = await mkdtemp(join(tmpdir(), "scape-processing-"));
	try {
		return await run(path);
	} finally {
		await rm(path, { recursive: true, force: true });
	}
}

export async function runScript(
	step: StepDefinition,
	files: ExportFile[],
	settings: Selection["settings"],
	{ timeout = 30_000, baseName }: { timeout?: number; baseName?: string } = {},
) {
	return withTemporary(async (path) => {
		const inputDirectory = join(path, "input");
		const outputDirectory = join(path, "output");
		await mkdir(inputDirectory);
		await mkdir(outputDirectory);
		const input = [];
		for (const [index, { name, type, bytes }] of files.entries()) {
			const file = join(inputDirectory, `${index}-${name}`);
			await writeFile(file, bytes);
			input.push({ name, type, path: file });
		}
		await writeFile(join(path, "step.mjs"), step.source);
		await writeFile(join(path, "runner.mjs"), scriptRunner);
		await writeFile(
			join(path, "request.json"),
			JSON.stringify({ files: input, settings, outputDirectory, baseName }),
		);
		await exec(process.execPath, ["runner.mjs"], {
			cwd: path,
			timeout,
			killSignal: "SIGKILL",
			maxBuffer: 1024 * 1024,
		});
		return readScriptResult(step, path, outputDirectory).catch(
			(error: unknown) => {
				throw new StepOutputError(
					error instanceof Error ? error.message : "Invalid step result.",
					{ cause: error },
				);
			},
		);
	});
}

class StepOutputError extends Error {}

async function readScriptResult(
	step: StepDefinition,
	path: string,
	outputDirectory: string,
) {
	const resultPath = join(path, "result.json");
	if ((await lstat(resultPath)).size > 1024 * 1024)
		throw new Error("Result is too large.");
	const result = JSON.parse(await readFile(resultPath, "utf8"));
	if (step.kind === "destination") return deliveryResult.parse(result);
	const names = new Set<string>();
	const output: ExportFile[] = [];
	const listed = manifest.parse(result);
	let totalBytes = 0;
	for (const { name, type } of listed) {
		if (name === "." || name === ".." || names.has(name))
			throw new Error("Invalid output filename.");
		names.add(name);
		const file = join(outputDirectory, name);
		const metadata = await lstat(file);
		totalBytes += metadata.size;
		if (!metadata.isFile() || totalBytes > 256 * 1024 * 1024)
			throw new Error("Invalid or oversized output file.");
		const artifact = { name, type, bytes: await readFile(file) };
		if (!verifyType(artifact))
			throw new Error("Output bytes do not match the declared type.");
		output.push(artifact);
	}
	return output;
}

function exportStepFailure(error: unknown, fallback: string) {
	if (error instanceof StepOutputError)
		return {
			code: "export-step-output-invalid",
			message:
				"This step returned unexpected output. Check its declared output and script.",
		};
	if (error instanceof OcrError)
		return { code: "export-ocr-failed", message: error.message };
	const failure = error as { killed?: boolean; code?: string } | undefined;
	if (failure?.killed && failure.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
		return {
			code: "export-step-timeout",
			message:
				"This step timed out. Try exporting fewer pages or check the step script.",
		};
	return {
		code: "export-step-failed",
		message: pageToolMessage(error, fallback),
	};
}

type Options = {
	dataDirectory?: string;
	adminToken?: string;
	serverExportRoots?: string[];
	workflows: Workflows;
	library?: Library;
	render: (
		request: z.infer<typeof processingRun>,
	) => Promise<ImportedPage[] | undefined>;
	optionsFor: (options: Pipeline["options"]) => ExportOptions;
	disposition: (name: string) => string;
};

export function processingRoutes({
	dataDirectory,
	adminToken,
	serverExportRoots = [],
	workflows,
	library,
	render,
	optionsFor,
	disposition,
}: Options) {
	const exportRoots = Promise.all(
		serverExportRoots.map(async (configured) => {
			const canonical = await realpath(configured).catch(() => undefined);
			if (canonical) return { configured, canonical };
		}),
	);

	const configuredFolderStep = serverExportRoots.length
		? serverFolderStep([...new Set(serverExportRoots)])
		: undefined;
	const rootsByLength = [...serverExportRoots].sort(
		(a, b) => b.length - a.length,
	);

	function normalizeFolderSettings(pipeline: Pipeline) {
		const { id, settings } = pipeline.destination;
		if (id !== serverFolderId || Object.keys(settings).length !== 1) return;
		const folder = absoluteFolder.safeParse(settings.folder);
		if (!folder.success) return;
		const root = rootsByLength.find((root) => within(root, folder.data));
		pipeline.destination.settings = {
			root: root ?? folder.data,
			subpath: root ? relative(root, folder.data) : "",
		};
	}

	const root = dataDirectory && join(dataDirectory, "processing");
	const stepRoot = root && join(root, "steps");
	const workflowRoot = root && join(root, "workflows");
	const legacy = Object.entries(workflows).map(
		([id, { label }]): CatalogStep => ({
			id: `legacy:${id}`,
			label,
			kind: "destination",
			accepts: anyFiles,
			produces: [],
			settingsSchema: noSettings,
		}),
	);

	// ponytail: serialize these small file mutations within the single app process.
	let mutations: Promise<unknown> = Promise.resolve();
	function mutate<T>(run: () => Promise<T>) {
		const next = mutations.then(run);
		mutations = next.catch(() => {});
		return next;
	}
	function isAdmin(authorization?: string) {
		return Boolean(
			adminToken &&
				authorization &&
				timingSafeEqual(
					Buffer.from(digest(authorization)),
					Buffer.from(digest(`Bearer ${adminToken}`)),
				),
		);
	}

	async function catalog() {
		const definitions = new Map<
			string,
			{
				file: string;
				step: StepDefinition;
				revision: string;
				syntax: "json" | "yaml";
			}
		>();
		const problems: string[] = [];
		if (stepRoot) {
			for (const entry of (await entries(stepRoot)).sort((a, b) =>
				a.name.localeCompare(b.name),
			)) {
				const extension = extname(entry.name);
				if (!entry.isFile() || ![".json", ".yaml", ".yml"].includes(extension))
					continue;
				const file = join(stepRoot, entry.name);
				const syntax = extension === ".json" ? "json" : "yaml";
				const content = await read(file);
				if (content === undefined) continue;
				try {
					const step = stepDefinition.parse(parseDefinition(content, syntax));
					if (
						step.id !== entry.name.slice(0, -extension.length) ||
						reservedStepIds.has(step.id) ||
						definitions.has(step.id)
					)
						throw new Error("Conflicting step ID.");
					compileSettings(step.settingsSchema);
					definitions.set(step.id, {
						file,
						step,
						revision: digest(content),
						syntax,
					});
				} catch {
					problems.push(entry.name);
				}
			}
		}
		return {
			steps: [
				...builtins,
				...(configuredFolderStep ? [configuredFolderStep] : []),
				...legacy,
				...[...definitions.values()].map(({ step }) => publicStep(step)),
			],
			definitions,
			problems,
		};
	}

	async function validateExportPipeline(
		pipeline: Pipeline,
		steps: CatalogStep[],
		pageCount?: number,
	) {
		normalizeFolderSettings(pipeline);
		validatePipeline(pipeline, steps, pageCount);
		if (pipeline.destination.id !== serverFolderId) return;
		const folder = await resolveServerFolder(
			await exportRoots,
			pipeline.destination.settings,
		);
		if (!folder)
			throw new ProcessingError(
				422,
				"configuration",
				"Choose a folder under an allowed server export root.",
				serverFolderId,
				{ stepIndex: pipeline.steps.length },
			);
		return folder;
	}

	async function loadWorkflow(id: string) {
		if (!workflowRoot || !z.uuid().safeParse(id).success) return;
		const content = await read(join(workflowRoot, `${id}.json`));
		if (content) {
			const record = savedWorkflow.parse(JSON.parse(content));
			normalizeFolderSettings(record.pipeline);
			return record;
		}
	}

	function problem(error: unknown) {
		if (error instanceof ProcessingError)
			return {
				error: error.message,
				stepId: error.stepId,
				stage: error.stage,
				...error.details,
			};
		throw error;
	}

	return new Hono()
		.get("/catalog", async (c) => {
			const { steps, problems, definitions } = await catalog();
			return c.json(
				{
					steps,
					problems,
					customStepIds: [...definitions.keys()],
					editingEnabled: Boolean(adminToken && stepRoot),
				},
				200,
			);
		})
		.get("/workflows", async (c) => {
			const files = workflowRoot ? await entries(workflowRoot) : [];
			const records = await Promise.all(
				files
					.filter((file) => file.isFile() && file.name.endsWith(".json"))
					.map(({ name }) => loadWorkflow(name.slice(0, -5))),
			);
			return c.json(
				records
					.filter((item) => item !== undefined)
					.sort((a, b) => a.name.localeCompare(b.name)),
				200,
			);
		})
		.post("/workflows", zValidator("json", workflowInput), async (c) => {
			if (!workflowRoot)
				return c.json({ error: "Workflow storage is unavailable." }, 503);
			const input = c.req.valid("json");
			try {
				await validateExportPipeline(input.pipeline, (await catalog()).steps);
			} catch (error) {
				return c.json(problem(error), 422);
			}
			const record = { ...input, id: randomUUID(), revision: randomUUID() };
			await mkdir(workflowRoot, { recursive: true, mode: 0o700 });
			await replace(
				join(workflowRoot, `${record.id}.json`),
				JSON.stringify(record),
			);
			return c.json(record, 201);
		})
		.put("/workflows/:id", zValidator("json", editWorkflow), async (c) =>
			mutate(async () => {
				const { id } = c.req.param();
				const current = await loadWorkflow(id);
				if (!workflowRoot || !current)
					return c.json({ error: "Workflow not found." }, 404);
				const { revision, ...input } = c.req.valid("json");
				if (current.revision !== revision)
					return c.json(
						{ error: "Workflow changed. Reload it before saving." },
						409,
					);
				try {
					await validateExportPipeline(input.pipeline, (await catalog()).steps);
				} catch (error) {
					return c.json(problem(error), 422);
				}
				const record = { ...input, id, revision: randomUUID() };
				await replace(join(workflowRoot, `${id}.json`), JSON.stringify(record));
				return c.json(record, 200);
			}),
		)
		.patch("/workflows/:id", zValidator("json", renameWorkflow), async (c) =>
			mutate(async () => {
				const { id } = c.req.param();
				const current = await loadWorkflow(id);
				if (!workflowRoot || !current)
					return c.json({ error: "Workflow not found." }, 404);
				const { name, revision } = c.req.valid("json");
				if (current.revision !== revision)
					return c.json(
						{ error: "Workflow changed. Reload it before saving." },
						409,
					);
				const record = { ...current, name, revision: randomUUID() };
				await replace(join(workflowRoot, `${id}.json`), JSON.stringify(record));
				return c.json(record, 200);
			}),
		)

		.delete("/workflows/:id", async (c) =>
			mutate(async () => {
				const { id } = c.req.param();
				if (!workflowRoot || !(await loadWorkflow(id)))
					return c.json({ error: "Workflow not found." }, 404);
				await unlink(join(workflowRoot, `${id}.json`));
				return c.body(null, 204);
			}),
		)
		.get("/steps/:id", async (c) => {
			if (!isAdmin(c.req.header("Authorization")))
				return c.json({ error: "Enter the processing admin token." }, 401);
			const entry = (await catalog()).definitions.get(c.req.param("id"));
			if (!entry) return c.json({ error: "Custom step not found." }, 404);
			const { revision, syntax, step } = entry;
			return c.json(
				{
					revision,
					syntax,
					definition:
						syntax === "json"
							? JSON.stringify(publicStep(step), null, 2)
							: stringify(publicStep(step)),
					source: step.source,
				},
				200,
				{ "Cache-Control": "no-store" },
			);
		})
		.put(
			"/steps/:id",
			bodyLimit({ maxSize: 1024 * 1024 }),
			zValidator("json", publishStep),
			async (c) => {
				if (!stepRoot || !adminToken)
					return c.json({ error: "Step publishing is disabled." }, 403);
				if (!isAdmin(c.req.header("Authorization")))
					return c.json({ error: "Enter the processing admin token." }, 401);
				const id = c.req.param("id");
				if (!stepId.safeParse(id).success || reservedStepIds.has(id))
					return c.json({ error: "Choose an unused custom step ID." }, 422);
				const { syntax, definition, source, revision } = c.req.valid("json");
				let step: StepDefinition;
				try {
					const parsed = z
						.record(z.string(), z.json())
						.parse(parseDefinition(definition, syntax));
					step = stepDefinition.parse({ ...parsed, source });
					if (step.id !== id)
						return c.json(
							{ error: "Step ID does not match the definition." },
							422,
						);
					compileSettings(step.settingsSchema);
				} catch (error) {
					return c.json(
						{
							error:
								error instanceof Error
									? error.message
									: "Invalid step definition.",
						},
						422,
					);
				}
				try {
					await withTemporary(async (path) => {
						await writeFile(join(path, "step.mjs"), source);
						await exec(process.execPath, ["--check", join(path, "step.mjs")], {
							timeout: 3000,
						});
					});
				} catch {
					return c.json(
						{ error: "The JavaScript module has a syntax error." },
						422,
					);
				}
				return mutate(async () => {
					const existing = (await catalog()).definitions.get(id);
					const occupied = (await entries(stepRoot)).some(({ name }) =>
						[`${id}.json`, `${id}.yaml`, `${id}.yml`].includes(name),
					);
					if (existing?.revision !== revision || (!existing && occupied))
						return c.json(
							{
								error:
									"Step already exists or changed. Reload it before publishing.",
							},
							409,
						);
					const storageSyntax = existing?.syntax ?? syntax;
					const file =
						existing?.file ?? join(stepRoot, `${id}.${storageSyntax}`);
					const content =
						storageSyntax === "json"
							? JSON.stringify(step, null, 2)
							: stringify(step);
					await mkdir(stepRoot, { recursive: true, mode: 0o700 });
					await replace(file, content);
					return c.json(
						{
							step: publicStep(step),
							revision: digest(content),
							syntax: storageSyntax,
						},
						200,
					);
				});
			},
		)
		.patch("/steps/:id", zValidator("json", renameStep), async (c) =>
			mutate(async () => {
				if (!isAdmin(c.req.header("Authorization")))
					return c.json({ error: "Enter the processing admin token." }, 401);
				const entry = (await catalog()).definitions.get(c.req.param("id"));
				if (!entry) return c.json({ error: "Custom step not found." }, 404);
				const { label, revision } = c.req.valid("json");
				if (revision !== undefined && entry.revision !== revision)
					return c.json(
						{ error: "Step changed. Reload it before renaming." },
						409,
					);
				const step = { ...entry.step, label };
				const content = await read(entry.file);
				if (content === undefined || digest(content) !== entry.revision)
					return c.json(
						{ error: "Step changed. Reload it before renaming." },
						409,
					);
				let text: string;
				if (entry.syntax === "json") {
					text = JSON.stringify(step, null, 2);
				} else {
					const document = parseDocument(content);
					document.set("label", label);
					text = document.toString();
				}
				await replace(entry.file, text);
				return c.json({ step: publicStep(step), revision: digest(text) }, 200);
			}),
		)
		.delete("/steps/:id", async (c) =>
			mutate(async () => {
				if (!isAdmin(c.req.header("Authorization")))
					return c.json({ error: "Enter the processing admin token." }, 401);
				const entry = (await catalog()).definitions.get(c.req.param("id"));
				if (!entry) return c.json({ error: "Custom step not found." }, 404);
				await unlink(entry.file);
				return c.body(null, 204);
			}),
		)

		.post("/export", zValidator("json", processingRun), async (c) => {
			const request = c.req.valid("json");
			const { pipeline, baseName, pages } = request;
			const { steps, definitions } = await catalog();
			try {
				const folder = await validateExportPipeline(
					pipeline,
					steps,
					pages.length,
				);
				if (pipeline.destination.id === "library" && !library)
					throw new ProcessingError(
						503,
						"destination",
						"Saved files are unavailable.",
						"library",
					);
				let files: ExportFile[];
				try {
					const captured = await render(request);
					if (!captured)
						throw new ProcessingError(
							404,
							"format",
							"This page is no longer available. Scan or import it again.",
							undefined,
							{ code: "scan-page-missing" },
						);
					files = await renderExportFiles(
						captured,
						pipeline.format,
						optionsFor(pipeline.options),
					);
				} catch (error) {
					if (error instanceof ProcessingError) throw error;
					const code =
						error instanceof OcrError
							? "export-ocr-failed"
							: "export-format-failed";
					throw new ProcessingError(
						503,
						"format",
						error instanceof OcrError
							? error.message
							: pageToolMessage(
									error,
									"Could not render the export. Try a different output format or check the Scape server logs.",
								),
						undefined,
						reportServerError(code, error, {
							stage: "format",
							format: pipeline.format,
							pageCount: pages.length,
						}),
					);
				}
				for (const [index, { id, settings }] of pipeline.steps.entries()) {
					const step = steps.find((candidate) => candidate.id === id);
					const custom = definitions.get(id);
					try {
						if (!step || !matchesFiles(files, step.accepts))
							throw new StepOutputError(
								"The produced files do not match this step's input.",
							);
						if (custom) {
							const result = await runScript(custom.step, files, settings);
							if (!Array.isArray(result))
								throw new Error("Expected a file set.");
							files = result;
						} else if (id === "ocr-pdf") {
							const language =
								typeof settings.language === "string"
									? settings.language
									: undefined;
							const images: ImportedPage[] = [];
							for (const { bytes, type } of files)
								images.push({
									contentType: "image/png",
									bytes:
										type === "image/png"
											? bytes
											: await magick(bytes, ["png:-"]),
								});
							files = await renderExportFiles(
								images,
								"pdf",
								{ searchable: true },
								language,
							);
						} else if (id === "zip") {
							files = [zipFiles(files)];
						}
						if (!matchesFiles(files, step.produces))
							throw new StepOutputError(
								"The declared output does not match the files produced.",
							);
					} catch (error) {
						const { code, message } = exportStepFailure(
							error,
							"The processing step failed. Check the Scape server logs for details.",
						);
						throw new ProcessingError(502, "processing", message, id, {
							...reportServerError(code, error, {
								stage: "processing",
								stepId: id,
								stepIndex: index,
							}),
							stepIndex: index,
						});
					}
				}
				const { id, settings } = pipeline.destination;
				const destination = steps.find((candidate) => candidate.id === id);
				const custom = definitions.get(id);
				try {
					if (!destination || !matchesFiles(files, destination.accepts))
						throw new Error("Incompatible files");
					if (custom) {
						const deliveryFiles =
							baseName && files.length === 1
								? [packageFiles(files, baseName)]
								: files;
						const result = await runScript(
							custom.step,
							deliveryFiles,
							settings,
							{ baseName },
						);
						if (Array.isArray(result))
							throw new Error("Expected a delivery result.");
						return c.json({ delivered: true, ...result }, 200);
					}
					const file = packageFiles(files, baseName);
					if (id === "library" && library)
						return c.json(await library.save(file), 201);
					if (folder) {
						const name = await saveServerFile(folder, file);
						return c.json(
							{
								delivered: true,
								message: `Saved to server folder as ${name}.`,
							},
							200,
						);
					}
					if (id.startsWith("legacy:")) {
						await runWorkflow(workflows[id.slice(7)], file);
						return c.json({ delivered: true }, 200);
					}
					return c.body(new Uint8Array(file.bytes), 200, {
						"Content-Type": file.type,
						"Content-Disposition": disposition(file.name),
					});
				} catch (error) {
					const failure = error as { stdout?: string };
					const detail = folder
						? {
								code: "export-folder-write-failed",
								message: serverFolderError(failure?.stdout?.trim()),
							}
						: custom
							? exportStepFailure(
									error,
									"The delivery step failed. Check the Scape server logs for details.",
								)
							: {
									code: "export-delivery-failed",
									message:
										id === "library"
											? storageErrorMessage(
													error,
													"Could not save to the Library. Check the Scape server logs for details.",
												)
											: `Delivery failed in ${destination?.label ?? id}. Check the Scape server logs for details.`,
								};
					const stepIndex = pipeline.steps.length;
					throw new ProcessingError(502, "destination", detail.message, id, {
						...reportServerError(detail.code, error, {
							stage: "destination",
							stepId: id,
							...(folder && { folder: join(folder.folder, ...folder.missing) }),
						}),
						stepIndex,
					});
				}
			} catch (error) {
				if (error instanceof ProcessingError)
					return c.json(problem(error), error.status);
				throw error;
			}
		});
}
