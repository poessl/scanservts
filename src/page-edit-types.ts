import { z } from "zod";

export const pageFilterIds = [
	"none",
	"auto-contrast",
	"auto-level",
	"threshold",
	"blur",
	"contrast",
] as const;
export const pageFilters = {
	none: "None",
	"auto-contrast": "Auto contrast",
	"auto-level": "Auto levels",
	threshold: "Threshold",
	blur: "Blur",
	contrast: "More contrast",
} as const;

const fraction = z.number().min(0).max(1);
export const cropSchema = z
	.object({
		x: fraction,
		y: fraction,
		width: fraction.positive(),
		height: fraction.positive(),
	})
	.refine(
		({ x, y, width, height }) =>
			x + width <= 1.000001 && y + height <= 1.000001,
	);
const pointSchema = z.object({ x: fraction, y: fraction });
const cornersSchema = z.tuple([
	pointSchema,
	pointSchema,
	pointSchema,
	pointSchema,
]);
export type CropCorners = z.infer<typeof cornersSchema>;

export const fullPageCorners: CropCorners = [
	{ x: 0, y: 0 },
	{ x: 1, y: 0 },
	{ x: 1, y: 1 },
	{ x: 0, y: 1 },
];

export function isConvexCrop(corners: CropCorners) {
	return corners.every((a, index) => {
		const b = corners[(index + 1) % 4];
		const c = corners[(index + 2) % 4];
		return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0.000001;
	});
}

export const pageEditSchema = z.object({
	angle: z.number().min(-360).max(360),
	deskew: z.boolean(),
	mirror: z.boolean(),
	flip: z.boolean(),
	filter: z.enum(pageFilterIds).optional(),
	crop: cropSchema.optional(),
	// Points go clockwise from the top left of the transformed, uncropped page.
	perspective: cornersSchema
		.refine(isConvexCrop, "Choose four convex crop corners in clockwise order.")
		.optional(),
});

export const scanOrientationSchema = z.object({
	angle: z.number().int().min(-270).max(270).multipleOf(90),
	mirror: z.boolean(),
	flip: z.boolean(),
});
export type ScanOrientation = z.infer<typeof scanOrientationSchema>;

export type PageEdit = z.infer<typeof pageEditSchema>;
export const defaultEdit: PageEdit = {
	angle: 0,
	deskew: false,
	mirror: false,
	flip: false,
};
