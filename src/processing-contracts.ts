import { z } from "zod";
import { exportRequest, fileNameSchema } from "./api-contracts.js";
import { imageFormats, jpegQualities, paperSizes } from "./export-format.js";

export const serverSubfolderPattern =
	"^(?!/)(?![^\\u0000]*(?:^|/)\\.\\.(?:/|$))[^\\u0000]*$";

export const stepId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const selection = z.strictObject({
	id: z.string().max(80),
	settings: z.record(z.string(), z.json()),
});

export const pipelineSchema = z.strictObject({
	format: z.enum(["pdf", "txt", ...imageFormats]),
	options: z.strictObject({
		searchable: z.boolean().optional(),
		compact: z.boolean().optional(),
		jpegQuality: z.enum(jpegQualities).nullable().optional(),
		paper: z.enum(paperSizes).optional(),
	}),
	steps: z.array(selection).max(20),
	destination: selection,
});
export const workflowInput = z.strictObject({
	name: fileNameSchema,
	pipeline: pipelineSchema,
});
export const savedWorkflow = workflowInput.extend({
	id: z.uuid(),
	revision: z.uuid(),
});
export const renameWorkflow = savedWorkflow.pick({
	name: true,
	revision: true,
});

export const processingRun = z.strictObject({
	pipeline: pipelineSchema,
	...exportRequest.pick({ pages: true, baseName: true }).shape,
});
export const exportPlanSchema = processingRun.omit({ pages: true });
export type ExportPlan = z.infer<typeof exportPlanSchema>;

export const fileRule = z
	.strictObject({
		type: z.string().regex(/^(\*|[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*)$/),
		min: z.number().int().min(1).max(500),
		max: z.number().int().min(1).max(500).optional(),
	})
	.refine(({ min, max }) => max === undefined || max >= min);

export const stepDefinition = z
	.strictObject({
		id: stepId,
		label: z.string().trim().min(1).max(100),
		shortLabel: z.string().trim().min(1).max(40).optional(),
		kind: z.enum(["processor", "destination"]),
		accepts: z.array(fileRule).min(1).max(20),
		produces: z.array(fileRule).max(20).default([]),
		settingsSchema: z.record(z.string(), z.json()),
		source: z.string().min(1).max(131_072),
	})
	.superRefine(({ kind, produces }, context) => {
		if (
			kind === "processor"
				? !produces.length || produces.some(({ type }) => type === "*")
				: produces.length > 0
		) {
			context.addIssue({
				code: "custom",
				path: ["produces"],
				message:
					"Processors declare at least one concrete output type. Destinations return a delivery result.",
			});
		}
	});
export const renameStep = z.strictObject({
	label: stepDefinition.shape.label,
	revision: z.string().optional(),
});

export const publishStep = z.strictObject({
	syntax: z.enum(["json", "yaml"]),
	definition: z.string().min(1).max(131_072),
	source: z.string().min(1).max(131_072),
	revision: z.string().optional(),
});
export const editWorkflow = workflowInput.extend({ revision: z.uuid() });

export type Pipeline = z.infer<typeof pipelineSchema>;
export type Selection = z.infer<typeof selection>;
export type SavedWorkflow = z.infer<typeof savedWorkflow>;
export type FileRule = z.infer<typeof fileRule>;
export type StepDefinition = z.infer<typeof stepDefinition>;
export type CatalogStep = Omit<StepDefinition, "source">;
export type StepDraft = z.infer<typeof publishStep>;

export const noSettings = {
	type: "object",
	properties: {},
	additionalProperties: false,
};
export const anyFiles: FileRule[] = [{ type: "*", min: 1 }];

export function newPipeline(): Pipeline {
	return {
		format: "pdf",
		options: {},
		steps: [],
		destination: { id: "download", settings: {} },
	};
}

export function formatOutput(
	format: Pipeline["format"],
	pageCount?: number,
): FileRule {
	if (format === "pdf" || format === "txt")
		return {
			type: format === "pdf" ? "application/pdf" : "text/plain",
			min: 1,
			max: 1,
		};
	return { type: `image/${format}`, min: pageCount ?? 1, max: pageCount };
}

export function acceptsOutput(
	output: FileRule,
	accepts: FileRule[],
	allowPartial = false,
) {
	const eligible = accepts.filter(
		({ type }) => type === "*" || type === output.type,
	);
	const max = output.max ?? 500;
	if (allowPartial)
		return eligible.some(
			(rule) => rule.min <= max && (rule.max ?? 500) >= output.min,
		);
	let next = output.min;
	for (const rule of eligible.sort((a, b) => a.min - b.min)) {
		if (rule.min > next) break;
		next = Math.max(next, (rule.max ?? 500) + 1);
		if (next > max) return true;
	}
	return false;
}

export type PipelineIssue = { index: number; problem: "missing" | "types" };

export function pipelineIssues(
	pipeline: Pipeline,
	catalog: CatalogStep[],
	pageCount?: number,
) {
	const issues: PipelineIssue[] = [];
	let output = [formatOutput(pipeline.format, pageCount)];
	const selections = [...pipeline.steps, pipeline.destination];
	for (const [index, selection] of selections.entries()) {
		const step = catalog.find(
			({ id, kind }) =>
				id === selection.id &&
				kind ===
					(index === pipeline.steps.length ? "destination" : "processor"),
		);
		if (!step) {
			issues.push({ index, problem: "missing" });
			output = [];
			continue;
		}
		if (
			!output.every((rule) =>
				acceptsOutput(
					rule,
					step.accepts,
					index === 0 && pageCount === undefined && rule.max === undefined,
				),
			)
		) {
			issues.push({ index, problem: "types" });
		}
		output = step.produces;
	}
	return issues;
}

export function matchesFiles(files: { type: string }[], accepts: FileRule[]) {
	return accepts.some(
		({ type, min, max }) =>
			files.length >= min &&
			files.length <= (max ?? 500) &&
			files.every((file) => type === "*" || file.type.split(";")[0] === type),
	);
}
