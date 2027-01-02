import { html } from "hono/html";
import { z } from "zod";
import {
	exportDefaultsSchema,
	exportRequest,
	runWorkflowRequest,
	scanRequest,
} from "./api-contracts.js";
import {
	cropSchema,
	pageEditSchema,
	scanOrientationSchema,
} from "./page-edit-types.js";
import {
	editWorkflow,
	processingRun,
	publishStep,
	renameStep,
	renameWorkflow,
	savedWorkflow,
	stepDefinition,
	workflowInput,
} from "./processing-contracts.js";
import { projectDescription } from "./project.js";
import { scanModes } from "./scanner.js";
import { renameWorkbench, workbenchInputSchema } from "./workbench-types.js";

const description = projectDescription;
const json = (schema: z.ZodType) => ({
	"application/json": { schema: z.toJSONSchema(schema, { io: "input" }) },
});
const binary = (...media: string[]) =>
	Object.fromEntries(
		media.map((type) => [
			type,
			{ schema: { type: "string", format: "binary" } },
		]),
	);
type Content = ReturnType<typeof json> | ReturnType<typeof binary>;
const result = (description: string, content?: Content) => ({
	description,
	...(content && { content }),
});
const body = (schema: z.ZodType) => ({ required: true, content: json(schema) });
const error = json(
	z.object({
		error: z.string(),
		code: z.string().optional(),
		reference: z.string().optional(),
	}),
);
const uuid = z.uuid();
const imported = json(z.object({ id: uuid, pageCount: z.number().int() }));
const named = z.object({ id: z.string(), label: z.string() });
const file = z.object({
	id: uuid,
	name: z.string(),
	type: z.string(),
	size: z.number().int(),
	savedAt: z.iso.datetime(),
});
const workbench = workbenchInputSchema
	.omit({ pages: true })
	.extend({ id: uuid, savedAt: z.iso.datetime(), pageCount: z.number().int() });
const job = json(
	z.object({
		id: uuid,
		state: z.enum(["scanning", "done", "cancelled", "failed"]),
		pageCount: z.number().int(),
		crops: z.record(z.string(), cropSchema),
		orientation: scanOrientationSchema.optional(),
		error: z.string().optional(),
		waitingForPaper: z.boolean().optional(),
	}),
);
const option = z.discriminatedUnion("kind", [
	z.object({
		id: z.string(),
		label: z.string(),
		kind: z.literal("boolean"),
		default: z.boolean(),
	}),
	z.object({
		id: z.string(),
		label: z.string(),
		kind: z.literal("number"),
		default: z.number(),
		min: z.number(),
		max: z.number(),
		step: z.number(),
	}),
	z.object({
		id: z.string(),
		label: z.string(),
		kind: z.literal("choice"),
		default: z.string(),
		values: z.array(z.string()),
	}),
]);
const capabilities = json(
	z.object({
		sources: z.array(
			named.extend({ duplex: z.boolean(), feeder: z.boolean().optional() }),
		),
		options: z.array(option),
	}),
);
const download = binary(
	"application/pdf",
	"image/png",
	"image/jpeg",
	"image/tiff",
	"application/zip",
	"text/plain",
);
const page = binary("image/png");
const query = (name: string, schema: object) => ({
	name,
	in: "query",
	required: false,
	schema,
});

function operation(
	summary: string,
	responses: Record<string, ReturnType<typeof result>>,
	requestBody?: { required: boolean; content: Content },
	parameters?: ReturnType<typeof query>[],
) {
	return {
		summary,
		responses: {
			...responses,
			default: result("Request or server error", error),
		},
		...(requestBody && { requestBody }),
		...(parameters && { parameters }),
	};
}

const { source: _source, ...publicStepFields } = stepDefinition.shape;
const catalogStep = z.object({ ...publicStepFields, id: z.string() });
const processingAdmin = [{ processingAdmin: [] }];
const stepDraft = publishStep.extend({ revision: z.string() });
const exportError = json(
	z.object({
		error: z.string(),
		stage: z.string(),
		stepId: z.string().optional(),
		stepIndex: z.number().int().optional(),
		code: z.string().optional(),
		reference: z.string().optional(),
	}),
);

