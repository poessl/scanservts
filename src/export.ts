import { zipSync } from "fflate";
import { degrees, PDFDocument, PDFName, type PDFPage } from "pdf-lib";
import type { ImportedPage } from "./document-import.js";
import {
	type ExportFormat,
	type ExportOptions,
	imageExtensions,
	type JpegQuality,
	type PaperSize,
	paperPresets,
	preservesPdfPages,
} from "./export-format.js";
import { magick } from "./page-edit.js";
import { PageToolError, runPageTool } from "./page-tool.js";

export type ExportFile = { name: string; type: string; bytes: Uint8Array };

function defaultExportName() {
	const now = new Date();
	const twoDigits = (part: number) => String(part).padStart(2, "0");
	const date = [
		now.getFullYear(),
		twoDigits(now.getMonth() + 1),
		twoDigits(now.getDate()),
	].join("-");
	const time = [twoDigits(now.getHours()), twoDigits(now.getMinutes())].join(
		"-",
	);
	return `scan-${date}_${time}`;
}

export function packageFiles(
	files: ExportFile[],
	baseName?: string,
): ExportFile {
	const [first] = files;
	if (files.length === 1) {
		const extension = first.name.lastIndexOf(".");
		return baseName
			? {
					...first,
					name: baseName + (extension > 0 ? first.name.slice(extension) : ""),
				}
			: first;
	}
	return zipFiles(files, baseName);
}

export function zipFiles(
	files: ExportFile[],
	baseName = defaultExportName(),
): ExportFile {
	return {
		bytes: zipSync(
			Object.fromEntries(files.map(({ name, bytes }) => [name, bytes])),
			{ level: 0 },
		),
		name: `${baseName}.zip`,
		type: "application/zip",
	};
}

export async function exportPages(
	pages: ImportedPage[],
	format: ExportFormat,
	options: ExportOptions = {},
) {
	return packageFiles(await renderExportFiles(pages, format, options));
}

export async function renderExportFiles(
	pages: ImportedPage[],
	format: ExportFormat,
	options: ExportOptions = {},
	language?: string,
): Promise<ExportFile[]> {
	const baseName = defaultExportName();
	if (format === "txt") {
		const text: string[] = [];
		for (const page of pages)
			text.push(
				(await recognize(page.bytes, "txt", language))
					.toString("utf8")
					.trimEnd(),
			);
		return [
			{
				bytes: Buffer.from(`${text.join("\n\f\n")}\n`),
				name: `${baseName}.txt`,
				type: "text/plain; charset=utf-8",
			},
		];
	}
	if (format === "pdf") {
		const pdf = await PDFDocument.create();
		const originals = new Map<Uint8Array, PDFDocument>();
		const preserveOriginals = preservesPdfPages(options);
		for (const page of pages) {
			const quality =
				options.jpegQuality ?? (options.compact ? "medium" : undefined);
			if (page.pdf && preserveOriginals) {
				let original = originals.get(page.pdf.bytes);
				if (!original) {
					original = await PDFDocument.load(page.pdf.bytes);
					originals.set(page.pdf.bytes, original);
				}
				const source = original.getPage(page.pdf.index);
				source.node.delete(PDFName.of("Annots"));
				source.node.delete(PDFName.of("AA"));
				const [copied] = await pdf.copyPages(original, [page.pdf.index]);
				if (page.pdf.rotation) {
					const angle = copied.getRotation().angle + page.pdf.rotation;
					copied.setRotation(degrees(((angle % 360) + 360) % 360));
				}
				pdf.addPage(copied);
				continue;
			}
			const jpeg = quality ? await encodeJpeg(page.bytes, quality) : undefined;
			if (options.searchable) {
				const recognized = await PDFDocument.load(
					await recognize(jpeg ?? page.bytes, "pdf", language),
				);
				for (const copied of await pdf.copyPages(
					recognized,
					recognized.getPageIndices(),
				)) {
					if (!options.paper || options.paper === "original") {
						const size = physicalPageSize(page.bytes);
						if (size) {
							const { width, height } = copied.getSize();
							copied.setSize(size.width, size.height);
							copied.scaleContent(size.width / width, size.height / height);
						}
					} else {
						fitPage(copied, options.paper);
					}
					pdf.addPage(copied);
				}
				continue;
			}
			const image = jpeg
				? await pdf.embedJpg(new Uint8Array(jpeg))
				: await pdf.embedPng(page.bytes);
			const { width, height } = physicalPageSize(page.bytes) ?? image;
			const canvas = pdf.addPage([width, height]);
			canvas.drawImage(image, {
				x: 0,
				y: 0,
				width,
				height,
			});
			fitPage(canvas, options.paper);
		}
		return [
			{
				bytes: await pdf.save(),
				name: `${baseName}.pdf`,
				type: "application/pdf",
			},
		];
	}
	const extension = imageExtensions[format];
	const images: ExportFile[] = [];
	for (const [index, page] of pages.entries()) {
		const bytes =
			format === "png"
				? page.bytes
				: format === "jpeg"
					? await encodeJpeg(
							page.bytes,
							options.jpegQuality ?? (options.compact ? "medium" : "high"),
						)
					: await magick(page.bytes, [
							"-compress",
							options.compact ? "LZW" : "None",
							"tiff:-",
						]);
		const number = String(index + 1).padStart(String(pages.length).length, "0");
		const name = pages.length === 1 ? baseName : `page-${number}`;
		images.push({
			name: `${name}.${extension}`,
			bytes,
			type: `image/${format}`,
		});
	}
	return images;
}

