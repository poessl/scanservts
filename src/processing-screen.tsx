import { createAjv } from "@jsonforms/core";
import { hc } from "hono/client";
import { Copy, Download, FileCode, Play, Plus, Save, X } from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { parse, parseDocument, stringify } from "yaml";
import { z } from "zod";
import type { RecordActivity } from "./activity-log.js";
import type { Api } from "./api.js";
import { fileNameSchema } from "./api-contracts.js";
import { SectionShell } from "./app-shell.js";
import { ExplorerShell } from "./explorer-shell.js";
import { useText } from "./language.js";
import {
	hasExportConfiguration,
	readExportPipeline,
	selectExportWorkflow,
	setParam,
	type UpdateParams,
	writeExportPipeline,
} from "./page-route.js";
import {
	FileTypes,
	PipelineEditor,
	StepSettings,
	validSettings,
} from "./pipeline-editor.js";
import {
	type CatalogStep,
	type ExportPlan,
	exportPlanSchema,
	newPipeline,
	type Pipeline,
	pipelineIssues,
	type SavedWorkflow,
	type Selection,
	type StepDraft,
	stepDefinition,
} from "./processing-contracts.js";
import { readApiProblem, responseError } from "./response-error.js";
import { Button, ConfirmButton } from "./ui.js";
import type { pageReferenceSchema } from "./workbench-types.js";

const client = hc<Api>(window.location.origin);
const api = client.api.processing;

function useProcessing(onActivity: RecordActivity) {
	const [steps, setSteps] = useState<CatalogStep[]>();
	const [workflows, setWorkflows] = useState<SavedWorkflow[]>();
	const [editingEnabled, setEditingEnabled] = useState(false);
	const [customStepIds, setCustomStepIds] = useState<string[]>([]);
	const [problems, setProblems] = useState<string[]>([]);
	const [loadError, setLoadError] = useState("");
	const refresh = useCallback(
		async (signal?: AbortSignal) => {
			setLoadError("");
			try {
				const init = signal ? { signal } : undefined;
				const [catalogResponse, workflowResponse] = await Promise.all([
					api.catalog.$get(undefined, { init }),
					api.workflows.$get(undefined, { init }),
				]);
				if (!catalogResponse.ok)
					throw new Error("Could not load processing steps.");
				const catalog = await catalogResponse.json();
				if (signal?.aborted) return;
				setSteps(catalog.steps);
				setEditingEnabled(catalog.editingEnabled);
				setCustomStepIds(catalog.customStepIds);
				setProblems(catalog.problems);
				if (!workflowResponse.ok)
					throw new Error("Could not load saved workflows.");
				const records = await workflowResponse.json();
				if (!signal?.aborted) setWorkflows(records);
			} catch (error) {
				if (!signal?.aborted) {
					const message =
						error instanceof Error
							? error.message
							: "Could not load processing.";
					setLoadError(message);
					onActivity(message, "error");
				}
			}
		},
		[onActivity],
	);
	useEffect(() => {
		const controller = new AbortController();
		void refresh(controller.signal);
		return () => controller.abort();
	}, [refresh]);
	return {
		steps,
		workflows: workflows ?? [],
		workflowsLoaded: workflows !== undefined,
		editingEnabled,
		problems,
		customStepIds,
		loadError,
		refresh,
	};
}

function useActivityStatus(onActivity: RecordActivity) {
	const [{ status, level }, setFeedback] = useState<{
		status: string;
		level?: Parameters<RecordActivity>[1];
	}>({ status: "" });
	const report: RecordActivity = (message, level) => {
		setFeedback({ status: message, level });
		onActivity(message, level);
	};
	return {
		status,
		level,
		setStatus: (status: string) => setFeedback({ status }),
		report,
	};
}

function WorkflowName({
	value,
	change,
}: {
	value: string;
	change: (value: string) => void;
}) {
	const t = useText();
	return (
		<label>
			{t("Workflow name")}
			<input
				value={value}
				onChange={(event) => change(event.target.value)}
				maxLength={100}
				required
			/>
		</label>
	);
}

