import { z } from "zod";
import { pageEditSchema } from "./page-edit-types.js";

export const pageReferenceSchema = z.object({
	jobId: z.uuid(),
	index: z.number().int().nonnegative(),
	edit: pageEditSchema.optional(),
});

export const workbenchPageSchema = pageReferenceSchema.extend({
	id: z.string().min(1),
});
export const workbenchInputSchema = z.object({
	name: z.string().trim().min(1).max(100),
	pages: z.array(workbenchPageSchema).min(1).max(500),
});

export const renameWorkbench = workbenchInputSchema.pick({ name: true });

export type WorkbenchInput = z.infer<typeof workbenchInputSchema>;