function physicalPageSize(bytes: Uint8Array) {
	const png = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (let offset = 8; offset + 12 <= bytes.length; ) {
		const length = png.getUint32(offset);
		if (offset + length + 12 > bytes.length) break;
		const type = png.getUint32(offset + 4);
		if (type === 0x49444154) break; // IDAT
		if (
			type === 0x70485973 &&
			length === 9 &&
			png.getUint8(offset + 16) === 1
		) {
			const x = png.getUint32(offset + 8);
			const y = png.getUint32(offset + 12);
			if (x && y) {
				const pointsPerMeter = 72 / 0.0254;
				return {
					width: (png.getUint32(16) * pointsPerMeter) / x,
					height: (png.getUint32(20) * pointsPerMeter) / y,
				};
			}
		}
		offset += length + 12;
	}
}

function fitPage(page: PDFPage, paper: PaperSize = "original") {
	if (paper === "original") return;
	const preset = paperPresets[paper];
	const points = (mm: number) => Number(((mm * 72) / 25.4).toFixed(2));
	const short = points(Math.min(preset.width, preset.height));
	const long = points(Math.max(preset.width, preset.height));
	const { width, height } = page.getSize();
	const [targetWidth, targetHeight] =
		width > height || preset.width > preset.height
			? [long, short]
			: [short, long];
	const scale = Math.min(targetWidth / width, targetHeight / height);
	page.setSize(targetWidth, targetHeight);
	page.scaleContent(scale, scale);
	page.translateContent(
		(targetWidth - width * scale) / 2,
		(targetHeight - height * scale) / 2,
	);
}

const qualityValues = { high: "92", medium: "75", low: "50" } satisfies Record<
	JpegQuality,
	string
>;

function encodeJpeg(bytes: Uint8Array, quality: JpegQuality) {
	return magick(bytes, [
		"-background",
		"white",
		"-alpha",
		"remove",
		"-quality",
		qualityValues[quality],
		"jpeg:-",
	]);
}

export class OcrError extends Error {
	constructor(cause: unknown) {
		let message =
			"OCR failed. Try another scan or check the Scape server logs.";
		if (cause instanceof PageToolError) {
			if (cause.reason === "missing")
				message = "Tesseract is missing on the server. Install it to use OCR.";
			else if (cause.reason === "timeout")
				message = "OCR timed out. Try lower-resolution pages.";
			else if (
				/error opening data file|failed loading language|couldn't load any languages/i.test(
					cause.stderr,
				)
			)
				message =
					"The configured OCR language pack is unavailable. Install it or select another OCR language.";
		}
		super(message, { cause });
	}
}

async function recognize(
	bytes: Uint8Array,
	format: "txt" | "pdf",
	language?: string,
) {
	try {
		return await runPageTool("tesseract", bytes, [
			"stdin",
			"stdout",
			"-l",
			language || process.env.SCAPE_OCR_LANGUAGE || "eng",
			...(format === "pdf" ? ["pdf"] : []),
		]);
	} catch (error) {
		throw new OcrError(error);
	}
}