export function ProcessingScreen({
	section,
	params,
	updateParams,
	navigate,
	onActivity,
}: {
	section: "workflows" | "steps";
	params: URLSearchParams;
	updateParams: UpdateParams;
	navigate: (section: "workflows" | "steps") => void;
	onActivity: RecordActivity;
}) {
	const t = useText();
	const data = useProcessing(onActivity);
	return (
		<SectionShell
			className="processing-page"
			title={t("Processing")}
			label={t("Processing workspace")}
			navigationLabel={t("Processing sections")}
			items={[
				{ id: "workflows", icon: Play, label: t("Workflows") },
				{ id: "steps", icon: FileCode, label: t("Steps") },
			]}
			current={section}
			navigate={navigate}
		>
			{data.loadError && (
				<p role="status">
					{t(data.loadError)}{" "}
					<button type="button" onClick={() => void data.refresh()}>
						{t("Retry")}
					</button>
				</p>
			)}
			{data.steps ? (
				<>
					<div hidden={section !== "workflows"}>
						<WorkflowLibrary
							{...data}
							steps={data.steps}
							selectedId={
								section === "workflows" ? (params.get("workflow") ?? "") : ""
							}
							select={(id) =>
								updateParams((params) => setParam(params, "workflow", id))
							}
							onActivity={onActivity}
						/>
					</div>
					<div hidden={section !== "steps"}>
						<StepLibrary
							{...data}
							steps={data.steps}
							selected={section === "steps" ? (params.get("step") ?? "") : ""}
							setSelected={(id) =>
								updateParams((params) => setParam(params, "step", id))
							}
							onActivity={onActivity}
						/>
					</div>
				</>
			) : (
				!data.loadError && <p role="status">{t("Loading processing…")}</p>
			)}
		</SectionShell>
	);
}

