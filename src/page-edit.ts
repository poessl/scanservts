import type { CropCorners, PageEdit } from "./page-edit-types.js";
import { runPageTool } from "./page-tool.js";
import type { CapturedPage } from "./scanner.js";

export function magick(input: Uint8Array, args: string[]) {
	return runPageTool("magick", input, [
		"-limit",
		"thread",
		"2",
		"png:-",
		...args,
	]);
}

// Document adjustments built from ImageMagick's standard operators.
const filterArgs: Record<NonNullable<PageEdit["filter"]>, string[]> = {
	none: [],
	"auto-contrast": ["-contrast-stretch", "0.5%x0.5%"],
	"auto-level": ["-auto-level"],
	threshold: ["-colorspace", "gray", "-threshold", "65%"],
	blur: ["-gaussian-blur", "0x0.65"],
	contrast: ["-brightness-contrast", "0x18"],
};

// Captured and transformed pages are PNG. The IHDR contains the raster dimensions.
function rasterSize(bytes: Uint8Array) {
	const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return { width: header.getUint32(16), height: header.getUint32(20) };
}

function rectifyPage(bytes: Uint8Array, corners: CropCorners) {
	const { width, height } = rasterSize(bytes);
	const [topLeft, topRight, bottomRight, bottomLeft] = corners.map(
		({ x, y }) => ({
			x: x * width,
			y: y * height,
		}),
	);
	const distance = (a: typeof topLeft, b: typeof topLeft) =>
		Math.hypot(a.x - b.x, a.y - b.y);
	const horizontal = Math.max(
		distance(topLeft, topRight),
		distance(bottomLeft, bottomRight),
	);
	const vertical = Math.max(
		distance(topLeft, bottomLeft),
		distance(topRight, bottomRight),
	);
	// A wide or tall source can otherwise produce a much larger output along its diagonal.
	const scale = Math.min(
		1,
		Math.sqrt((width * height) / (horizontal * vertical)),
	);
	const outputWidth = Math.max(1, Math.round(horizontal * scale));
	const outputHeight = Math.max(1, Math.round(vertical * scale));
	const targets = [
		[0, 0],
		[outputWidth, 0],
		[outputWidth, outputHeight],
		[0, outputHeight],
	];
	const coordinates = [topLeft, topRight, bottomRight, bottomLeft]
		.flatMap(({ x, y }, index) => [x, y, ...targets[index]])
		.join(" ");
	return magick(bytes, [
		"-virtual-pixel",
		"edge",
		"-define",
		`distort:viewport=${outputWidth}x${outputHeight}+0+0`,
		"-distort",
		"Perspective",
		coordinates,
		"+repage",
		"png:-",
	]);
}

export async function renderPage(
	page: CapturedPage,
	edit: PageEdit,
): Promise<CapturedPage> {
	const args = ["-background", "white"];
	if (edit.deskew) args.push("-deskew", "40%", "+repage");
	if (edit.angle) args.push("-rotate", String(edit.angle), "+repage");
	if (edit.mirror) args.push("-flop");
	if (edit.flip) args.push("-flip");
	let bytes =
		args.length === 2
			? page.bytes
			: await magick(page.bytes, [...args, "png:-"]);
	if (edit.perspective) bytes = await rectifyPage(bytes, edit.perspective);
	if (edit.crop) {
		const { width, height } = rasterSize(bytes);
		const x = Math.min(width - 1, Math.round(edit.crop.x * width));
		const y = Math.min(height - 1, Math.round(edit.crop.y * height));
		const right = Math.min(
			width,
			Math.round((edit.crop.x + edit.crop.width) * width),
		);
		const bottom = Math.min(
			height,
			Math.round((edit.crop.y + edit.crop.height) * height),
		);
		bytes = await magick(bytes, [
			"-crop",
			`${Math.max(1, right - x)}x${Math.max(1, bottom - y)}+${x}+${y}`,
			"+repage",
			"png:-",
		]);
	}
	const filter = filterArgs[edit.filter ?? "none"];
	if (filter.length) bytes = await magick(bytes, [...filter, "png:-"]);
	return { ...page, bytes };
}
