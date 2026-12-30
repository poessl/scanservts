import { readFile } from "node:fs/promises";
import { expect, test } from "@rstest/core";
import { unzipSync, zipSync } from "fflate";
import {
	PDFArray,
	PDFDocument,
	PDFName,
	type PDFPage,
	PDFRawStream,
} from "pdf-lib";
import { detectDocumentCrop } from "../src/document-crop.js";
import { importDocument, renderTiffPreview } from "../src/document-import.js";
import { exportPages } from "../src/export.js";
import { fakePageCapture } from "../src/fake-scanner.js";
import { magick, renderPage } from "../src/page-edit.js";
import {
	type CropCorners,
	defaultEdit,
	pageEditSchema,
	pageFilterIds,
} from "../src/page-edit-types.js";

async function samplePage() {
	const { value } = await fakePageCapture
		.capture(
			{ scannerId: "fake", sourceId: "flatbed", mode: "single", options: {} },
			new AbortController().signal,
		)
		[Symbol.asyncIterator]()
		.next();
	if (!value) throw new Error("Missing test page");
	return value;
}

function dimensions(bytes: Uint8Array) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return [view.getUint32(16), view.getUint32(20)];
}

test("rotation, mirroring and crop keep output geometry and preserve the original", async () => {
	const original = await samplePage();
	const edited = await renderPage(original, {
		...defaultEdit,
		angle: 90,
		mirror: true,
		flip: true,
		crop: { x: 0.1, y: 0.25, width: 0.5, height: 0.5 },
	});
	expect(dimensions(original.bytes)).toEqual([120, 170]);
	expect(dimensions(edited.bytes)).toEqual([85, 60]);

	const exportedPdf = await exportPages([edited, original], "pdf");
	expect(exportedPdf.name).toMatch(/^scan-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.pdf$/);
	const pdf = await PDFDocument.load(exportedPdf.bytes);
	expect(pdf.getPages().map((page) => page.getSize())).toEqual([
		{ width: 85, height: 60 },
		{ width: 120, height: 170 },
	]);

	const archive = unzipSync(
		(await exportPages([edited, original], "png")).bytes,
	);
	expect(Object.keys(archive)).toEqual(["page-1.png", "page-2.png"]);
	expect(archive["page-1.png"]).toEqual(new Uint8Array(edited.bytes));
	expect(archive["page-2.png"]).toEqual(new Uint8Array(original.bytes));
	expect((await exportPages([edited], "png")).name).toMatch(
		/^scan-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.png$/,
	);
});

test("perspective crop rectifies a trapezoid and rejects crossed corners", async () => {
	const original = await samplePage();
	const bytes = await magick(original.bytes, [
		"-fill",
		"black",
		"-colorize",
		"100",
		"-fill",
		"white",
		"-draw",
		"polygon 24,20 96,20 108,145 12,145",
		"png:-",
	]);
	const perspective: CropCorners = [
		{ x: 24 / 120, y: 20 / 170 },
		{ x: 96 / 120, y: 20 / 170 },
		{ x: 108 / 120, y: 145 / 170 },
		{ x: 12 / 120, y: 145 / 170 },
	];
	const edit = pageEditSchema.parse({ ...defaultEdit, perspective });
	const corrected = await renderPage({ ...original, bytes }, edit);
	expect(dimensions(corrected.bytes)).toEqual([96, 126]);

	const pixels = await magick(corrected.bytes, ["-depth", "8", "gray:-"]);
	for (const [x, y] of [
		[3, 5],
		[92, 5],
		[3, 120],
		[92, 120],
	])
		expect(pixels[y * 96 + x]).toBeGreaterThan(240);

	expect(
		pageEditSchema.safeParse({
			...edit,
			perspective: [
				perspective[0],
				perspective[2],
				perspective[1],
				perspective[3],
			],
		}).success,
	).toBe(false);
});

test("automatic deskew and manual fine-angle rotation can be combined", async () => {
	const original = await samplePage();
	const skewed = await renderPage(original, { ...defaultEdit, angle: 8 });
	const corrected = await renderPage(skewed, {
		...defaultEdit,
		deskew: true,
		angle: -0.5,
	});
	expect(dimensions(skewed.bytes)[0]).toBeGreaterThan(120);
	expect(dimensions(corrected.bytes).every((side) => side > 0)).toBe(true);
	expect(new Uint8Array(corrected.bytes)).not.toEqual(
		new Uint8Array(skewed.bytes),
	);
});