function WorkflowLibrary({
	steps,
	selectedId,
	select,
	workflows,
	refresh,
	onActivity,
}: {
	steps: CatalogStep[];
	selectedId: string;
	select: (id?: string) => void;
	workflows: SavedWorkflow[];
	refresh: () => Promise<void>;
	onActivity: RecordActivity;
}) {
	const t = useText();
	const selected = workflows.find(({ id }) => id === selectedId);
	const [draft, setDraft] = useState<{
		id: string;
		revision?: string;
		name: string;
		pipeline: Pipeline;
	}>();
	const editing = draft?.id === selectedId ? draft : undefined;
	const revision = editing?.revision ?? selected?.revision;
	const name = editing?.name ?? selected?.name ?? "";
	const pipeline = editing?.pipeline ?? selected?.pipeline ?? newPipeline();
	const { status, level, setStatus, report } = useActivityStatus(onActivity);
	const [busy, setBusy] = useState(false);
	const [creating, setCreating] = useState(false);
	const compatible =
		!pipelineIssues(pipeline, steps).length && validSettings(pipeline, steps);

	function open(workflow?: SavedWorkflow) {
		select(workflow?.id);
		setCreating(false);
		setDraft(
			workflow && {
				id: workflow.id,
				revision: workflow.revision,
				name: workflow.name,
				pipeline: workflow.pipeline,
			},
		);
		setStatus("");
	}

	async function save(event: React.FormEvent) {
		event.preventDefault();
		if (busy || !compatible) return;
		setBusy(true);
		setStatus("");
		try {
			const input = { name: name.trim(), pipeline };
			const response = selected
				? await api.workflows[":id"].$put({
						param: { id: selected.id },
						json: { ...input, revision: revision ?? selected.revision },
					})
				: await api.workflows.$post({ json: input });
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not save the workflow."),
				);
			open(await response.json());
			await refresh();
			report("Workflow saved.");
		} catch (error) {
			report(
				error instanceof Error ? error.message : "Could not save the workflow.",
				"error",
			);
		} finally {
			setBusy(false);
		}
	}

	async function remove(id: string) {
		const target = workflows.find((workflow) => workflow.id === id);
		if (
			!target ||
			busy ||
			!window.confirm(t("Delete workflow {name}?", { name: target.name }))
		)
			return;
		setBusy(true);
		try {
			const response = await api.workflows[":id"].$delete({
				param: { id },
			});
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not delete the workflow."),
				);
			if (selectedId === id) open();
			await refresh();
			report("Workflow deleted.");
		} catch (error) {
			report(
				error instanceof Error
					? error.message
					: "Could not delete the workflow.",
				"error",
			);
		} finally {
			setBusy(false);
		}
	}

	async function rename(id: string, name: string) {
		if (!revision || selected?.id !== id) return false;
		setBusy(true);
		try {
			const response = await api.workflows[":id"].$patch({
				param: { id },
				json: { name, revision },
			});
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not rename the workflow."),
				);
			const saved = await response.json();
			if (editing)
				setDraft({ ...editing, name: saved.name, revision: saved.revision });
			await refresh();
			report("Workflow renamed.");
			return true;
		} catch (error) {
			report(
				error instanceof Error
					? error.message
					: "Could not rename the workflow.",
				"error",
			);
			return false;
		} finally {
			setBusy(false);
		}
	}

	const items = workflows.map(({ id, name }) => ({
		id,
		name,
		icon: <Play size={17} aria-hidden="true" />,
	}));

	return (
		<ExplorerShell
			label={t("Saved workflows")}
			detailLabel={t("Workflow details")}
			backLabel={t("Back to workflows")}
			items={items}
			selected={items.find(({ id }) => id === selectedId)}
			select={(id) => open(workflows.find((workflow) => workflow.id === id))}
			busy={busy}
			rename={rename}
			remove={remove}
			draftTitle={creating ? t("New workflow") : undefined}
			feedback={
				status && (
					<p
						className="library-status"
						role={level === "error" ? "alert" : "status"}
					>
						{t(status)}
					</p>
				)
			}
			listTools={
				<Button
					icon={Plus}
					variant="default"
					disabled={busy}
					onClick={() => {
						open();
						setCreating(true);
					}}
				>
					{t("New workflow")}
				</Button>
			}
			emptyList={
				<p className="library-message">{t("No saved workflows yet.")}</p>
			}
			emptyDetail={
				<>
					<Play size={28} aria-hidden="true" />
					<p>{t("Choose a workflow to view it.")}</p>
				</>
			}
			actions={
				selected && (
					<Button
						icon={Copy}
						disabled={busy}
						onClick={() => {
							select();
							setCreating(true);
							setDraft({
								id: "",
								name: t("{name} copy", { name }).slice(0, 100),
								pipeline,
							});
							setStatus("");
						}}
					>
						{t("Duplicate workflow")}
					</Button>
				)
			}
		>
			<form className="explorer-editor" onSubmit={(event) => void save(event)}>
				{!selected && (
					<fieldset disabled={busy}>
						<WorkflowName
							value={name}
							change={(name) =>
								setDraft({ id: selectedId, revision, name, pipeline })
							}
						/>
					</fieldset>
				)}
				<PipelineEditor
					pipeline={pipeline}
					catalog={steps}
					change={(pipeline) =>
						setDraft({ id: selectedId, revision, name, pipeline })
					}
					disabled={busy}
				/>
				<footer className="processing-footer">
					<Button
						type="submit"
						icon={Save}
						variant="default"
						disabled={
							busy || !compatible || !fileNameSchema.safeParse(name).success
						}
					>
						{t(selected ? "Save changes" : "Save workflow")}
					</Button>
				</footer>
			</form>
		</ExplorerShell>
	);
}

const newStep: StepDraft = {
	syntax: "yaml",
	definition: `id: my-step
label: My step
kind: processor
accepts:
  - { type: image/png, min: 1 }
produces:
  - { type: image/png, min: 1 }
settingsSchema:
  type: object
  properties: {}
  additionalProperties: false
`,
	source: `import { copyFile } from "node:fs/promises";
import { join } from "node:path";

export default async function ({ files, settings, outputDirectory }) {
  const output = [];
  for (const { name, type, path } of files) {
    await copyFile(path, join(outputDirectory, name));
    output.push({ name, type });
  }
  return output;
}
`,
};

