import {
	createAjv,
	defaultErrorTranslator,
	type ErrorTranslator,
	type JsonSchema,
} from "@jsonforms/core";
import { JsonForms } from "@jsonforms/react";
import { vanillaCells, vanillaRenderers } from "@jsonforms/vanilla-renderers";
import {
	ArrowDown,
	ArrowUp,
	CircleAlert,
	Plus,
	SlidersHorizontal,
	X,
} from "lucide-react";
import {
	useCallback,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	jpegQualities,
	paperPresets,
	preservesPdfPages,
} from "./export-format.js";
import { useText } from "./language.js";
import {
	acceptsOutput,
	type CatalogStep,
	type FileRule,
	formatOutput,
	type Pipeline,
	pipelineIssues,
	type Selection,
	serverSubfolderPattern,
} from "./processing-contracts.js";
import { Button, Disclosure } from "./ui.js";

const ajv = createAjv({ useDefaults: true });
const formats = {
	pdf: "PDF",
	png: "PNG",
	jpeg: "JPEG",
	tiff: "TIFF",
	txt: "OCR text",
} as const;
const fileLabels: Record<string, string> = {
	"application/pdf": "PDF",
	"application/zip": "ZIP",
	"image/png": "PNG",
	"image/jpeg": "JPEG",
	"image/tiff": "TIFF",
	"text/plain": "Text",
	"*": "Any type",
};

export function makeSelection(step: CatalogStep): Selection {
	const settings = {};
	ajv.validate(step.settingsSchema, settings);
	return { id: step.id, settings };
}

export function validSettings(pipeline: Pipeline, catalog: CatalogStep[]) {
	return [...pipeline.steps, pipeline.destination].every(({ id, settings }) => {
		const step = catalog.find((item) => item.id === id);
		return (
			step !== undefined &&
			ajv.validate(step.settingsSchema, structuredClone(settings))
		);
	});
}

export function StepSettings({
	schema,
	value,
	change,
	disabled,
}: {
	schema: JsonSchema;
	value: Selection["settings"];
	change: (settings: Selection["settings"]) => void;
	disabled?: boolean;
}) {
	const t = useText();
	const subfolderError = t(
		"Enter a subfolder like invoices/2026. Leave out the leading slash and any .. segments.",
	);
	const translateError = useCallback<ErrorTranslator>(
		(error, translate, uiSchema) =>
			error.keyword === "pattern" &&
			error.params.pattern === serverSubfolderPattern
				? subfolderError
				: defaultErrorTranslator(error, translate, uiSchema),
		[subfolderError],
	);
	const data = useMemo(() => structuredClone(value), [value]);
	return (
		<div className="step-settings">
			<JsonForms
				schema={schema}
				data={data}
				renderers={vanillaRenderers}
				cells={vanillaCells}
				ajv={ajv}
				i18n={{ translateError }}
				readonly={disabled}
				onChange={({ data }) => {
					if (JSON.stringify(value) !== JSON.stringify(data)) change(data);
				}}
			/>
		</div>
	);
}

export function FileTypes({
	rules,
	output,
	mismatch,
	previousOutputs,
}: {
	rules: FileRule[];
	output?: boolean;
	mismatch?: boolean;
	previousOutputs?: FileRule[];
}) {
	const t = useText();
	return (
		<div className="pipeline-types">
			<span>{t(output ? "Out" : "In")}</span>
			{rules.map((rule) => {
				const { type, min, max } = rule;
				const matches =
					!mismatch &&
					(rules.length > 1 || type === "*") &&
					previousOutputs?.some((previous) =>
						acceptsOutput(previous, [rule], true),
					);
				return (
					<span
						className="pipeline-type"
						data-output={output}
						data-match={matches || undefined}
						data-invalid={mismatch}
						key={`${type}:${min}:${max}`}
					>
						{mismatch && <CircleAlert size={14} aria-hidden="true" />}
						{fileLabels[type] ? t(fileLabels[type]) : type} ·{" "}
						{min === max ? min : max ? `${min}–${max}` : `${min}+`}
						{mismatch && (
							<span className="sr-only">
								{t("Incompatible with the previous output")}
							</span>
						)}
					</span>
				);
			})}
		</div>
	);
}