const operations = {
	"/api/processing/catalog": {
		get: operation("List available processing steps", {
			200: result(
				"Public step catalog",
				json(
					z.object({
						steps: z.array(catalogStep),
						problems: z.array(z.string()),
						customStepIds: z.array(z.string()),
						editingEnabled: z.boolean(),
					}),
				),
			),
		}),
	},
	"/api/processing/workflows": {
		get: operation("List saved workflows", {
			200: result("Saved workflows", json(z.array(savedWorkflow))),
		}),
		post: operation(
			"Save a new workflow",
			{
				201: result("Saved workflow", json(savedWorkflow)),
				422: result("Invalid pipeline", exportError),
			},
			body(workflowInput),
		),
	},
	"/api/processing/workflows/{id}": {
		put: operation(
			"Update a saved workflow",
			{
				200: result("Saved workflow", json(savedWorkflow)),
				409: result("Workflow changed", error),
				422: result("Invalid pipeline", exportError),
			},
			body(editWorkflow),
		),
		patch: operation(
			"Rename a saved workflow",
			{
				200: result("Saved workflow", json(savedWorkflow)),
				404: result("Workflow not found", error),
				409: result("Workflow changed", error),
			},
			body(renameWorkflow),
		),

		delete: operation("Delete a saved workflow", {
			204: result("Workflow deleted"),
			404: result("Workflow not found", error),
		}),
	},
	"/api/processing/steps/{id}": {
		get: {
			...operation("Read editable step source (admin token required)", {
				200: result("Step source", json(stepDraft)),
				401: result("Admin token required", error),
			}),
			security: processingAdmin,
		},
		put: {
			...operation(
				"Publish executable step source (admin token required)",
				{
					200: result(
						"Published step",
						json(
							z.object({
								step: catalogStep,
								revision: z.string(),
								syntax: z.enum(["json", "yaml"]),
							}),
						),
					),
					401: result("Admin token required", error),
					403: result("Publishing disabled", error),
					409: result("Step changed", error),
					422: result("Invalid definition", error),
				},
				body(publishStep),
			),
			security: processingAdmin,
		},
		patch: {
			...operation(
				"Rename a custom step",
				{
					200: result(
						"Renamed step",
						json(z.object({ step: catalogStep, revision: z.string() })),
					),
					401: result("Admin token required", error),
					404: result("Custom step not found", error),
					409: result("Step changed", error),
				},
				body(renameStep),
			),
			security: processingAdmin,
		},
		delete: {
			...operation("Delete a custom step", {
				204: result("Step deleted"),
				401: result("Admin token required", error),
				404: result("Custom step not found", error),
			}),
			security: processingAdmin,
		},
	},
	"/api/processing/export": {
		post: operation(
			"Run an export pipeline",
			{
				200: result("Download or delivery result", {
					...download,
					...binary("application/octet-stream"),
					...json(
						z.object({
							delivered: z.literal(true),
							message: z.string().optional(),
						}),
					),
				}),
				201: result("Saved file", json(file)),
				404: result("Page not found", exportError),
				422: result("Invalid pipeline", exportError),
				502: result("Processing or delivery failed", exportError),
				503: result("Formatting or storage failed", exportError),
			},
			body(processingRun),
		),
	},

	"/api/scanners": {
		get: operation("List scanners", {
			200: result(
				"Available scanners",
				json(z.array(named.extend({ continuous: z.boolean().optional() }))),
			),
			503: result("Scanner backend unavailable", error),
		}),
	},
	"/api/scanners/{id}/capabilities": {
		get: operation(
			"Read scanner capabilities",
			{
				200: result("Sources and options", capabilities),
				503: result("Scanner backend unavailable", error),
			},
			undefined,
			[query("source", { type: "string" })],
		),
	},
	"/api/scanners/{id}/source-options": {
		get: operation("Read options for every scanner source", {
			200: result(
				"Sources with options, or null when a source cannot be queried",
				json(
					z.array(
						named.extend({
							duplex: z.boolean(),
							feeder: z.boolean().optional(),
							options: z.array(option).nullable(),
						}),
					),
				),
			),
			404: result("Scanner not found", error),
			503: result("Scanner backend unavailable", error),
		}),
	},
	"/api/scans/active": {
		get: operation("List running scans", {
			200: result(
				"Active scans",
				json(
					z.array(
						z.object({
							id: uuid,
							scannerId: z.string(),
							mode: z.enum(scanModes),
							pageCount: z.number().int(),
						}),
					),
				),
			),
		}),
	},

	"/api/scans": {
		post: operation(
			"Start a scan",
			{
				202: result("Scan job", job),
				503: result("Scanner backend unavailable", error),
			},
			body(scanRequest),
		),
	},
	"/api/jobs/{id}": {
		get: operation("Read scan progress and keep a continuous scan connected", {
			200: result("Scan job", job),
			410: result("Abandoned scan pages expired", error),
		}),
	},
	"/api/jobs/{id}/cancel": {
		post: operation("Cancel a scan", { 200: result("Scan job", job) }),
	},
	"/api/jobs/{id}/pages/{index}": {
		get: operation(
			"Download a scan page or thumbnail",
			{
				200: result("Original PNG or thumbnail", page),
				404: result("Page not found", error),
				422: result("Thumbnail could not be generated", error),
			},
			undefined,
			[query("size", { type: "string", enum: ["thumbnail"] })],
		),
	},
	"/api/jobs/{id}/pages/{index}/edit": {
		post: operation(
			"Render page edits",
			{
				200: result("Edited PNG", page),
				404: result("Page not found", error),
				500: result("Page edits could not be rendered", error),
			},
			body(pageEditSchema),
		),
	},
	"/api/jobs/{id}/pages/{index}/auto-crop": {
		post: operation(
			"Suggest document crop",
			{
				200: result(
					"Suggested crop",
					json(z.object({ crop: cropSchema.nullable() })),
				),
				404: result("Page not found", error),
				500: result("Automatic crop failed", error),
			},
			body(pageEditSchema),
		),
	},
	"/api/imports": {
		post: operation(
			"Import a document into the editor",
			{
				201: result("Imported pages", imported),
				413: result("Document exceeds the upload limit", error),
				422: result("Unsupported, unreadable, or over-limit document", error),
				503: result("Document conversion or storage unavailable", error),
			},
			{
				required: true,
				content: binary(
					"application/octet-stream",
					"application/pdf",
					"image/png",
					"image/jpeg",
					"image/tiff",
					"application/zip",
				),
			},
		),
	},
	"/api/exports": {
		post: operation(
			"Export ordered pages",
			{
				200: result("Download or workflow result", {
					...download,
					...json(z.object({ saved: z.boolean() })),
				}),
				201: result("Saved file", json(file)),
				503: result(
					"OCR or file storage unavailable",
					json(z.object({ error: z.string() })),
				),
			},
			body(exportRequest),
		),
	},
	"/api/export-defaults": {
		get: operation("Read instance export defaults", {
			200: result("Export settings", json(exportDefaultsSchema)),
		}),
	},

	"/api/workflows": {
		get: operation("List export workflows", {
			200: result("Configured workflows", json(z.array(named))),
		}),
	},
	"/api/workbenches": {
		get: operation("List saved workbenches", {
			200: result("Workbench summaries", json(z.array(workbench))),
		}),
		post: operation(
			"Save a workbench",
			{
				201: result("Workbench summary", json(workbench)),
				404: result("Project page not found", error),
				503: result("Project storage unavailable", error),
			},
			body(workbenchInputSchema),
		),
	},
	"/api/workbenches/{id}": {
		patch: operation(
			"Rename a saved workbench",
			{
				200: result("Workbench renamed", json(workbench)),
				404: result("Workbench not found", error),
			},
			body(renameWorkbench),
		),

		delete: operation("Delete a saved workbench", {
			204: { description: "Workbench deleted" },
		}),
		get: operation("Read a workbench", {
			200: result(
				"Saved workbench",
				json(
					workbenchInputSchema.extend({ id: uuid, savedAt: z.iso.datetime() }),
				),
			),
		}),
	},
	"/api/library": {
		get: operation("List saved files", {
			200: result("Saved files", json(z.array(file))),
		}),
	},
	"/api/library/{id}": {
		get: operation(
			"Download or view a saved file",
			{
				200: result("Saved file", download),
				404: result("File not found", error),
			},
			undefined,
			[query("view", { type: "string", enum: ["inline"] })],
		),
		patch: operation(
			"Rename a saved file",
			{ 200: result("Renamed file", json(file)) },
			body(z.object({ name: z.string().min(1).max(100) })),
		),
		delete: operation("Delete a saved file", { 204: result("File deleted") }),
	},
	"/api/library/{id}/preview": {
		get: operation(
			"Preview a saved file",
			{
				200: result("Preview image or text", binary("image/png", "text/plain")),
			},
			undefined,
			[
				query("page", { type: "integer", minimum: 1 }),
				query("size", { type: "string", enum: ["thumbnail"] }),
			],
		),
	},
	"/api/library/{id}/workflow": {
		post: operation(
			"Run a workflow on a saved file",
			{
				200: result(
					"Workflow completed",
					json(z.object({ saved: z.boolean() })),
				),
				404: result("File or workflow not found", error),
				502: result("Workflow failed", error),
				503: result("Library storage unavailable", error),
			},
			body(runWorkflowRequest),
		),
	},

	"/api/library/{id}/import": {
		post: operation("Open a saved file in the editor", {
			201: result("Imported pages", imported),
			404: result("Saved file not found", error),
			413: result("Document exceeds the import limit", error),
			422: result("Document could not be rendered", error),
			503: result("Document conversion or library storage unavailable", error),
		}),
	},
};