function readDraft(draft: StepDraft) {
	try {
		const payload: unknown =
			draft.syntax === "json"
				? JSON.parse(draft.definition)
				: parse(draft.definition, { maxAliasCount: 0 });
		const definition = z.record(z.string(), z.json()).parse(payload);
		const step = stepDefinition.parse({ ...definition, source: draft.source });
		if (step.settingsSchema.type !== "object")
			return { error: "The settings schema must describe an object." };
		createAjv({ strict: true }).compile(step.settingsSchema);
		return { step };
	} catch (error) {
		return {
			error:
				error instanceof Error ? error.message : "Invalid step definition.",
		};
	}
}

function StepLibrary({
	steps,
	editingEnabled,
	customStepIds,
	problems,
	refresh,
	selected,
	setSelected,
	onActivity,
}: {
	steps: CatalogStep[];
	editingEnabled: boolean;
	customStepIds: string[];
	problems: string[];
	refresh: () => Promise<void>;
	selected: string;
	setSelected: (id: string) => void;
	onActivity: RecordActivity;
}) {
	const t = useText();
	const [token, setToken] = useState("");
	const [sourceDraft, setDraft] = useState<StepDraft>();
	const [draftOwner, setDraftOwner] = useState("");
	const draft = selected === draftOwner ? sourceDraft : undefined;
	const { status, level, setStatus, report } = useActivityStatus(onActivity);
	const [busy, setBusy] = useState(false);
	const [preview, setPreview] = useState<Selection["settings"]>({});
	const current = steps.find(({ id }) => id === selected);
	const validation = useMemo(() => draft && readDraft(draft), [draft]);
	const previewStep = validation?.step ?? (draft ? undefined : current);
	const headers = { Authorization: `Bearer ${token}` };

	async function open() {
		setBusy(true);
		setStatus("");
		try {
			const response = await api.steps[":id"].$get(
				{ param: { id: selected } },
				{ headers },
			);
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not open step definition."),
				);
			setDraft(await response.json());
			setDraftOwner(selected);
			setPreview({});
		} catch (error) {
			report(
				error instanceof Error
					? error.message
					: "Could not open step definition.",
				"error",
			);
		} finally {
			setBusy(false);
		}
	}

	async function publish() {
		if (!draft || !validation?.step || busy) return;
		setBusy(true);
		setStatus("");
		try {
			const id = validation.step.id;
			const response = await api.steps[":id"].$put(
				{ param: { id }, json: draft },
				{ headers },
			);
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not publish the step."),
				);
			const { revision, syntax } = await response.json();
			setSelected(id);
			setDraftOwner(id);
			if (draft.syntax !== syntax) {
				const updated = await api.steps[":id"].$get(
					{ param: { id } },
					{ headers },
				);
				setDraft(updated.ok ? await updated.json() : undefined);
			} else setDraft({ ...draft, revision });
			await refresh();
			report("Step published.");
		} catch (error) {
			report(
				error instanceof Error ? error.message : "Could not publish the step.",
				"error",
			);
		} finally {
			setBusy(false);
		}
	}

	function select(id: string) {
		setSelected(id);
		setDraft(undefined);
		setPreview({});
		setStatus("");
	}

	async function rename(id: string, label: string) {
		if (draft && !validation?.step) {
			report(
				"Fix or cancel the source edits before renaming this step.",
				"error",
			);
			return false;
		}
		setBusy(true);
		try {
			const response = await api.steps[":id"].$patch(
				{
					param: { id },
					json: { label, revision: draft?.revision },
				},
				{ headers },
			);
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not rename the step."),
				);
			const { revision } = await response.json();
			if (draft) {
				let definition: string;
				if (draft.syntax === "json") {
					definition = JSON.stringify(
						{ ...JSON.parse(draft.definition), label },
						null,
						2,
					);
				} else {
					const document = parseDocument(draft.definition);
					document.set("label", label);
					definition = document.toString();
				}
				setDraft({ ...draft, revision, definition });
			}
			await refresh();
			report("Step renamed.");
			return true;
		} catch (error) {
			report(
				error instanceof Error ? error.message : "Could not rename the step.",
				"error",
			);
			return false;
		} finally {
			setBusy(false);
		}
	}

	async function remove(id: string) {
		const step = steps.find((step) => step.id === id);
		if (
			!step ||
			!window.confirm(t("Delete step {name}?", { name: step.label }))
		)
			return;
		setBusy(true);
		try {
			const response = await api.steps[":id"].$delete(
				{ param: { id } },
				{ headers },
			);
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not delete the step."),
				);
			if (selected === id) select("");
			await refresh();
			report("Step deleted.");
		} catch (error) {
			report(
				error instanceof Error ? error.message : "Could not delete the step.",
				"error",
			);
		} finally {
			setBusy(false);
		}
	}

	const items = steps.map(({ id, label, kind }) => {
		const custom = customStepIds.includes(id);
		return {
			id,
			name: t(label),
			icon: <FileCode size={17} aria-hidden="true" />,
			meta: `${t(kind === "processor" ? "Processor" : "Destination")} · ${t(custom ? "Custom" : "Built-in")}`,
			readOnly: !custom,
		};
	});

	return (
		<ExplorerShell
			label={t("Available steps")}
			detailLabel={t("Step details")}
			backLabel={t("Back to steps")}
			items={items}
			selected={items.find(({ id }) => id === selected)}
			select={select}
			busy={busy}
			managementDisabled={!token}
			rename={editingEnabled ? rename : undefined}
			remove={editingEnabled ? remove : undefined}
			draftTitle={draft && !current ? t("New step") : undefined}
			feedback={
				<>
					{editingEnabled && (
						<div className="processing-toolbar">
							<label>
								{t("Admin token")}
								<input
									type="password"
									value={token}
									onChange={(event) => setToken(event.target.value)}
									autoComplete="off"
									disabled={busy}
								/>
							</label>
						</div>
					)}
					{problems.length > 0 && (
						<p className="pipeline-error">
							{t("Invalid step files: {files}", { files: problems.join(", ") })}
						</p>
					)}
					{status && (
						<p
							className="library-status"
							role={level === "error" ? "alert" : "status"}
						>
							{t(status)}
						</p>
					)}
				</>
			}
			listTools={
				editingEnabled ? (
					<Button
						icon={Plus}
						variant="default"
						disabled={!token || busy}
						onClick={() => {
							select("");
							setDraftOwner("");
							setDraft(newStep);
						}}
					>
						{t("New step")}
					</Button>
				) : (
					<p className="pipeline-note">
						{t("Step publishing is disabled on this server.")}
					</p>
				)
			}
			emptyDetail={
				<>
					<FileCode size={28} aria-hidden="true" />
					<p>{t("Choose a step to view it.")}</p>
				</>
			}
			actions={
				editingEnabled &&
				current &&
				customStepIds.includes(selected) && (
					<>
						<Button
							icon={FileCode}
							disabled={!token || busy || Boolean(draft)}
							onClick={() => void open()}
						>
							{t("Edit source")}
						</Button>
						{draft && (
							<Button
								icon={X}
								disabled={busy}
								onClick={() => {
									setDraft(undefined);
									setPreview({});
								}}
							>
								{t("Cancel editing")}
							</Button>
						)}
					</>
				)
			}
		>
			{draft && (
				<fieldset className="step-source-editor" disabled={busy}>
					<label>
						{t("Definition syntax")}
						<select
							value={draft.syntax}
							onChange={(event) => {
								const syntax = event.target.value === "json" ? "json" : "yaml";
								const { step } = validation ?? {};
								const definition =
									step &&
									Object.fromEntries(
										Object.entries(step).filter(
											([field]) => field !== "source",
										),
									);
								setDraft({
									...draft,
									syntax,
									definition: definition
										? syntax === "json"
											? JSON.stringify(definition, null, 2)
											: stringify(definition)
										: draft.definition,
								});
							}}
						>
							<option value="yaml">YAML</option>
							<option value="json">JSON</option>
						</select>
					</label>
					<div className="step-source-grid">
						<label>
							{t("Step definition")}
							<textarea
								spellCheck={false}
								rows={13}
								value={draft.definition}
								onChange={(event) =>
									setDraft({ ...draft, definition: event.target.value })
								}
							/>
						</label>
						<label>
							{t("JavaScript source")}
							<textarea
								spellCheck={false}
								rows={13}
								value={draft.source}
								onChange={(event) =>
									setDraft({ ...draft, source: event.target.value })
								}
							/>
						</label>
					</div>
					<label>
						{t("Upload JavaScript")}
						<input
							type="file"
							accept=".mjs,.js"
							onChange={async (event) => {
								const file = event.target.files?.[0];
								if (!file) return;
								try {
									if (file.size > 131_072)
										throw new Error("The JavaScript file is too large.");
									const source = await file.text();
									setDraft((current) => current && { ...current, source });
								} catch (error) {
									report(
										error instanceof Error
											? error.message
											: "Could not read the file.",
										"error",
									);
								}
							}}
						/>
					</label>
					{validation?.error && (
						<p className="pipeline-error">{t(validation.error)}</p>
					)}
					<p className="pipeline-note">
						{t("Published scripts run with the server’s permissions.")}
					</p>
					<Button
						icon={Save}
						variant="default"
						disabled={!token || !validation?.step}
						onClick={() => void publish()}
					>
						{t("Save and publish")}
					</Button>
				</fieldset>
			)}
			{previewStep && (
				<section className="step-preview">
					<h3>{t("Settings preview")}</h3>
					<FileTypes rules={previewStep.accepts} />
					{previewStep.produces.length > 0 && (
						<FileTypes rules={previewStep.produces} output />
					)}
					<StepSettings
						schema={previewStep.settingsSchema}
						value={preview}
						change={setPreview}
					/>
				</section>
			)}
		</ExplorerShell>
	);
}