function FormatSettings({
	pipeline,
	change,
}: {
	pipeline: Pipeline;
	change: (options: Pipeline["options"]) => void;
}) {
	const t = useText();
	const { format, options } = pipeline;
	const image = format === "jpeg" || format === "tiff";
	if (format !== "pdf" && !image) return null;
	return (
		<Disclosure title={t("Export options")} icon={SlidersHorizontal}>
			<div className="pipeline-format-options">
				{format === "pdf" && (
					<>
						<label>
							{t("PDF paper")}
							<select
								value={options.paper ?? "original"}
								onChange={(event) =>
									change({
										...options,
										paper: event.target.value as Pipeline["options"]["paper"],
									})
								}
							>
								<option value="original">{t("Original")}</option>
								{Object.entries(paperPresets).map(([id, preset]) => (
									<option value={id} key={id}>
										{preset.label}
									</option>
								))}
							</select>
						</label>
						<label className="pipeline-check">
							<input
								type="checkbox"
								checked={options.searchable ?? false}
								onChange={(event) =>
									change({ ...options, searchable: event.target.checked })
								}
							/>
							{t("Searchable PDF")}
						</label>
					</>
				)}
				{(format === "pdf" || format === "jpeg") && (
					<label>
						{t("JPEG quality for PDF and JPEG")}
						<select
							value={options.jpegQuality ?? ""}
							onChange={(event) =>
								change({
									...options,
									jpegQuality: (event.target.value ||
										null) as Pipeline["options"]["jpegQuality"],
								})
							}
						>
							<option value="">{t("Automatic")}</option>
							{jpegQualities.map((quality) => (
								<option value={quality} key={quality}>
									{t(
										{
											high: "High (92)",
											medium: "Medium (75)",
											low: "Low (50)",
										}[quality],
									)}
								</option>
							))}
						</select>
					</label>
				)}
				<label className="pipeline-check">
					<input
						type="checkbox"
						checked={options.compact ?? false}
						onChange={(event) =>
							change({ ...options, compact: event.target.checked })
						}
					/>
					{t("Compact encoding")}
				</label>
				{format === "pdf" &&
					(options.searchable ||
						!preservesPdfPages({
							...options,
							jpegQuality: options.jpegQuality ?? undefined,
						})) && (
						<p className="pipeline-note">
							{options.searchable
								? t("Searchable PDF runs OCR on rendered pages.")
								: t(
										"These PDF settings export imported pages as images. Use Original paper size and turn off compression to keep their existing text and vectors.",
									)}
						</p>
					)}
			</div>
		</Disclosure>
	);
}

function useConnectors(nodeCount: number) {
	const container = useRef<HTMLDivElement>(null);
	const [paths, setPaths] = useState<string[]>([]);

	useLayoutEffect(() => {
		const board = container.current;
		if (!board) return;
		const nodes = [
			...board.querySelectorAll<HTMLElement>("[data-pipeline-node]"),
		].slice(0, nodeCount);
		function draw() {
			if (!board) return;
			const host = board.getBoundingClientRect();
			const rects = nodes.map((node) => node.getBoundingClientRect());
			const next = rects.slice(1).map((target, index) => {
				const source = rects[index];
				if (Math.abs(source.left - target.left) < 1) {
					const x = source.left + source.width / 2 - host.left;
					return `M ${x} ${source.bottom - host.top} V ${target.top - host.top - 2}`;
				}
				const ltr = target.left > source.left;
				const x = (ltr ? source.right : source.left) - host.left;
				const end = (ltr ? target.left - 2 : target.right + 2) - host.left;
				const startY = source.top - host.top + source.height / 2;
				const endY = target.top - host.top + target.height / 2;
				return `M ${x} ${startY} H ${(x + end) / 2} V ${endY} H ${end}`;
			});
			setPaths((current) => (current.join() === next.join() ? current : next));
		}
		draw();
		const resize = new ResizeObserver(draw);
		resize.observe(board);
		for (const node of nodes) resize.observe(node);
		return () => resize.disconnect();
	}, [nodeCount]);
	return { container, paths };
}