test("JPEG and TIFF export emit the selected format and ordered archive entries", async () => {
	const page = await samplePage();
	const jpeg = await exportPages([page], "jpeg");
	expect(jpeg.name).toMatch(/^scan-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.jpg$/);
	expect([...jpeg.bytes.slice(0, 3)]).toEqual([255, 216, 255]);
	const tiff = await exportPages([page, page], "tiff");
	expect(tiff.name).toMatch(/^scan-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.zip$/);
	const images = unzipSync(tiff.bytes);
	expect(Object.keys(images)).toEqual(["page-1.tif", "page-2.tif"]);
	expect(["49492a00", "4d4d002a"]).toContain(
		Buffer.from(images["page-1.tif"].slice(0, 4)).toString("hex"),
	);
});

test("OCR text and searchable PDF preserve each page", async () => {
	const page = {
		bytes: await readFile(new URL("./fixtures/ocr.png", import.meta.url)),
		contentType: "image/png" as const,
	};
	const text = await exportPages([page, page], "txt");
	expect(text.name).toMatch(/^scan-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.txt$/);
	expect(new TextDecoder().decode(text.bytes)).toBe(
		"SCAN 1234\n\f\nSCAN 1234\n",
	);
	const source = (await exportPages([page, page], "pdf", { searchable: true }))
		.bytes;
	const pdf = await PDFDocument.load(source);
	expect(pdf.getPageCount()).toBe(2);

	const imported = await importDocument(Buffer.from(source));
	const reordered = await exportPages(imported.toReversed(), "pdf");
	const restored = await PDFDocument.load(reordered.bytes);
	expect(restored.getPageCount()).toBe(2);
	for (const [index, pdfPage] of restored.getPages().entries()) {
		const originalPage = pdf.getPage(1 - index);
		const streams = (entry: PDFPage) => {
			const content = entry.node.Contents();
			return (content instanceof PDFArray ? content.asArray() : [content]).map(
				(ref) => entry.doc.context.lookup(ref, PDFRawStream).getContents(),
			);
		};
		expect(streams(pdfPage)).toEqual(streams(originalPage));
		expect(
			pdfPage.node.Resources()?.get(PDFName.of("Font"))?.toString(),
		).toBeTruthy();
	}
});

test("original-size PDF uses scan density with and without OCR", async () => {
	const source = await readFile(new URL("./fixtures/ocr.png", import.meta.url));
	const bytes = await magick(source, [
		"-units",
		"PixelsPerInch",
		"-density",
		"300",
		"png:-",
	]);
	const png = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (const searchable of [false, true]) {
		const result = await exportPages(
			[{ bytes, contentType: "image/png" }],
			"pdf",
			{ searchable },
		);
		const { width, height } = (await PDFDocument.load(result.bytes))
			.getPage(0)
			.getSize();
		expect(width).toBeCloseTo((png.getUint32(16) * 72) / 300, 2);
		expect(height).toBeCloseTo((png.getUint32(20) * 72) / 300, 2);
	}
});

test("imported PDF pages can surround a scanned page in an ordered export", async () => {
	const source = await readFile(
		new URL("./fixtures/two-pages.pdf", import.meta.url),
	);
	const [first, second] = await importDocument(source);
	const scanned = await samplePage();
	const pdf = await PDFDocument.load(
		(await exportPages([first, scanned, second], "pdf")).bytes,
	);
	const original = await PDFDocument.load(source);
	for (const [exportedIndex, originalIndex] of [
		[0, 0],
		[2, 1],
	]) {
		const actual = pdf.getPage(exportedIndex).getSize();
		const expected = original.getPage(originalIndex).getSize();
		expect(actual.width).toBeCloseTo(expected.width, 2);
		expect(actual.height).toBeCloseTo(expected.height, 2);
	}
	expect(pdf.getPage(1).getSize()).toEqual({ width: 120, height: 170 });
});

test("PDF paper size fits portrait and landscape, including searchable pages", async () => {
	const page = await samplePage();
	const landscape = await renderPage(page, { ...defaultEdit, angle: 90 });
	const a4 = await PDFDocument.load(
		(
			await exportPages([page, landscape], "pdf", {
				paper: "a4",
				compact: true,
			})
		).bytes,
	);
	expect(a4.getPages().map((entry) => entry.getSize())).toEqual([
		{ width: 595.28, height: 841.89 },
		{ width: 841.89, height: 595.28 },
	]);
	const ocrPage = {
		bytes: await readFile(new URL("./fixtures/ocr.png", import.meta.url)),
		contentType: "image/png" as const,
	};
	const letter = await PDFDocument.load(
		(await exportPages([ocrPage], "pdf", { paper: "letter", searchable: true }))
			.bytes,
	);
	expect(letter.getPage(0).getSize()).toEqual({ width: 792, height: 612 });
	expect(
		letter.getPage(0).node.Resources()?.get(PDFName.of("Font")),
	).toBeDefined();
});

