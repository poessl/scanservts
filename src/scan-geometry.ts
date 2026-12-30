import type { ScannerOption, ScanRequest } from "./scanner.js";

const geometryIds = ["-l", "-t", "-x", "-y"] as const;
export type GeometryId = (typeof geometryIds)[number];
export type GeometryOption = Extract<ScannerOption, { kind: "number" }> & {
	id: GeometryId;
};
export type ScanValues = ScanRequest["options"];

export function isGeometryOption(
	option: ScannerOption,
): option is GeometryOption {
	return option.kind === "number" && geometryIds.some((id) => id === option.id);
}

export function resolutionDpi(values: ScanValues) {
	const value = Number(values["--resolution"] ?? values.resolution);
	return Number.isFinite(value) && value > 0 ? value : undefined;
}

export function pixelsFromMillimeters(mm: number, dpi: number) {
	return Math.round((mm * dpi) / 25.4);
}

export function millimetersFromPixels(px: number, dpi: number) {
	return (px * 25.4) / dpi;
}

export function geometryValue(values: ScanValues, field: GeometryOption) {
	const value = values[field.id];
	return typeof value === "number" ? value : field.default;
}

function clamp(value: number, minimum: number, maximum: number) {
	return Math.max(minimum, Math.min(maximum, value));
}

function extent(
	fields: GeometryOption[],
	values: ScanValues,
	field: GeometryOption,
) {
	const originId =
		field.id === "-x" ? "-l" : field.id === "-y" ? "-t" : undefined;
	const origin = fields.find((other) => other.id === originId);
	return origin
		? Math.max(
				field.min,
				field.max - Math.max(0, geometryValue(values, origin) - origin.min),
			)
		: field.max;
}

export function updateGeometry(
	fields: GeometryOption[],
	values: ScanValues,
	field: GeometryOption,
	amount: number,
	ratio?: number,
): ScanValues {
	if (!Number.isFinite(amount)) return values;
	if (field.id === "-l" || field.id === "-t") {
		const next = { ...values, [field.id]: clamp(amount, field.min, field.max) };
		const dimension = fields.find(
			(candidate) => candidate.id === (field.id === "-l" ? "-x" : "-y"),
		);
		return dimension
			? updateGeometry(
					fields,
					next,
					dimension,
					geometryValue(values, dimension),
					ratio,
				)
			: next;
	}
	const maximum = extent(fields, values, field);
	const partner = fields.find(
		(other) => other.id === (field.id === "-x" ? "-y" : "-x"),
	);
	if (!partner || !ratio || !Number.isFinite(ratio))
		return { ...values, [field.id]: clamp(amount, field.min, maximum) };
	const multiplier = field.id === "-x" ? 1 / ratio : ratio;
	const lower = Math.max(field.min, partner.min / multiplier);
	const upper = Math.min(maximum, extent(fields, values, partner) / multiplier);
	if (upper < lower)
		return { ...values, [field.id]: clamp(amount, field.min, maximum) };
	const adjusted = clamp(amount, lower, upper);
	return {
		...values,
		[field.id]: adjusted,
		[partner.id]: clamp(
			adjusted * multiplier,
			partner.min,
			extent(fields, values, partner),
		),
	};
}

export function fitPaper(
	fields: GeometryOption[],
	values: ScanValues,
	paper: { width: number; height: number },
) {
	const width = fields.find((field) => field.id === "-x");
	const height = fields.find((field) => field.id === "-y");
	if (!width || !height) return values;
	const origins = fields.filter(
		(field) => field.id === "-l" || field.id === "-t",
	);
	const centered = {
		...values,
		...Object.fromEntries(origins.map(({ id, min }) => [id, min])),
	};
	return updateGeometry(
		fields,
		centered,
		width,
		paper.width,
		paper.width / paper.height,
	);
}
