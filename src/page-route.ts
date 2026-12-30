import {
	type Pipeline,
	pipelineSchema,
	type SavedWorkflow,
} from "./processing-contracts.js";

export const paneHashes = {
	scan: "#/scan",
	files: "#/library/files",
	projects: "#/library/projects",
	workflows: "#/processing/workflows",
	steps: "#/processing/steps",
} as const;

export type PaneRoute = keyof typeof paneHashes;
export type UpdateParams = (update: (params: URLSearchParams) => void) => void;

export function readPaneRoute(hash: string): {
	page: PaneRoute;
	params: URLSearchParams;
} {
	const query = hash.indexOf("?");
	const path = query === -1 ? hash : hash.slice(0, query);
	const page =
		(Object.keys(paneHashes) as PaneRoute[]).find(
			(key) => paneHashes[key] === path,
		) ??
		(path === "#/library"
			? "files"
			: path === "#/processing"
				? "workflows"
				: "scan");
	const params = new URLSearchParams(query === -1 ? "" : hash.slice(query + 1));
	if (page === "scan") params.delete("scanOnTab");
	return { page, params };
}

export function paneHash(page: PaneRoute, params?: URLSearchParams) {
	const query = params?.toString();
	return query ? `${paneHashes[page]}?${query}` : paneHashes[page];
}

export function setParam(params: URLSearchParams, key: string, value?: string) {
	if (value) params.set(key, value);
	else params.delete(key);
}

export function setAppParam(key: string, value: string) {
	const url = new URL(window.location.href);
	url.searchParams.set(key, value);
	window.history.replaceState(window.history.state, "", url);
}

const invalidJson = Symbol("invalid JSON");

function readJson(value: string): unknown {
	try {
		return JSON.parse(value);
	} catch {
		return invalidJson;
	}
}

function overlay(params: URLSearchParams, prefix: string, base: object) {
	return {
		...base,
		...Object.fromEntries(
			[...params]
				.filter(([key]) => key.startsWith(prefix) && key.length > prefix.length)
				.map(([key, value]) => [key.slice(prefix.length), readJson(value)]),
		),
	};
}

export function readExportPipeline(
	params: URLSearchParams,
	defaults: Pipeline,
	saved?: SavedWorkflow,
): Pipeline | undefined {
	if (params.has("workflow") && !saved) return undefined;
	const base = saved?.pipeline ?? defaults;
	const customSteps = params.getAll("step");
	if (saved && (customSteps.length || params.has("destination")))
		return undefined;
	const steps = customSteps.length
		? customSteps.map((id) => ({ id, settings: {} }))
		: base.steps;
	if (
		[...params.keys()].some((key) => {
			const match = /^step\.([1-9]\d*)\.(.+)$/.exec(key);
			return (
				key.startsWith("step.") && (!match || Number(match[1]) > steps.length)
			);
		})
	)
		return undefined;
	const result = pipelineSchema.safeParse({
		format: params.get("format") ?? base.format,
		options: overlay(params, "format.", base.options),
		steps: steps.map(({ id, settings }, index) => ({
			id,
			settings: overlay(params, `step.${index + 1}.`, settings),
		})),
		destination: {
			id: params.get("destination") ?? base.destination.id,
			settings: overlay(params, "destination.", base.destination.settings),
		},
	});
	return result.success ? result.data : undefined;
}

function exportKey(key: string) {
	return (
		["workflow", "format", "step", "destination"].includes(key) ||
		["format.", "step.", "destination."].some((prefix) =>
			key.startsWith(prefix),
		)
	);
}

export function hasExportConfiguration(params: URLSearchParams) {
	return [...params.keys()].some(exportKey);
}

export function selectExportWorkflow(params: URLSearchParams, id?: string) {
	for (const key of new Set(params.keys())) {
		if (exportKey(key)) params.delete(key);
	}
	setParam(params, "workflow", id);
}

function writeOverrides(
	params: URLSearchParams,
	prefix: string,
	values: Record<string, unknown>,
	base: Record<string, unknown> = {},
) {
	for (const [key, value] of Object.entries(values)) {
		const encoded = JSON.stringify(value);
		if (encoded !== undefined && encoded !== JSON.stringify(base[key]))
			params.set(prefix + key, encoded);
	}
}

function canOverlay(
	values: Record<string, unknown>,
	base: Record<string, unknown>,
) {
	return Object.keys(base).every(
		(key) => base[key] === undefined || values[key] !== undefined,
	);
}

export function writeExportPipeline(
	params: URLSearchParams,
	pipeline: Pipeline,
	saved?: SavedWorkflow,
) {
	const base = saved?.pipeline;
	const override =
		base &&
		pipeline.destination.id === base.destination.id &&
		canOverlay(pipeline.destination.settings, base.destination.settings) &&
		canOverlay(pipeline.options, base.options) &&
		pipeline.steps.length === base.steps.length &&
		pipeline.steps.every(
			({ id, settings }, index) =>
				id === base.steps[index].id &&
				canOverlay(settings, base.steps[index].settings),
		);
	selectExportWorkflow(params, override ? saved?.id : undefined);
	if (!override || pipeline.format !== base.format)
		params.set("format", pipeline.format);
	writeOverrides(
		params,
		"format.",
		pipeline.options,
		override ? base.options : undefined,
	);
	for (const [index, step] of pipeline.steps.entries()) {
		if (!override) params.append("step", step.id);
		writeOverrides(
			params,
			`step.${index + 1}.`,
			step.settings,
			override ? base.steps[index].settings : undefined,
		);
	}
	if (!override) params.set("destination", pipeline.destination.id);
	writeOverrides(
		params,
		"destination.",
		pipeline.destination.settings,
		override ? base.destination.settings : undefined,
	);
}