export const apiDescription = {
	openapi: "3.1.0",
	info: { title: "scape API", version: "0.1.0", description },
	components: {
		securitySchemes: { processingAdmin: { type: "http", scheme: "bearer" } },
	},
	paths: Object.fromEntries(
		Object.entries(operations).map(([path, methods]) => {
			const parameters = Array.from(
				path.matchAll(/\{(\w+)\}/g),
				([, name]) => ({
					name,
					in: "path",
					required: true,
					schema:
						name === "index"
							? { type: "integer", minimum: 0 }
							: { type: "string" },
				}),
			);
			return [path, { ...(parameters.length && { parameters }), ...methods }];
		}),
	),
};

export function apiReference() {
	return html`<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<title>scape API reference</title>
	<style>
		:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
		body { max-width: 55rem; margin: 0 auto; padding: 1rem; }
		summary { cursor: pointer; padding: .6rem 0; overflow-wrap: anywhere; }
		details { border-bottom: 1px solid GrayText; }
		pre { overflow: auto; padding: .75rem; background: color-mix(in srgb, CanvasText 8%, Canvas); }
	</style>
</head>
<body>
	<nav><a href="/">scape</a> · <a href="/openapi.json">OpenAPI JSON</a></nav>
	<h1>scape API reference</h1>
	<p>${description}</p>
	${Object.entries(operations).flatMap(([path, methods]) =>
		Object.entries(methods).map(
			([method, details]) => html`
			<details>
				<summary><code>${method.toUpperCase()} ${path}</code> · ${details.summary}</summary>
				${details.requestBody ? html`<h2>Request body</h2><pre>${JSON.stringify(details.requestBody.content, null, 2)}</pre>` : ""}
				<h2>Responses</h2>
				<ul>${Object.entries(details.responses).map(
					([status, response]) =>
						html`<li><code>${status}</code> ${response.description}</li>`,
				)}</ul>
			</details>
		`,
		),
	)}
</body>
</html>`;
}
