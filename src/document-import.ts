import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { unzipSync } from "fflate";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { runPageTool } from "./page-tool.js";
import type { CapturedPage } from "./scanner.js";

const exec = promisify(execFile);
const pngSignature = "89504e470d0a1a0a";
export const importByteLimit = 32 * 1024 * 1024;

export type ImportedPage = CapturedPage & {
	pdf?: { bytes: Uint8Array; index: number; rotation?: number };
};

function png(bytes: Uint8Array): CapturedPage {
	if (Buffer.from(bytes.subarray(0, 8)).toString("hex") !== pngSignature)
		throw new Error("Invalid rendered page");
	return { bytes, contentType: "image/png" };
}

export async function renderPdfPages(
	bytes: Buffer,
	previewPage?: number,
	previewSize = 800,
) {
	const directory = await mkdtemp(join(tmpdir(), "scanservts-import-"));
	try {
		const file = join(directory, "input.pdf");
		await writeFile(file, bytes, { mode: 0o600 });
		const pdf = await PDFDocument.load(new Uint8Array(bytes), {
			ignoreEncryption: true,
		}).catch(() => undefined);
		const acro = pdf?.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
		const pageCount = pdf?.getPageCount();
		if (
			previewPage !== undefined &&
			pageCount !== undefined &&
			previewPage > pageCount
		)
			throw new RangeError("Page not found.");
		await exec(
			"pdftoppm",
			[
				"-png",
				"-scale-to",
				previewPage !== undefined ? String(previewSize) : "2400",
				"-f",
				String(previewPage ?? 1),
				"-l",
				String(previewPage ?? 101),
				file,
				join(directory, "page"),
			],
			{
				timeout: 45_000,
				maxBuffer: 1024 * 1024,
			},
		);
		const names = (await readdir(directory))
			.filter((name) => /^page-\d+\.png$/.test(name))
			.sort((a, b) => Number(a.slice(5, -4)) - Number(b.slice(5, -4)));
		if (!names.length || names.length > 100)
			throw new Error("PDF must contain between 1 and 100 pages");
		const pages: ImportedPage[] = [];
		const preserve =
			previewPage === undefined && pdf && !pdf.isEncrypted && !acro;
		for (const [index, name] of names.entries()) {
			const image = png(await readFile(join(directory, name)));
			pages.push(preserve ? { ...image, pdf: { bytes, index } } : image);
		}
		return { pages, pageCount };
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

export async function importDocument(bytes: Buffer): Promise<ImportedPage[]> {
	if (bytes.subarray(0, 5).toString() === "%PDF-") {
		return (await renderPdfPages(bytes)).pages;
	}
	if (bytes.subarray(0, 4).toString("hex") === "504b0304") {
		let decodedSize = 0;
		let count = 0;
		const entries = unzipSync(bytes, {
			filter({ name, originalSize }) {
				if (
					!/\.(?:png|jpe?g|tiff?)$/i.test(name) ||
					name.startsWith("__MACOSX/")
				)
					return false;
				decodedSize += originalSize;
				if (++count > 100 || decodedSize > 96 * 1024 * 1024)
					throw new Error("Image ZIP exceeds import limits.");
				return true;
			},
		});
		const names = Object.keys(entries).sort((a, b) =>
			a.localeCompare(b, "en", { numeric: true }),
		);
		if (!names.length)
			throw new Error("Image ZIP contains no supported pages.");
		const pages: CapturedPage[] = [];
		for (const name of names) {
			pages.push(...(await importRaster(Buffer.from(entries[name]))));
			if (pages.length > 100) throw new Error("Image ZIP exceeds 100 pages.");
		}
		return pages;
	}
	return importRaster(bytes);
}

function isTiff(bytes: Uint8Array) {
	return /^(49492a00|4d4d002a|49492b00|4d4d002b)/.test(
		Buffer.from(bytes.subarray(0, 4)).toString("hex"),
	);
}

async function tiffFrameCount(bytes: Uint8Array) {
	const list = await runPageTool("magick", bytes, [
		"-ping",
		"-limit",
		"list-length",
		"101",
		"tiff:-",
		"-format",
		"%n\n",
		"info:-",
	]);
	const count = Number(list.toString("utf8").split("\n")[0]);
	if (!Number.isInteger(count) || count < 1 || count > 100)
		throw new Error("TIFF must contain between 1 and 100 frames.");
	return count;
}

export async function renderTiffPreview(
	bytes: Uint8Array,
	page: number,
	size = 800,
) {
	const pageCount = await tiffFrameCount(bytes);
	if (page > pageCount) throw new RangeError("Preview page not found.");
	return { pageCount, bytes: (await importImage(bytes, page - 1, size)).bytes };
}

async function importRaster(bytes: Uint8Array) {
	const count = isTiff(bytes) ? await tiffFrameCount(bytes) : 1;
	const pages: CapturedPage[] = [];
	for (let index = 0; index < count; index++)
		pages.push(await importImage(bytes, index));
	return pages;
}

async function importImage(
	bytes: Uint8Array,
	index = 0,
	maxSide = 6000,
): Promise<CapturedPage> {
	const header = Buffer.from(bytes.subarray(0, 8)).toString("hex");
	const inputFormat =
		header === pngSignature
			? "png"
			: header.startsWith("ffd8ff")
				? "jpeg"
				: isTiff(bytes)
					? "tiff"
					: undefined;
	if (!inputFormat) throw new Error("Unsupported image format");
	const rendered = await runPageTool("magick", bytes, [
		"-limit",
		"thread",
		"2",
		"-limit",
		"memory",
		"256MiB",
		"-limit",
		"disk",
		"512MiB",
		`${inputFormat}:-[${index}]`,
		"-auto-orient",
		"-resize",
		`${maxSide}x${maxSide}>`,
		"png:-",
	]);
	return png(rendered);
}
