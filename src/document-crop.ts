import { magick, renderPage } from "./page-edit.js";
import type { PageEdit } from "./page-edit-types.js";
import type { CapturedPage } from "./scanner.js";

type Crop = NonNullable<PageEdit["crop"]>;

export async function detectDocumentCrop(
	page: CapturedPage,
	edit: PageEdit,
	passes = 1,
) {
	const raster = await renderPage(page, {
		...edit,
		crop: undefined,
		filter: undefined,
	});
	const candidates: Crop[] = [];
	for (const side of [256, 192, 320].slice(0, passes)) {
		const grayscale = await magick(raster.bytes, [
			"-background",
			"white",
			"-alpha",
			"remove",
			"-resize",
			`${side}x${side}!`,
			"-colorspace",
			"Gray",
			"-depth",
			"8",
			"gray:-",
		]);
		if (grayscale.length !== side * side)
			throw new Error("Unexpected preview size.");
		const crop = findBoundary(grayscale, side);
		if (crop) candidates.push(crop);
	}
	const required = Math.floor(passes / 2) + 1;
	for (const candidate of candidates) {
		const nearby = candidates.filter(
			(other) =>
				Math.max(
					Math.abs(candidate.x - other.x),
					Math.abs(candidate.y - other.y),
					Math.abs(candidate.x + candidate.width - other.x - other.width),
					Math.abs(candidate.y + candidate.height - other.y - other.height),
				) <= 0.035,
		);
		if (nearby.length < required) continue;
		const x = Math.min(...nearby.map((crop) => crop.x));
		const y = Math.min(...nearby.map((crop) => crop.y));
		return {
			x,
			y,
			width: Math.max(...nearby.map((crop) => crop.x + crop.width)) - x,
			height: Math.max(...nearby.map((crop) => crop.y + crop.height)) - y,
		};
	}
}

function findBoundary(gray: Uint8Array, side: number) {
	const edge: number[] = [];
	for (let i = 0; i < side; i++) {
		edge.push(
			gray[i],
			gray[(side - 1) * side + i],
			gray[i * side],
			gray[i * side + side - 1],
		);
	}
	edge.sort((a, b) => a - b);
	const background = edge[edge.length >> 1];
	const threshold = Math.max(
		24,
		edge[Math.floor(edge.length * 0.9)] -
			edge[Math.floor(edge.length * 0.1)] +
			10,
	);
	const queue = new Uint32Array(gray.length);
	const visited = new Uint8Array(gray.length);
	let largest = 0;
	let crop: PageEdit["crop"];

	for (let y = 2; y < side - 2; y++) {
		for (let x = 2; x < side - 2; x++) {
			const first = y * side + x;
			if (visited[first] || Math.abs(gray[first] - background) < threshold)
				continue;

			let tail = 1;
			queue[0] = first;
			visited[first] = 1;
			let left = x;
			let right = x;
			let top = y;
			let bottom = y;

			for (let head = 0; head < tail; head++) {
				const point = queue[head];
				const cx = point % side;
				const cy = Math.floor(point / side);
				left = Math.min(left, cx);
				right = Math.max(right, cx);
				top = Math.min(top, cy);
				bottom = Math.max(bottom, cy);
				for (const [nx, ny] of [
					[cx - 1, cy],
					[cx + 1, cy],
					[cx, cy - 1],
					[cx, cy + 1],
				]) {
					if (nx < 2 || nx >= side - 2 || ny < 2 || ny >= side - 2) continue;
					const index = ny * side + nx;
					if (visited[index] || Math.abs(gray[index] - background) < threshold)
						continue;
					visited[index] = 1;
					queue[tail++] = index;
				}
			}

			const area = (right - left + 1) * (bottom - top + 1);
			if (
				tail <= largest ||
				tail < gray.length * 0.12 ||
				tail / area < 0.7 ||
				left <= 2 ||
				top <= 2 ||
				right >= side - 3 ||
				bottom >= side - 3
			)
				continue;
			largest = tail;
			// Leave two sample pixels of clearance to avoid clipping a paper edge.
			crop = {
				x: (left - 2) / side,
				y: (top - 2) / side,
				width: (right - left + 5) / side,
				height: (bottom - top + 5) / side,
			};
		}
	}
	return crop;
}