type ExportPage = (typeof pageReferenceSchema)["_output"];

class ExportFailure extends Error {
	constructor(readonly problem: Awaited<ReturnType<typeof readApiProblem>>) {
		super(problem.error ?? "Could not export the scanned pages.");
	}
}

export async function exportPages(plan: ExportPlan, pages: ExportPage[]) {
	const response = await api.export.$post({ json: { ...plan, pages } });
	if (!response.ok) throw new ExportFailure(await readApiProblem(response));
	if (response.status === 201) return "Export saved to files.";
	if (plan.pipeline.destination.id === "download") {
		const url = URL.createObjectURL(await response.blob());
		const link = document.createElement("a");
		link.href = url;
		const encoded = response.headers
			.get("Content-Disposition")
			?.split("filename*=UTF-8''")[1];
		link.download = encoded ? decodeURIComponent(encoded) : "scan";
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		return "Download started.";
	}
	const result: unknown = await response.json().catch(() => undefined);
	return result &&
		typeof result === "object" &&
		"message" in result &&
		typeof result.message === "string"
		? result.message
		: "Export workflow completed.";
}

export type ExportSetup = { params: URLSearchParams; plan?: ExportPlan };

type ScanExportProps = {
	renderHeading: (
		summary?: { name: string; chain: string },
		actions?: ReactNode,
	) => ReactNode;
	pages: ExportPage[];
	onActivity: RecordActivity;
	onBusy: (busy: boolean) => void;
	onSetup: (setup: ExportSetup) => void;
	onClear: () => void;
	runDisabled: boolean;
	canRun: () => boolean;
	params: URLSearchParams;
	updateParams: UpdateParams;
};