test("every page filter preserves geometry and threshold reduces a grayscale fixture to two colors", async () => {
	const page = {
		bytes: await readFile(new URL("./fixtures/ocr.png", import.meta.url)),
		contentType: "image/png" as const,
	};
	expect(
		Number((await magick(page.bytes, ["-format", "%k", "info:-"])).toString()),
	).toBeGreaterThan(2);
	for (const filter of pageFilterIds) {
		const edited = await renderPage(page, { ...defaultEdit, filter });
		expect(dimensions(edited.bytes)).toEqual(dimensions(page.bytes));
		if (filter === "threshold") {
			const file = await exportPages([edited], "png");
			expect(
				(await magick(file.bytes, ["-format", "%k", "info:-"])).toString(),
			).toBe("2");
		}
	}
});

test("automatic crop finds paper against a contrasting bed and rejects a page without a clear perimeter", async () => {
	const page = {
		bytes: await readFile(new URL("./fixtures/auto-crop.png", import.meta.url)),
		contentType: "image/png" as const,
	};
	const crop = await detectDocumentCrop(page, defaultEdit);
	expect(crop).toBeDefined();
	if (!crop) throw new Error("Missing crop proposal");
	expect(crop.x).toBeCloseTo(55 / 320, 1);
	expect(crop.y).toBeCloseTo(42 / 400, 1);
	const cropped = await renderPage(page, { ...defaultEdit, crop });
	const [width, height] = dimensions(cropped.bytes);
	expect(width).toBeGreaterThanOrEqual(212);
	expect(width).toBeLessThan(230);
	expect(height).toBeGreaterThanOrEqual(310);
	expect(height).toBeLessThan(333);
	expect(
		await detectDocumentCrop(await samplePage(), defaultEdit),
	).toBeUndefined();
});

test("an image ZIP reopens in natural page order and ignores non-images", async () => {
	const first = await samplePage();
	const second = await renderPage(first, { ...defaultEdit, angle: 90 });
	const zip = zipSync({
		"page-10.png": second.bytes,
		"notes.txt": new Uint8Array([0]),
		"page-2.png": first.bytes,
	});
	const pages = await importDocument(Buffer.from(zip));
	expect(pages.map((page) => dimensions(page.bytes))).toEqual([
		[120, 170],
		[170, 120],
	]);
	const reexported = await exportPages(pages, "png");
	expect(Object.keys(unzipSync(reexported.bytes))).toEqual([
		"page-1.png",
		"page-2.png",
	]);
});

test("Ledger and DIN landscape presets retain their landscape paper orientation", async () => {
	const page = await samplePage();
	const ledger = await PDFDocument.load(
		(await exportPages([page], "pdf", { paper: "ledger" })).bytes,
	);
	expect(ledger.getPage(0).getSize()).toEqual({ width: 1224, height: 792 });
	const din = await PDFDocument.load(
		(await exportPages([page], "pdf", { paper: "a6-landscape" })).bytes,
	);
	expect(din.getPage(0).getSize()).toEqual({ width: 419.53, height: 297.64 });
});

test("multipage TIFF imports and previews frames in order", async () => {
	const file = await readFile(
		new URL("./fixtures/two-frames.tiff", import.meta.url),
	);
	const pages = await importDocument(file);
	expect(pages.map((page) => dimensions(page.bytes))).toEqual([
		[40, 20],
		[20, 40],
	]);
	const preview = await renderTiffPreview(file, 2);
	expect(preview.pageCount).toBe(2);
	expect(dimensions(preview.bytes)).toEqual([20, 40]);
	await expect(renderTiffPreview(file, 3)).rejects.toThrow(
		"Preview page not found.",
	);
});

test("JPEG quality presets also work with searchable PDF output", async () => {
	const page = {
		bytes: await readFile(new URL("./fixtures/ocr.png", import.meta.url)),
		contentType: "image/png" as const,
	};
	const high = await exportPages([page], "jpeg", { jpegQuality: "high" });
	const low = await exportPages([page], "jpeg", { jpegQuality: "low" });
	expect(low.bytes.length).toBeLessThan(high.bytes.length);
	const pdf = await PDFDocument.load(
		(await exportPages([page], "pdf", { jpegQuality: "low", searchable: true }))
			.bytes,
	);
	expect(pdf.getPageCount()).toBe(1);
	expect(
		pdf.getPage(0).node.Resources()?.get(PDFName.of("Font")),
	).toBeDefined();
});