export function PipelineEditor({
	pipeline,
	catalog,
	change,
	pageCount,
	disabled,
	failedPosition,
	preferredImage = "png",
}: {
	pipeline: Pipeline;
	catalog: CatalogStep[];
	change: (pipeline: Pipeline) => void;
	pageCount?: number;
	preferredImage?: Pipeline["format"];
	disabled?: boolean;
	failedPosition?: number | "format";
}) {
	const t = useText();
	const { steps, destination } = pipeline;
	const failureNotice = (
		<p className="pipeline-error">{t("Export failed here.")}</p>
	);
	const { container, paths } = useConnectors(steps.length + 2);
	const arrow = useId();
	const processors = catalog.filter(({ kind }) => kind === "processor");
	const destinations = catalog.filter(({ kind }) => kind === "destination");
	const find = (id: string) => catalog.find((step) => step.id === id);
	const missing = t("This step is unavailable. Select another step.");
	const incompatibleInputs = new Set(
		pipelineIssues(pipeline, catalog, pageCount)
			.filter(({ problem }) => problem === "types")
			.map(({ index }) => index),
	);
	const inputSources = [
		[formatOutput(pipeline.format, pageCount)],
		...steps.map(({ id }) => find(id)?.produces),
	];
	const destinationDefinition = find(destination.id);
	const destinationLabel = useId();
	const formatChoices = [
		...new Set<Pipeline["format"]>([
			"pdf",
			preferredImage,
			"png",
			"jpeg",
			"tiff",
			"txt",
		]),
	];

	function updateStep(index: number, selection: Selection) {
		change({
			...pipeline,
			steps: steps.map((step, position) =>
				position === index ? selection : step,
			),
		});
	}

	function focusStep(index: number, direction?: number) {
		requestAnimationFrame(() => {
			const root = container.current;
			const node = root?.querySelector(`[data-step-position="${index}"]`);
			const move =
				direction &&
				node?.querySelector<HTMLButtonElement>(
					`[data-move-step="${direction}"]:not(:disabled)`,
				);
			const control =
				move ||
				node?.querySelector("select") ||
				root?.querySelector<HTMLSelectElement>(".pipeline-add select");
			control?.focus();
		});
	}

	function moveStep(index: number, direction: number) {
		const reordered = [...steps];
		const [step] = reordered.splice(index, 1);
		reordered.splice(index + direction, 0, step);
		change({ ...pipeline, steps: reordered });
		focusStep(index + direction, direction);
	}

	function addStep(id: string) {
		const step = find(id);
		if (!step) return;
		const next = { ...pipeline, steps: [...steps, makeSelection(step)] };
		if (
			!steps.length &&
			pipelineIssues(next, catalog, pageCount).some(({ index }) => index === 0)
		) {
			const compatibleFormat = [preferredImage, ...formatChoices].find(
				(format) =>
					!pipelineIssues({ ...next, format }, catalog, pageCount).some(
						({ index }) => index === 0,
					),
			);
			if (compatibleFormat) next.format = compatibleFormat;
		}
		change(next);
		focusStep(steps.length);
	}

	return (
		<fieldset
			className="pipeline-fields"
			disabled={disabled}
			aria-label={t("Export pipeline")}
		>
			<div className="pipeline-grid" ref={container}>
				<svg className="pipeline-connectors" aria-hidden="true">
					<defs>
						<marker
							id={arrow}
							markerWidth="6"
							markerHeight="6"
							refX="5"
							refY="3"
							orient="auto"
						>
							<path d="M 0 0 L 6 3 L 0 6 Z" />
						</marker>
					</defs>
					{[...new Set(paths)].map((path) => (
						<path key={path} d={path} markerEnd={`url(#${arrow})`} />
					))}
				</svg>
				<div className="pipeline-column">
					<h3>{t("Format")}</h3>
					<div
						className="pipeline-node"
						data-pipeline-node
						data-failed={failedPosition === "format" || undefined}
					>
						{failedPosition === "format" && failureNotice}
						<label>
							{t("Output format")}
							<select
								value={pipeline.format}
								onChange={(event) =>
									change({
										...pipeline,
										format: event.target.value as Pipeline["format"],
									})
								}
							>
								{formatChoices.map((id) => (
									<option key={id} value={id}>
										{t(formats[id])}
									</option>
								))}
							</select>
						</label>
						<FormatSettings
							pipeline={pipeline}
							change={(options) => change({ ...pipeline, options })}
						/>
						<FileTypes
							rules={[formatOutput(pipeline.format, pageCount)]}
							output
						/>
					</div>
				</div>
				<div className="pipeline-column pipeline-processors">
					<h3>{t("Processing")}</h3>
					{steps.map((selection, index) => {
						const definition = find(selection.id);
						return (
							<div
								className="pipeline-node"
								data-pipeline-node
								data-step-position={index}
								data-failed={failedPosition === index || undefined}
								// biome-ignore lint/suspicious/noArrayIndexKey: The card is a pipeline position and its inputs are controlled.
								key={index}
							>
								{failedPosition === index && failureNotice}
								<label>
									{t("Step {number}", { number: index + 1 })}
									<select
										value={selection.id}
										onChange={(event) => {
											const step = find(event.target.value);
											if (step) updateStep(index, makeSelection(step));
										}}
									>
										{!definition && (
											<option value={selection.id}>{selection.id}</option>
										)}
										{processors.map(({ id, label }) => (
											<option value={id} key={id}>
												{t(label)}
											</option>
										))}
									</select>
								</label>
								{definition ? (
									<>
										<FileTypes
											rules={definition.accepts}
											mismatch={incompatibleInputs.has(index)}
											previousOutputs={inputSources[index]}
										/>
										<StepSettings
											schema={definition.settingsSchema}
											value={selection.settings}
											change={(settings) =>
												updateStep(index, { ...selection, settings })
											}
											disabled={disabled}
										/>
										<FileTypes rules={definition.produces} output />
									</>
								) : (
									<p className="pipeline-error">{missing}</p>
								)}
								<div className="pipeline-step-actions">
									<Button
										icon={ArrowUp}
										variant="ghost"
										aria-label={t("Move step up")}
										disabled={index === 0}
										data-move-step={-1}
										onClick={() => moveStep(index, -1)}
									/>
									<Button
										icon={ArrowDown}
										variant="ghost"
										aria-label={t("Move step down")}
										disabled={index === steps.length - 1}
										data-move-step={1}
										onClick={() => moveStep(index, 1)}
									/>
									<Button
										icon={X}
										variant="ghost"
										aria-label={t("Remove step")}
										onClick={() => {
											change({
												...pipeline,
												steps: steps.filter(
													(_, position) => position !== index,
												),
											});
											focusStep(Math.min(index, steps.length - 2));
										}}
									/>
								</div>
							</div>
						);
					})}
					<div className="pipeline-add">
						{!steps.length && <span>{t("No processing steps")}</span>}
						<label>
							<Plus size={16} aria-hidden="true" />
							<select
								aria-label={t("Add processing step")}
								value=""
								disabled={steps.length >= 20}
								onChange={(event) => addStep(event.target.value)}
							>
								<option disabled value="">
									{t("Add step")}
								</option>
								{processors.map(({ id, label }) => (
									<option key={id} value={id}>
										{t(label)}
									</option>
								))}
							</select>
						</label>
					</div>
				</div>
				<div className="pipeline-column pipeline-destination">
					<h3>{t("Destination")}</h3>
					<div
						className="pipeline-node"
						data-pipeline-node
						data-failed={failedPosition === steps.length || undefined}
					>
						{failedPosition === steps.length && failureNotice}
						<label htmlFor={destinationLabel}>{t("Export destination")}</label>
						<select
							id={destinationLabel}
							value={destination.id}
							onChange={(event) => {
								const step = find(event.target.value);
								if (step)
									change({ ...pipeline, destination: makeSelection(step) });
							}}
						>
							{!destinationDefinition && (
								<option value={destination.id}>{destination.id}</option>
							)}
							{destinations.map(({ id, label }) => (
								<option key={id} value={id}>
									{t(label)}
								</option>
							))}
						</select>
						{destinationDefinition ? (
							<>
								<FileTypes
									rules={destinationDefinition.accepts}
									mismatch={incompatibleInputs.has(steps.length)}
									previousOutputs={inputSources[steps.length]}
								/>
								<StepSettings
									schema={destinationDefinition.settingsSchema}
									value={destination.settings}
									change={(settings) =>
										change({
											...pipeline,
											destination: { ...destination, settings },
										})
									}
									disabled={disabled}
								/>
							</>
						) : (
							<p className="pipeline-error">{missing}</p>
						)}
					</div>
				</div>
			</div>
		</fieldset>
	);
}
