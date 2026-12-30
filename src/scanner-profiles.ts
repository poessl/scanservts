import { z } from "zod";
import {
	geometryValue,
	isGeometryOption,
	type ScanValues,
	updateGeometry,
} from "./scan-geometry.js";
import type { ScannerOption } from "./scanner.js";

const profilesSchema = z.array(
	z.strictObject({
		scannerId: z.string().min(1).optional(),
		sourceId: z.string().min(1).optional(),
		maxWidth: z.number().positive().optional(),
		maxHeight: z.number().positive().optional(),
		defaults: z
			.record(z.string(), z.union([z.boolean(), z.number(), z.string()]))
			.optional(),
	}),
);

export type ScannerProfiles = z.infer<typeof profilesSchema>;

export function readScannerProfiles(value?: string): ScannerProfiles {
	return value ? profilesSchema.parse(JSON.parse(value)) : [];
}

export function acceptsOption(
	option: ScannerOption | undefined,
	value: unknown,
) {
	if (option?.kind === "boolean") return typeof value === "boolean";
	if (option?.kind === "choice")
		return typeof value === "string" && option.values.includes(value);
	return (
		option?.kind === "number" &&
		typeof value === "number" &&
		value >= option.min &&
		value <= option.max
	);
}

export function readPreviewDpi(value?: string) {
	return value === undefined
		? 100
		: z.coerce.number().int().positive().parse(value);
}

export function applyPreviewResolution(
	options: ScannerOption[],
	values: ScanValues,
	targetDpi: number,
) {
	const resolution = options.find(
		(option) => option.id === "--resolution" || option.id === "resolution",
	);
	if (!resolution || resolution.kind === "boolean") return;
	const selected = Number(values[resolution.id] ?? resolution.default);
	if (!Number.isFinite(selected) || selected <= targetDpi) return;
	if (resolution.kind === "choice") {
		const lower = resolution.values
			.filter((value) => Number(value) > 0 && Number(value) <= selected)
			.sort(
				(a, b) =>
					Math.abs(Number(a) - targetDpi) - Math.abs(Number(b) - targetDpi),
			);
		if (lower[0]) values[resolution.id] = lower[0];
	} else if (resolution.step > 0 && resolution.min < selected) {
		const target = Math.max(
			resolution.min,
			Math.min(targetDpi, resolution.max),
		);
		const steps = Math.floor((target - resolution.min) / resolution.step);
		values[resolution.id] = Number(
			(resolution.min + steps * resolution.step).toPrecision(12),
		);
	}
}

export function configureScannerOptions(
	reported: ScannerOption[],
	profiles: ScannerProfiles,
	scannerId: string,
	sourceId?: string,
) {
	const match = profiles.filter(
		(profile) =>
			(!profile.scannerId || profile.scannerId === scannerId) &&
			(!profile.sourceId || profile.sourceId === sourceId),
	);
	if (!match.length) return { options: reported, defaults: {} as ScanValues };
	const defaults = Object.assign(
		Object.create(null) as ScanValues,
		...match.map((profile) => profile.defaults ?? {}),
	);
	const options = reported.map((option): ScannerOption => {
		let current = option;
		if (isGeometryOption(option)) {
			const horizontal = option.id === "-x" || option.id === "-l";
			const dimension = reported.find(
				(field) =>
					field.kind === "number" && field.id === (horizontal ? "-x" : "-y"),
			);
			const limit = Math.min(
				dimension?.kind === "number" ? dimension.max : Infinity,
				...match.map(
					(profile) =>
						(horizontal ? profile.maxWidth : profile.maxHeight) ?? Infinity,
				),
			);
			if (Number.isFinite(limit) && option.id === (horizontal ? "-x" : "-y")) {
				const max = Math.min(option.max, Math.max(option.min, limit));
				current = { ...option, max, default: Math.min(option.default, max) };
				if (max < option.max && !Object.hasOwn(defaults, option.id))
					defaults[option.id] = current.default;
			} else if (Number.isFinite(limit) && dimension?.kind === "number") {
				const max = Math.max(
					option.min,
					Math.min(option.max, option.min + limit - dimension.min),
				);
				current = { ...option, max, default: Math.min(option.default, max) };
			}
		}
		const value = Object.hasOwn(defaults, option.id)
			? defaults[option.id]
			: undefined;
		if (current.kind === "number" && typeof value === "number") {
			return {
				...current,
				default: Math.min(current.max, Math.max(current.min, value)),
			};
		}
		if (current.kind === "boolean" && typeof value === "boolean")
			return { ...current, default: value };
		if (
			current.kind === "choice" &&
			typeof value === "string" &&
			current.values.includes(value)
		)
			return { ...current, default: value };
		return current;
	});
	const selectedDefaults: ScanValues = Object.fromEntries(
		options
			.filter(({ id }) => Object.hasOwn(defaults, id))
			.map((option) => [option.id, option.default]),
	);
	const fields = options.filter(isGeometryOption);
	let normalized = selectedDefaults;
	for (const dimension of fields.filter(
		({ id }) => id === "-x" || id === "-y",
	)) {
		const value = geometryValue(normalized, dimension);
		const result = updateGeometry(fields, normalized, dimension, value);
		if (result[dimension.id] !== value) normalized = result;
	}
	return {
		options: options.map((option) =>
			option.kind === "number" && typeof normalized[option.id] === "number"
				? { ...option, default: Number(normalized[option.id]) }
				: option,
		),
		defaults: normalized,
	};
}

export function fitsScanArea(options: ScannerOption[], values: ScanValues) {
	const geometry = options.filter(isGeometryOption);
	return (
		[
			["-l", "-x"],
			["-t", "-y"],
		] as const
	).every(([offsetId, sizeId]) => {
		const offset = geometry.find((option) => option.id === offsetId);
		const size = geometry.find((option) => option.id === sizeId);
		return (
			!offset ||
			!size ||
			geometryValue(values, offset) -
				offset.min +
				geometryValue(values, size) <=
				size.max + 0.00001
		);
	});
}