export function ScanExport({
	renderHeading,
	pages,
	onActivity,
	onBusy,
	onSetup,
	onClear,
	runDisabled,
	canRun,
	params,
	updateParams,
}: ScanExportProps) {
	const t = useText();
	const { steps, workflows, workflowsLoaded, refresh, loadError } =
		useProcessing(onActivity);
	const workflowId = params.get("workflow") ?? "";
	const savedWorkflow = workflows.find(({ id }) => id === workflowId);
	const filename = params.get("filename") ?? "";
	const [saveName, setSaveName] = useState<string>();
	const [failedPosition, setFailedPosition] = useState<number | "format">();
	const { status, level, setStatus, report } = useActivityStatus(onActivity);
	const [busy, setBusy] = useState(false);
	const running = useRef(false);
	const [defaults, setDefaults] = useState(newPipeline);
	const configured = useMemo(
		() => readExportPipeline(params, defaults, savedWorkflow),
		[params, defaults, savedWorkflow],
	);
	const pipeline = configured ?? savedWorkflow?.pipeline ?? defaults;

	useEffect(() => {
		const controller = new AbortController();
		void client.api["export-defaults"]
			.$get(undefined, { init: { signal: controller.signal } })
			.then(async (response) => {
				if (!response.ok) return;
				const { paper, searchable, compact, jpegQuality, imageFormat } =
					await response.json();
				if (controller.signal.aborted) return;
				setDefaults({
					...newPipeline(),
					options: { paper, searchable, compact, jpegQuality },
				});
				if (imageFormat) setPreferredImage(imageFormat);
			})
			.catch(() => {});
		return () => controller.abort();
	}, []);

	const [preferredImage, setPreferredImage] =
		useState<Pipeline["format"]>("png");
	const validConfiguration = Boolean(
		configured && steps && validSettings(pipeline, steps),
	);
	const valid = Boolean(
		validConfiguration &&
			steps &&
			!pipelineIssues(pipeline, steps, pages.length || undefined).length,
	);
	useEffect(() => {
		if (!steps || !workflowsLoaded) return;
		const plan =
			validConfiguration &&
			hasExportConfiguration(params) &&
			!pipelineIssues(pipeline, steps).length
				? exportPlanSchema.safeParse({
						pipeline,
						baseName: filename.trim() || undefined,
					}).data
				: undefined;
		onSetup({ params, plan });
	}, [
		filename,
		onSetup,
		params,
		pipeline,
		steps,
		validConfiguration,
		workflowsLoaded,
	]);

	const defaultButton =
		pipeline.destination.id === "library"
			? "Save to files"
			: pipeline.destination.id === "download"
				? pipeline.steps.length
					? "Download"
					: pipeline.format === "pdf"
						? "Download PDF"
						: pipeline.format === "txt"
							? "Download OCR text"
							: "Download images"
				: "Run export";
	const runDisabledNow = !pages.length || !valid || busy || runDisabled;

	async function save() {
		if (saveName === undefined || busy || !valid) return;
		setBusy(true);
		try {
			const response = await api.workflows.$post({
				json: { name: saveName.trim(), pipeline },
			});
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not save the workflow."),
				);
			const saved = await response.json();
			await refresh();
			updateParams((params) => selectExportWorkflow(params, saved.id));
			setSaveName(undefined);
			report("Workflow saved.");
		} catch (error) {
			report(
				error instanceof Error ? error.message : "Could not save the workflow.",
				"error",
			);
		} finally {
			setBusy(false);
		}
	}

	async function run(clear = false) {
		if (
			!pages.length ||
			running.current ||
			busy ||
			runDisabled ||
			!valid ||
			!canRun()
		)
			return;
		running.current = true;
		setBusy(true);
		onBusy(true);
		setFailedPosition(undefined);
		setStatus("Preparing export…");
		try {
			report(
				await exportPages(
					{ pipeline, baseName: filename.trim() || undefined },
					pages,
				),
			);
			if (clear) onClear();
		} catch (error) {
			if (error instanceof ExportFailure) {
				const { stage, stepId, stepIndex } = error.problem;
				const position =
					stepIndex ??
					[...pipeline.steps, pipeline.destination].findIndex(
						({ id }) => id === stepId,
					);
				if (stage === "format") setFailedPosition("format");
				else if (stage === "destination")
					setFailedPosition(pipeline.steps.length);
				else if (position >= 0) setFailedPosition(position);
			}
			report(
				error instanceof Error
					? error.message
					: "Could not export the scanned pages.",
				"error",
			);
		} finally {
			running.current = false;
			setBusy(false);
			onBusy(false);
		}
	}

	const summary =
		steps && workflowsLoaded
			? {
					name:
						savedWorkflow?.name ??
						t(workflowId ? "Workflow unavailable" : "Custom"),
					chain: [
						pipeline.format.toUpperCase(),
						...[...pipeline.steps, pipeline.destination].map(
							({ id }, index) => {
								const kind =
									index < pipeline.steps.length ? "processor" : "destination";
								const step = steps.find(
									(step) => step.id === id && step.kind === kind,
								);
								return t(step?.shortLabel ?? step?.label ?? id);
							},
						),
					].join(" → "),
				}
			: undefined;
	const actions = (
		<div className="export-action-pair">
			<Button
				icon={pipeline.destination.id === "download" ? Download : Play}
				variant="export"
				disabled={runDisabledNow}
				onClick={() => void run()}
			>
				{t(defaultButton)}
			</Button>
			<ConfirmButton
				variant="clear"
				disabled={runDisabledNow}
				onConfirm={() => void run(true)}
			>
				{t("{action} and Clear", { action: t(defaultButton) })}
			</ConfirmButton>
		</div>
	);

	return (
		<>
			{renderHeading(summary, steps && actions)}
			{loadError && (
				<p>
					{t(loadError)}{" "}
					<button type="button" onClick={() => void refresh()}>
						{t("Retry")}
					</button>
				</p>
			)}
			{steps ? (
				<>
					<div className="processing-toolbar">
						<label>
							{t("Workflow")}
							<select
								value={workflowId}
								disabled={busy}
								onChange={(event) => {
									updateParams((params) =>
										selectExportWorkflow(params, event.target.value),
									);
									setSaveName(undefined);
									setFailedPosition(undefined);
									setStatus("");
								}}
							>
								<option value="">{t("Custom export")}</option>
								{workflowId && !savedWorkflow && (
									<option value={workflowId}>{workflowId}</option>
								)}
								{workflows.map(({ id, name }) => (
									<option value={id} key={id}>
										{name}
									</option>
								))}
							</select>
						</label>
						<label>
							{t("Export filename")}
							<input
								maxLength={90}
								value={filename}
								disabled={busy}
								onChange={(event) =>
									updateParams((params) =>
										setParam(params, "filename", event.target.value),
									)
								}
							/>
						</label>
					</div>
					{!configured && workflowsLoaded && (
						<p role="status">
							{t(
								workflowId && !savedWorkflow
									? "The workflow in this link is unavailable."
									: "The export settings in this link are invalid.",
							)}
						</p>
					)}
					<PipelineEditor
						pipeline={pipeline}
						catalog={steps}
						change={(next) => {
							if (failedPosition !== undefined) setStatus("");
							setFailedPosition(undefined);
							updateParams((params) =>
								writeExportPipeline(params, next, savedWorkflow),
							);
						}}
						failedPosition={failedPosition}
						pageCount={pages.length || undefined}
						preferredImage={preferredImage}
						disabled={busy}
					/>
					{saveName !== undefined && (
						<form
							className="processing-toolbar processing-save"
							onSubmit={(event) => {
								event.preventDefault();
								void save();
							}}
						>
							<WorkflowName value={saveName} change={setSaveName} />
							<Button
								icon={Save}
								type="submit"
								variant="default"
								disabled={busy || !fileNameSchema.safeParse(saveName).success}
							>
								{t("Save")}
							</Button>
							<Button
								icon={X}
								variant="ghost"
								disabled={busy}
								onClick={() => setSaveName(undefined)}
							>
								{t("Cancel")}
							</Button>
						</form>
					)}
					<footer className="processing-footer">
						<p role={level === "error" ? "alert" : "status"}>{t(status)}</p>
						{saveName === undefined && (
							<Button
								icon={Save}
								disabled={!valid || busy}
								onClick={() => setSaveName("")}
							>
								{t("Save workflow…")}
							</Button>
						)}
						{actions}
					</footer>
				</>
			) : (
				!loadError && <p>{t("Loading processing…")}</p>
			)}
		</>
	);
}
