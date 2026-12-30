import { z } from "zod";
import { imageFormats, jpegQualities, paperSizes } from "./export-format.js";
import { scanOrientationSchema } from "./page-edit-types.js";
import { scanModes } from "./scanner.js";
import { pageReferenceSchema } from "./workbench-types.js";

export const fileNameSchema = z
	.string()
	.trim()
	.min(1)
	.max(100)
	.refine((value) =>
		[...value].every(
			(char) => char >= " " && char !== "\x7f" && char !== "/" && char !== "\\",
		),
	);

export const scanRequest = z.object({
	scannerId: z.string().min(1),
	sourceId: z.string().min(1),
	options: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
	mode: z.enum(scanModes),
	autoCropPasses: z.number().int().min(1).max(3).optional(),
	orientation: scanOrientationSchema.optional(),
});

export const runWorkflowRequest = z.object({ workflowId: z.string().min(1) });

export const exportRequest = z.object({
	format: z.enum(["pdf", "txt", ...imageFormats]),
	searchable: z.boolean().optional(),
	compact: z.boolean().optional(),
	jpegQuality: z.enum(jpegQualities).nullable().optional(),
	paper: z.enum(paperSizes).optional(),
	workflowId: z.string().optional(),
	saveToLibrary: z.boolean().optional(),
	baseName: fileNameSchema.refine((value) => value.length <= 90).optional(),
	pages: z.array(pageReferenceSchema).min(1).max(500),
});

export const exportDefaultsSchema = z.strictObject({
	imageFormat: z.enum(imageFormats).optional(),
	searchable: z.boolean().optional(),
	compact: z.boolean().optional(),
	jpegQuality: z.enum(jpegQualities).optional(),
	paper: z.enum(paperSizes).optional(),
});
export type ExportDefaults = z.infer<typeof exportDefaultsSchema>;

export function readExportDefaults(value?: string): ExportDefaults {
	return value ? exportDefaultsSchema.parse(JSON.parse(value)) : {};
}
