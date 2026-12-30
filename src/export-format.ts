export const imageFormats = ["png", "jpeg", "tiff"] as const;
export type ImageFormat = (typeof imageFormats)[number];
export type ExportFormat = "pdf" | "txt" | ImageFormat;

export const imageExtensions = {
	png: "png",
	jpeg: "jpg",
	tiff: "tif",
} satisfies Record<ImageFormat, string>;

function paper(label: string, width: number, height: number) {
	return { label, width, height };
}

function landscape({ label, width, height }: ReturnType<typeof paper>) {
	return paper(`${label} landscape`, height, width);
}

function inchPaper(label: string, width: number, height: number) {
	const millimeters = (inches: number) => Math.round(inches * 254) / 10;
	return paper(label, millimeters(width), millimeters(height));
}

// ISO 216 A and B sizes and historical DIN 476 D sizes, in millimeters.
// https://www.cl.cam.ac.uk/~mgk25/iso-paper.html
// https://www.rau-co.ch/contents/de-ch/ha_DIN-Formate-01.pdf
const a5 = paper("A5", 148, 210);
const a6 = paper("A6", 105, 148);
const b5 = paper("B5", 176, 250);
const b6 = paper("B6", 125, 176);
const d5 = paper("D5", 136, 192);
const d6 = paper("D6", 96, 136);

export const paperPresets = {
	a3: paper("A3", 297, 420),
	a4: paper("A4", 210, 297),
	a5,
	"a5-landscape": landscape(a5),
	a6,
	"a6-landscape": landscape(a6),
	b3: paper("B3", 353, 500),
	b4: paper("B4", 250, 353),
	b5,
	"b5-landscape": landscape(b5),
	b6,
	"b6-landscape": landscape(b6),
	d3: paper("D3", 272, 385),
	d4: paper("D4", 192, 272),
	d5,
	"d5-landscape": landscape(d5),
	d6,
	"d6-landscape": landscape(d6),
	// North American media dimensions are specified in inches.
	letter: inchPaper("Letter", 8.5, 11),
	legal: inchPaper("Legal", 8.5, 14),
	tabloid: inchPaper("Tabloid", 11, 17),
	ledger: inchPaper("Ledger", 17, 11),
	"junior-legal": inchPaper("Junior Legal", 5, 8),
	"half-letter": inchPaper("Half Letter", 5.5, 8.5),
} as const;

type PaperPreset = keyof typeof paperPresets;
export type PaperSize = "original" | PaperPreset;
export const paperSizes: ["original", ...PaperPreset[]] = [
	"original",
	...(Object.keys(paperPresets) as PaperPreset[]),
];

export type ExportOptions = {
	searchable?: boolean;
	paper?: PaperSize;
	compact?: boolean;
	jpegQuality?: JpegQuality;
};

export function preservesPdfPages({
	searchable,
	compact,
	jpegQuality,
	paper,
}: ExportOptions) {
	return (
		!searchable &&
		!compact &&
		!jpegQuality &&
		(paper ?? "original") === "original"
	);
}

export const jpegQualities = ["high", "medium", "low"] as const;
export type JpegQuality = (typeof jpegQualities)[number];

export function canViewExportInline(type: string) {
	return (
		type === "application/pdf" ||
		type === "image/png" ||
		type === "image/jpeg" ||
		type === "text/plain" ||
		type === "text/plain; charset=utf-8"
	);
}
