import { hc, type InferResponseType } from "hono/client";
import {
	ArrowUp,
	Check,
	ChevronDown,
	Crop,
	Download,
	ExternalLink,
	Eye,
	FileDown,
	FileInput,
	Files,
	FileText,
	FlipHorizontal2,
	FlipVertical2,
	FolderOpen,
	Layers,
	LoaderCircle,
	Redo2,
	RefreshCw,
	RotateCcw,
	RotateCw,
	ScanLine,
	Search,
	SlidersHorizontal,
	Trash2,
	Undo2,
	Workflow,
	X,
} from "lucide-react";
import {
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from "react";
import { createRoot } from "react-dom/client";
import { ActivityLog, useActivityLog } from "./activity-log.js";
import type { Api } from "./api.js";
import { AppShell, SectionShell } from "./app-shell.js";
import { useCropSelection } from "./crop-selection.js";
import { ExplorerShell } from "./explorer-shell.js";
import { canViewExportInline } from "./export-format.js";
import { LanguageControl, LanguageProvider, useText } from "./language.js";
import { LibraryNativePreview } from "./library-native-preview.js";
import { LibraryPdfPreview } from "./library-pdf-preview.js";
import {
	defaultEdit,
	type PageEdit,
	type ScanOrientation,
	scanOrientationSchema,
} from "./page-edit-types.js";
import { PageEditor } from "./page-editor.js";
import {
	type PaneRoute,
	paneHash,
	readPaneRoute,
	setAppParam,
	setParam,
} from "./page-route.js";
import { PageStrip } from "./page-strip.js";
import { type ExportPlan, exportPlanSchema } from "./processing-contracts.js";
import type { ExportSetup } from "./processing-screen.js";
import { responseError } from "./response-error.js";
import { ScanArea } from "./scan-area.js";
import {
	fitPaper,
	type GeometryOption,
	geometryValue,
	isGeometryOption,
	updateGeometry,
} from "./scan-geometry.js";
import {
	type Scanner,
	type ScannerOption,
	type ScanRequest,
	type SourceOptions,
	scanModes,
} from "./scanner.js";
import { acceptsOption } from "./scanner-profiles.js";
import {
	ActionMenu,
	Button,
	ConfirmButton,
	Disclosure,
	PanelDialog,
} from "./ui.js";
import { workbenchPageSchema } from "./workbench-types.js";
import "./web.css";

const client = hc<Api>(window.location.origin);
const ProcessingScreen = lazy(async () => ({
	default: (await import("./processing-screen.js")).ProcessingScreen,
}));
const ScanExport = lazy(async () => ({
	default: (await import("./processing-screen.js")).ScanExport,
}));

const storedPages = workbenchPageSchema.array();
type ScanPage = (typeof workbenchPageSchema)["_output"] & {
	url: string;
	preview?: string;
};
type SavedWorkbench = InferResponseType<
	typeof client.api.workbenches.$get,
	200
>[number];
type SavedFile = InferResponseType<typeof client.api.library.$get, 200>[number];
const fileFormats: Record<string, string> = {
	"application/pdf": "PDF",
	"application/zip": "ZIP",
	"image/png": "PNG",
	"image/jpeg": "JPEG",
	"image/tiff": "TIFF",
	"text/plain": "TXT",
};

const workbenchKey = "scanservts.workbench.v1";

function pageParams(page: Pick<ScanPage, "jobId" | "index">) {
	return { id: page.jobId, index: String(page.index) };
}

function originalUrl(
	page: Pick<ScanPage, "jobId" | "index">,
	size?: "thumbnail",
) {
	return client.api.jobs[":id"].pages[":index"].$url({
		param: pageParams(page),
		query: { size },
	}).href;
}

async function requestEdit(
	page: ScanPage,
	edit: PageEdit,
	signal: AbortSignal,
) {
	const response = await client.api.jobs[":id"].pages[":index"].edit.$post(
		{ param: pageParams(page), json: edit },
		{ init: { signal } },
	);
	if (!response.ok)
		throw new Error(
			await responseError(
				response,
				"Could not render the page edits. Try again or reset the edits.",
			),
		);
	return response.blob();
}

function loadPages(): ScanPage[] {
	try {
		const restored = storedPages.parse(
			JSON.parse(localStorage.getItem(workbenchKey) ?? "[]"),
		);
		return restored.map((page) => ({ ...page, url: originalUrl(page) }));
	} catch {
		return [];
	}
}

function PageThumbnail({ page, label }: { page: ScanPage; label: string }) {
	const [restored, setRestored] = useState<{ page: ScanPage; url: string }>();
	useEffect(() => {
		if (!page.edit || page.preview) return;
		const controller = new AbortController();
		let url: string | undefined;
		void requestEdit(page, page.edit, controller.signal)
			.then((blob) => {
				if (controller.signal.aborted) return;
				url = URL.createObjectURL(blob);
				setRestored({ page, url });
			})
			.catch(() => {});
		return () => {
			controller.abort();
			if (url) URL.revokeObjectURL(url);
		};
	}, [page]);
	return (
		<img
			src={page.preview ?? (restored?.page === page ? restored.url : page.url)}
			alt={label}
		/>
	);
}

type PageHistory = {
	past: ScanPage[][];
	present: ScanPage[];
	future: ScanPage[][];
};

const themes = ["system", "light", "dark"] as const;
const themeKey = "scanservts.theme";

function ThemeControl() {
	const t = useText();
	const [theme, setTheme] = useState(() => {
		const linked = new URLSearchParams(location.search).get("theme");
		const match = themes.find((value) => value === linked);
		if (match) return match;
		try {
			const stored = localStorage.getItem(themeKey);
			return themes.find((value) => value === stored) ?? "system";
		} catch {
			return "system";
		}
	});

	useEffect(() => {
		document.documentElement.dataset.theme = theme;
	}, [theme]);

	return (
		<label>
			{t("Theme")}
			<select
				value={theme}
				onChange={(event) => {
					const value = themes.find((item) => item === event.target.value);
					if (value) {
						setAppParam("theme", value);
						savePreference(themeKey, value);
						setTheme(value);
					}
				}}
			>
				<option value="system">{t("System")}</option>
				<option value="light">{t("Light")}</option>
				<option value="dark">{t("Dark")}</option>
			</select>
		</label>
	);
}

function InstallControl() {
	const t = useText();
	const [install, setInstall] = useState<() => Promise<unknown>>();
	useEffect(() => {
		function offer(event: Event) {
			if (!("prompt" in event) || typeof event.prompt !== "function") return;
			event.preventDefault();
			const prompt = event.prompt;
			setInstall(() => async () => prompt.call(event));
		}
		const installed = () => setInstall(undefined);
		window.addEventListener("beforeinstallprompt", offer);
		window.addEventListener("appinstalled", installed);
		return () => {
			window.removeEventListener("beforeinstallprompt", offer);
			window.removeEventListener("appinstalled", installed);
		};
	}, []);
	return install ? (
		<Button
			icon={Download}
			type="button"
			onClick={() => {
				setInstall(undefined);
				void install().catch(() => {});
			}}
		>
			{t("Install app")}
		</Button>
	) : null;
}

const activeScanKey = "scanservts.active-scan";
type ActiveScan = {
	id: string;
	mode: ScanRequest["mode"];
	exportPlan?: ExportPlan;
	clearAfterExport?: boolean;
	publishedPages?: number;
};

function readActiveScan(): ActiveScan | undefined {
	try {
		const scan = JSON.parse(sessionStorage.getItem(activeScanKey) ?? "null");
		if (typeof scan?.id === "string" && scanModes.includes(scan.mode))
			return {
				id: scan.id,
				mode: scan.mode,
				exportPlan: exportPlanSchema.safeParse(scan.exportPlan).data,
				clearAfterExport: scan.clearAfterExport === true,
				publishedPages: Number.isSafeInteger(scan.publishedPages)
					? Math.max(0, scan.publishedPages)
					: undefined,
			};
	} catch {
		// Browser storage is optional.
	}
}

function storeActiveScan(scan?: ActiveScan) {
	try {
		if (scan) sessionStorage.setItem(activeScanKey, JSON.stringify(scan));
		else sessionStorage.removeItem(activeScanKey);
	} catch {
		// The scan can still finish while this page is open.
	}
}

const scanOnTabKey = "scanservts.scan-on-tab";
const wideScannerLayout = "(min-width: 60rem)";

const scannerKey = "scanservts.scanner";
const sourceKey = (scannerId: string) => `scanservts.source.${scannerId}`;

function readPreference(key: string) {
	try {
		return localStorage.getItem(key) ?? "";
	} catch {
		return "";
	}
}

function savePreference(key: string, value: string) {
	try {
		localStorage.setItem(key, value);
	} catch {
		// The selection still applies for this visit.
	}
}

function driverKey(device: string, source: string) {
	return `scanservts.driver-options.${JSON.stringify([device, source])}`;
}

function readScannerOption(option: ScannerOption, raw: string) {
	if (option.kind === "choice") return raw;
	if (option.kind === "number") return raw.trim() ? Number(raw) : NaN;
	return raw === "true" ? true : raw === "false" ? false : undefined;
}

function readDriverPreferences(key: string): Record<string, unknown> {
	try {
		const value: unknown = JSON.parse(readPreference(key) || "{}");
		if (value && typeof value === "object" && !Array.isArray(value))
			return Object.fromEntries(Object.entries(value));
	} catch {
		// Capabilities supply defaults when saved settings cannot be read.
	}
	return {};
}

function historyPaneIndex(): number | undefined {
	const index = window.history.state?.scanservPaneIndex;
	return typeof index === "number" && Number.isSafeInteger(index)
		? index
		: undefined;
}

function paneHistoryState(index: number) {
	return { ...window.history.state, scanservPaneIndex: index };
}

const emptyParams = new URLSearchParams();

function ScanScreen() {
	const t = useText();
	const [route, setRoute] = useState(
		() => readPaneRoute(window.location.hash).page,
	);
	const [paramsByPage, setParamsByPage] = useState(() => {
		const { page, params } = readPaneRoute(window.location.hash);
		return { [page]: params } as Partial<Record<PaneRoute, URLSearchParams>>;
	});
	const paramsRef = useRef(paramsByPage);
	const activeRoute = useRef(route);
	const routeParams = paramsByPage[route] ?? emptyParams;
	const scanParams = paramsByPage.scan ?? emptyParams;
	const fileParams = paramsByPage.files ?? emptyParams;
	const updateParams = useCallback(
		(page: PaneRoute, update: (params: URLSearchParams) => void) => {
			const previous = paramsRef.current[page];
			const params = new URLSearchParams(previous);
			update(params);
			if (params.toString() === (previous?.toString() ?? "")) return;
			paramsRef.current = { ...paramsRef.current, [page]: params };
			if (
				activeRoute.current === page &&
				window.location.hash === paneHash(page, previous)
			)
				window.history.replaceState(
					window.history.state,
					"",
					paneHash(page, params),
				);
			setParamsByPage(paramsRef.current);
		},
		[],
	);
	const updateScan = useCallback(
		(update: (params: URLSearchParams) => void) => updateParams("scan", update),
		[updateParams],
	);
	const routeIndex = useRef(historyPaneIndex() ?? 0);
	const lastLibraryRoute = useRef<"files" | "projects">(
		route === "projects" ? route : "files",
	);
	const inLibrary = route === "files" || route === "projects";
	const inProcessing = route === "workflows" || route === "steps";
	const view = inLibrary ? "library" : inProcessing ? "processing" : "scan";
	const librarySection = inLibrary ? route : lastLibraryRoute.current;
	const lastProcessingRoute = useRef<"workflows" | "steps">(
		route === "steps" ? "steps" : "workflows",
	);
	const device = scanParams.get("device");
	const scanOnFeed = scanParams.get("scanOnFeed") === "true";
	const [scanOnTab, setScanOnTab] = useState(
		() => readPreference(scanOnTabKey) === "true",
	);

	function changeScanOnTab(enabled: boolean) {
		setScanOnTab(enabled);
		savePreference(scanOnTabKey, String(enabled));
	}

	const [scanners, setScanners] = useState<Scanner[]>([]);
	const [wide, setWide] = useState(() => matchMedia(wideScannerLayout).matches);
	useEffect(() => {
		const media = matchMedia(wideScannerLayout);
		const sync = () => setWide(media.matches);
		media.addEventListener("change", sync);
		return () => media.removeEventListener("change", sync);
	}, []);
	const [discovering, setDiscovering] = useState(true);
	const [readingCapabilities, setReadingCapabilities] = useState(false);
	const [{ message: scannerStatus, level: scannerLevel }, setScannerFeedback] =
		useState<{
			message: string;
			level?: "warning" | "error";
		}>({ message: "" });
	const setScannerStatus = useCallback(
		(message: string) => setScannerFeedback({ message }),
		[],
	);
	const rememberedScanner = readPreference(scannerKey);
	const scannerId =
		device ??
		(scanners.some(({ id }) => id === rememberedScanner)
			? rememberedScanner
			: (scanners[0]?.id ?? ""));
	const source = scanParams.get("source");
	const sourceId =
		source ?? (device === null ? readPreference(sourceKey(scannerId)) : "");
	const driverPreferencesKey = driverKey(scannerId, sourceId);
	const [capabilities, setCapabilities] = useState<{
		scannerId: string;
		sources: SourceOptions[];
	}>();
	const sources =
		capabilities?.scannerId === scannerId ? capabilities.sources : undefined;
	const selectedSource = sources?.find(({ id }) => id === sourceId);
	const feederSource = selectedSource?.duplex || selectedSource?.feeder;
	const continuousSupported =
		feederSource &&
		scanners.some(({ id, continuous }) => id === scannerId && continuous);
	const feedArmed = scanOnFeed && continuousSupported;
	const driverOptions = selectedSource?.options ?? undefined;
	const { options, invalidOption } = useMemo(() => {
		const fields = driverOptions ?? [];
		let invalidOption = Boolean(
			driverOptions &&
				[...scanParams.keys()].some(
					(key) =>
						key.startsWith("option.") &&
						!fields.some(({ id }) => id === key.slice(7)),
				),
		);
		const options = Object.fromEntries(
			fields.map((option) => {
				const raw = scanParams.get(`option.${option.id}`);
				if (raw === null) return [option.id, option.default];
				const value = readScannerOption(option, raw);
				if (value !== undefined && acceptsOption(option, value))
					return [option.id, value];
				invalidOption = true;
				return [option.id, option.default];
			}),
		);
		return { options, invalidOption };
	}, [scanParams, driverOptions]);
	function setOptions(values: ScanRequest["options"]) {
		if (!driverOptions) return;
		updateScan((params) => {
			for (const { id, default: fallback } of driverOptions) {
				const key = `option.${id}`;
				if (Object.hasOwn(values, id) && values[id] !== fallback)
					params.set(key, String(values[id]));
				else params.delete(key);
			}
		});
	}
	const activity = useActivityLog();
	const recordActivity = activity.record;
	const [scanStatus, setScanStatus] = useState("");
	const [previewStatus, setPreviewStatus] = useState("");
	const [importNotice, setImportNotice] = useState<{
		message: string;
		level: "warning" | "error";
	}>();
	const [{ message: libraryStatus, level: libraryLevel }, setLibraryFeedback] =
		useState<{ message: string; level?: "info" | "error" }>({ message: "" });
	const setLibraryStatus = (message: string) => setLibraryFeedback({ message });
	const [dialogStatus, setDialogStatus] = useState("");
	const [exportNotice, setExportNotice] = useState("");
	const ratio = Number(scanParams.get("ratio"));
	const crop = Number(scanParams.get("crop"));
	const autoCropPasses = [1, 2, 3].includes(crop) ? crop : 0;
	const [startingMode, setStartingMode] = useState<ScanRequest["mode"]>();
	const startingRef = useRef(false);
	const [activeScan, setActiveScan] = useState(readActiveScan);
	const feedProgress = useRef<{ id: string; count: number }>(null);
	const [cancellation, setCancellation] = useState<{
		id: string;
		failed?: boolean;
	}>();
	const [runningScans, setRunningScans] = useState<
		(ActiveScan & { scannerId: string; pageCount: number })[]
	>([]);

	const [fittingPreview, setFittingPreview] = useState(false);
	const capturing = Boolean(startingMode || activeScan);
	const busy = capturing || fittingPreview;
	const capturingFeed = (activeScan?.mode ?? startingMode) === "continuous";
	const jobId = activeScan?.id;
	const cancelState = cancellation?.id === jobId ? cancellation : undefined;
	const cancelling = Boolean(cancelState && !cancelState.failed);
	const [scanProgress, setScanProgress] = useState<{
		id: string;
		pageCount: number;
	}>();
	const capturedSoFar =
		scanProgress && activeScan?.id === scanProgress.id
			? scanProgress.pageCount
			: 0;

	const [preview, setPreview] = useState<ScanPage>();
	const previewFigure = useRef<HTMLElement>(null);
	const paneValue = scanParams.get("pane");
	const pane =
		paneValue === "preview" || paneValue === "pages" ? paneValue : undefined;
	const setPane = useCallback(
		(pane: "preview" | "pages") =>
			updateScan((params) => params.set("pane", pane)),
		[updateScan],
	);
	const angle = scanParams.get("angle");
	const mirror = scanParams.get("mirror") === "true";
	const flip = scanParams.get("flip") === "true";
	const orientation = useMemo(
		() =>
			angle || mirror || flip
				? scanOrientationSchema.safeParse({
						angle: Number(angle),
						mirror,
						flip,
					}).data
				: undefined,
		[angle, mirror, flip],
	);
	function setOrientation(value?: ScanOrientation) {
		updateScan((params) => {
			setParam(params, "angle", value?.angle ? String(value.angle) : undefined);
			setParam(params, "mirror", value?.mirror ? "true" : undefined);
			setParam(params, "flip", value?.flip ? "true" : undefined);
		});
	}
	const orientedPreview = useMemo(
		() =>
			preview && {
				...preview,
				edit: orientation ? { ...defaultEdit, ...orientation } : undefined,
			},
		[preview, orientation],
	);
	function changeOrientation(change: Partial<ScanOrientation>) {
		setOrientation({
			angle: 0,
			mirror: false,
			flip: false,
			...orientation,
			...change,
		});
	}

	const [selectionPage, setSelectionPage] = useState<string>();
	const selectingPreview =
		preview !== undefined && selectionPage === preview.id;
	const previewGeometry = useRef<{
		id: string;
		fields: GeometryOption[];
		values: ScanRequest["options"];
	}>(null);
	const [history, setHistory] = useState<PageHistory>(() => ({
		past: [],
		present: loadPages(),
		future: [],
	}));
	const pages = history.present;
	const recoverWorkbench = useEffectEvent(async (signal: AbortSignal) => {
		const ids = [...new Set(pages.map(({ jobId }) => jobId))];
		const missing = await Promise.all(
			ids.map(async (id) => {
				const response = await client.api.jobs[":id"]
					.$get({ param: { id } }, { init: { signal } })
					.catch(() => undefined);
				return response?.status === 410 ? id : undefined;
			}),
		);
		if (signal.aborted || !missing.some(Boolean)) return;
		const expired = new Set(missing);
		const retain = (snapshot: ScanPage[]) =>
			snapshot.filter(({ jobId }) => !expired.has(jobId));
		setHistory(({ past, present, future }) => ({
			past: past.map(retain),
			present: retain(present),
			future: future.map(retain),
		}));
		recordActivity("Some scan pages are no longer available.", "warning");
	});
	useEffect(() => {
		if (view !== "scan") return;
		const controller = new AbortController();
		const recover = () => {
			if (!document.hidden) void recoverWorkbench(controller.signal);
		};
		recover();
		document.addEventListener("visibilitychange", recover);
		return () => {
			controller.abort();
			document.removeEventListener("visibilitychange", recover);
		};
	}, [view]);
	const showingPages =
		(pane ?? (pages.length ? "pages" : "preview")) === "pages";
	useEffect(() => {
		if (preview && !showingPages && matchMedia("(width < 45rem)").matches)
			previewFigure.current?.scrollIntoView({ block: "nearest" });
	}, [preview, showingPages]);
	const { cropHost: previewCropHost, selectedCrop: selectedPreviewCrop } =
		useCropSelection(
			view === "scan" && !showingPages && selectingPreview
				? preview?.url
				: undefined,
		);

	const savedPreviews = useRef(new Set<string>());

	useEffect(() => {
		try {
			localStorage.setItem(
				workbenchKey,
				JSON.stringify(
					pages.map(({ id, jobId, index, edit }) => ({
						id,
						jobId,
						index,
						edit,
					})),
				),
			);
		} catch {
			recordActivity(
				"Could not save this workbench in the browser.",
				"warning",
			);
		}
	}, [pages, recordActivity]);

	const setPages = useCallback((update: (pages: ScanPage[]) => ScanPage[]) => {
		setHistory(({ past, present, future }) => {
			const next = update(present);
			if (next === present) return { past, present, future };
			return { past: [...past.slice(-19), present], present: next, future: [] };
		});
	}, []);

	function undo() {
		setHistory(({ past, present, future }) => {
			const previous = past.at(-1);
			if (!previous) return { past, present, future };
			return {
				past: past.slice(0, -1),
				present: previous,
				future: [present, ...future],
			};
		});
	}

	function redo() {
		setHistory(({ past, present, future }) => {
			const [next, ...remaining] = future;
			if (!next) return { past, present, future };
			return { past: [...past, present], present: next, future: remaining };
		});
	}

	useEffect(() => {
		const retained = new Set(
			[...history.past, history.present, ...history.future].flatMap(
				(snapshot) => snapshot.map((page) => page.preview),
			),
		);
		for (const url of savedPreviews.current) {
			if (!retained.has(url)) {
				URL.revokeObjectURL(url);
				savedPreviews.current.delete(url);
			}
		}
	}, [history]);

	useEffect(() => {
		const previews = savedPreviews.current;
		return () => {
			for (const url of previews) URL.revokeObjectURL(url);
			previews.clear();
		};
	}, []);
	const [workflows, setWorkflows] = useState<{ id: string; label: string }[]>(
		[],
	);
	const [savedFiles, setLibraryFiles] = useState<SavedFile[]>();
	const libraryFiles = savedFiles ?? [];
	const fileQuery = fileParams.get("q") ?? "";
	const selectedFile = fileParams.get("file") ?? "";
	function setSelectedFile(id: string) {
		updateParams("files", (params) => setParam(params, "file", id));
	}
	const activeFile = libraryFiles.find(({ id }) => id === selectedFile);
	const matchingFiles = libraryFiles.filter(({ name }) =>
		name.toLocaleLowerCase().includes(fileQuery.trim().toLocaleLowerCase()),
	);
	const [fileDialog, setFileDialog] = useState<"send">();
	const [fileBusy, setFileBusy] = useState(false);

	const scannerSetupOpen = scanParams.get("setup") === "true";
	const advancedOpen = scanParams.get("advanced") === "true";
	function toggleScanPanel(key: "setup" | "advanced") {
		updateScan((params) =>
			setParam(params, key, params.get(key) === "true" ? undefined : "true"),
		);
	}
	const [libraryLoading, setLibraryLoading] = useState(false);
	const [libraryError, setLibraryError] = useState(false);
	const [importing, setImporting] = useState(false);
	const [exporting, setExporting] = useState(false);
	const [exportSetup, setExportSetup] = useState<ExportSetup>();
	const currentExportSetup =
		exportSetup?.params === scanParams ? exportSetup : undefined;
	const exportHeading = useRef<HTMLHeadingElement>(null);
	function renderExportHeading(
		summary?: { name: string; chain: string },
		actions?: ReactNode,
	) {
		return (
			<header className="scan-export-header">
				<div className="scan-export-title">
					<h2 id="scan-export-heading" ref={exportHeading} tabIndex={-1}>
						{t("Export")}
					</h2>
					{summary && (
						<span className="scan-export-summary">
							<strong>{summary.name}</strong> ({summary.chain})
						</span>
					)}
				</div>
				{actions}
			</header>
		);
	}
	const importInput = useRef<HTMLInputElement>(null);
	const saveEditsButton = useRef<HTMLButtonElement>(null);
	const [savedWorkbenches, setSavedWorkbenches] = useState<SavedWorkbench[]>(
		[],
	);
	const selectedProject = paramsByPage.projects?.get("project") ?? "";
	const activeProject = savedWorkbenches.find(
		({ id }) => id === selectedProject,
	);
	function setSelectedProject(id: string) {
		updateParams("projects", (params) => setParam(params, "project", id));
	}

	const [workbenchName, setWorkbenchName] = useState("");
	const [saveProjectOpen, setSaveProjectOpen] = useState(false);
	const [projectsLoading, setProjectsLoading] = useState(false);
	const [projectsError, setProjectsError] = useState(false);
	const [workingWithSave, setWorkingWithSave] = useState(false);

	const editingId = scanParams.get("page");
	function setEditingId(id?: string) {
		updateScan((params) => setParam(params, "page", id));
	}
	const [editorDirty, setEditorDirty] = useState(false);
	const dirtyPage = useRef<string>(undefined);
	const [editorPreviewHeight, setEditorPreviewHeight] = useState<number>();
	const updateEditorDirty = useCallback((dirty: boolean) => {
		setEditorDirty(dirty);
		if (!dirty) {
			dirtyPage.current = undefined;
			setExportNotice("");
		}
	}, []);
	const editing = pages.find((page) => page.id === editingId) ?? pages[0];
	const editedPageId = editing?.id;
	const updatePageDirty = useCallback(
		(dirty: boolean) => {
			if (dirty) dirtyPage.current = editedPageId;
			updateEditorDirty(dirty);
		},
		[editedPageId, updateEditorDirty],
	);
	const activeNumber = pages.findIndex((page) => page.id === editing?.id) + 1;

	function allowLeavingEdit() {
		if (editorDirty && !window.confirm(t("Discard unsaved page edits?")))
			return false;
		updateEditorDirty(false);
		return true;
	}

	const clearExported = useCallback(
		(exported: ScanPage[]) => {
			const snapshot = new Set(exported);
			const preserve = dirtyPage.current;
			setPages((current) => {
				const remaining = current.filter(
					(page) => page.id === preserve || !snapshot.has(page),
				);
				return remaining.length === current.length ? current : remaining;
			});
		},
		[setPages],
	);

	function selectPage(id: string) {
		if (id !== editing?.id && allowLeavingEdit()) setEditingId(id);
	}

	function activateRoute(next: PaneRoute) {
		if (next === "files" || next === "projects")
			lastLibraryRoute.current = next;
		if (next === "steps" || next === "workflows")
			lastProcessingRoute.current = next;
		activeRoute.current = next;
		setRoute(next);
		setFileDialog(undefined);
		setSaveProjectOpen(false);
	}

	function pushRoute(next: PaneRoute) {
		const hash = paneHash(next, paramsRef.current[next]);
		if (window.location.hash === hash) return;
		routeIndex.current += 1;
		window.history.pushState(paneHistoryState(routeIndex.current), "", hash);
		activateRoute(next);
	}

	function navigate(next: PaneRoute) {
		if (next === route || !allowLeavingEdit()) return;
		setLibraryStatus("");
		pushRoute(next);
	}

	const syncRoute = useEffectEvent(() => {
		const { page: next, params } = readPaneRoute(window.location.hash);
		const hash = paneHash(next, params);
		const index = historyPaneIndex();
		if (
			(next !== route ||
				(next === "scan" &&
					(params.get("page") !== editingId ||
						params.get("pane") !== paneValue))) &&
			!allowLeavingEdit()
		) {
			// Reverse a cancelled history traversal without dropping Forward entries.
			if (index !== undefined && index !== routeIndex.current)
				window.history.go(routeIndex.current - index);
			else
				window.history.replaceState(
					paneHistoryState(routeIndex.current),
					"",
					paneHash(route, paramsRef.current[route]),
				);
			return;
		}
		routeIndex.current = index ?? routeIndex.current + 1;
		if (window.location.hash !== hash || index === undefined)
			window.history.replaceState(
				paneHistoryState(routeIndex.current),
				"",
				hash,
			);
		paramsRef.current = { ...paramsRef.current, [next]: params };
		setParamsByPage(paramsRef.current);
		if (next !== route) {
			setLibraryStatus("");
			activateRoute(next);
		}
	});

	useEffect(() => {
		window.history.replaceState(
			paneHistoryState(routeIndex.current),
			"",
			paneHash(activeRoute.current, paramsRef.current[activeRoute.current]),
		);
		const handleHashChange = () => syncRoute();
		window.addEventListener("hashchange", handleHashChange);
		return () => window.removeEventListener("hashchange", handleHashChange);
	}, []);

	const loadRoute = useEffectEvent((next: PaneRoute) => {
		if (next === "files") void loadSavedFiles();
		else if (next === "projects") void listWorkbenches();
	});

	useEffect(() => {
		loadRoute(route);
	}, [route]);

	const renderEdit = useCallback(
		async (edit: PageEdit, signal: AbortSignal) => {
			if (!editing) throw new Error("Page not selected");
			return requestEdit(editing, edit, signal);
		},
		[editing],
	);

	function movePage(index: number, offset: number) {
		setEditingId(editing?.id);
		setPages((current) => {
			const destination = index + offset;
			if (!current[index] || destination < 0 || destination >= current.length)
				return current;
			const reordered = [...current];
			const [page] = reordered.splice(index, 1);
			reordered.splice(destination, 0, page);
			return reordered;
		});
	}

	function reorderPages(order: string) {
		setEditingId(editing?.id);
		setPages((current) => {
			if (order === "reverse") return current.toReversed();
			if (order === "split")
				return [
					...current.filter((_, index) => index % 2 === 0),
					...current.filter((_, index) => index % 2 === 1),
				];
			if (order === "swap")
				return current.map((page, index) => current[index ^ 1] ?? page);
			if (order !== "interleave" && order !== "interleave-reverse")
				return current;
			const middle = Math.ceil(current.length / 2);
			const back = current.slice(middle);
			if (order === "interleave-reverse") back.reverse();
			return current
				.slice(0, middle)
				.flatMap((page, index) =>
					index < back.length ? [page, back[index]] : [page],
				);
		});
	}

	useEffect(() => {
		const controller = new AbortController();
		void client.api.workflows
			.$get(undefined, { init: { signal: controller.signal } })
			.then(async (response) => {
				if (response.ok && !controller.signal.aborted)
					setWorkflows(await response.json());
			})
			.catch(() => {});
		return () => controller.abort();
	}, []);

	const reportScanner = useCallback(
		(message: string, level: "warning" | "error") => {
			setScannerFeedback({ message, level });
			recordActivity(message, level);
		},
		[recordActivity],
	);

	useEffect(() => {
		if (!discovering) return;
		const controller = new AbortController();
		void client.api.scanners
			.$get(undefined, { init: { signal: controller.signal } })
			.then(async (response) => {
				if (controller.signal.aborted) return;
				if (!response.ok) {
					const message = await responseError(
						response,
						"Could not load scanners",
					);
					if (!controller.signal.aborted) reportScanner(message, "error");
					return;
				}
				const devices = await response.json();
				if (controller.signal.aborted) return;
				setScanners(devices);
				if (devices.length) setScannerStatus("");
				else reportScanner("No scanners found", "warning");
			})
			.catch(() => {
				if (!controller.signal.aborted)
					reportScanner("Could not load scanners", "error");
			})
			.finally(() => {
				if (!controller.signal.aborted) setDiscovering(false);
			});
		return () => controller.abort();
	}, [discovering, reportScanner, setScannerStatus]);

	const configureDevice = useEffectEvent(
		(availableSources: SourceOptions[]) => {
			if (!selectedSource && source) return;
			const selection =
				selectedSource ??
				availableSources.find(({ options }) => options !== null) ??
				availableSources[0];
			const selectedId = selection?.id ?? "";
			const remembered =
				device === null && source === null
					? readDriverPreferences(driverKey(scannerId, selectedId))
					: {};
			updateScan((params) => {
				params.set("device", scannerId);
				setParam(params, "source", selectedId);
				for (const option of selection?.options ?? []) {
					const value = remembered[option.id];
					if (
						!params.has(`option.${option.id}`) &&
						!isGeometryOption(option) &&
						acceptsOption(option, value) &&
						value !== option.default
					)
						params.set(`option.${option.id}`, String(value));
				}
			});
		},
	);
	const deviceAvailable = scanners.some(({ id }) => id === scannerId);
	const loadingDevice = deviceAvailable && readingCapabilities;

	useEffect(() => {
		if (sources && !discovering && (!device || !source))
			configureDevice(sources);
	}, [sources, device, source, discovering]);

	useEffect(() => {
		if (!deviceAvailable || discovering) return;
		const controller = new AbortController();
		setReadingCapabilities(true);
		void client.api.scanners[":id"]["source-options"]
			.$get(
				{ param: { id: scannerId } },
				{ init: { signal: controller.signal } },
			)
			.then(async (response) => {
				if (controller.signal.aborted) return;
				if (response.status !== 200) {
					const message = await responseError(
						response,
						"Could not load scanner settings",
					);
					if (!controller.signal.aborted) reportScanner(message, "error");
					return;
				}
				const sources = await response.json();
				if (controller.signal.aborted) return;
				setCapabilities({ scannerId, sources });
			})
			.catch(() => {
				if (!controller.signal.aborted)
					reportScanner("Could not load scanner settings", "error");
			})
			.finally(() => {
				if (!controller.signal.aborted) setReadingCapabilities(false);
			});
		return () => controller.abort();
	}, [scannerId, discovering, deviceAvailable, reportScanner]);

	function changeDevice(scanner: string, id: string) {
		if (scanner !== scannerId) setCapabilities(undefined);
		setPreview(undefined);
		setOrientation(undefined);
		updateScan((params) => {
			params.set("device", scanner);
			setParam(params, "source", id);
			params.delete("unit");
			params.delete("ratio");
			for (const key of new Set(params.keys())) {
				if (key.startsWith("option.")) params.delete(key);
			}
			for (const [key, value] of Object.entries(
				readDriverPreferences(driverKey(scanner, id)),
			)) {
				params.set(`option.${key}`, String(value));
			}
		});
		setScannerStatus("");
		setPreviewStatus("");
	}
	const sourceAvailable = driverOptions !== undefined;
	const setupError =
		!discovering && device && !deviceAvailable
			? "The scanner in this link is unavailable."
			: sources && !selectedSource && source
				? "The scan source in this link is unavailable."
				: selectedSource?.options === null
					? "Could not read settings for this source. Try refreshing scanners."
					: scanOnFeed && sourceAvailable && !continuousSupported
						? "Scan feed requires a feeder with a paper sensor."
						: invalidOption
							? "Some scanner options in this link are unavailable."
							: "";

	const exportCaptured = useCallback(
		async (plan: ExportPlan, captured: ScanPage[], clear: boolean) => {
			setExporting(true);
			setScannerStatus("Preparing export…");
			try {
				const { exportPages } = await import("./processing-screen.js");
				const message = await exportPages(
					plan,
					captured.map(({ jobId, index, edit }) => ({ jobId, index, edit })),
				);
				if (clear) clearExported(captured);
				setScannerStatus(message);
				recordActivity(message);
			} catch (error) {
				reportScanner(
					error instanceof Error
						? error.message
						: "Could not export the scanned pages.",
					"error",
				);
			} finally {
				setExporting(false);
			}
		},
		[clearExported, recordActivity, reportScanner, setScannerStatus],
	);

	const capturedMessage = useEffectEvent((number: number) =>
		t("Captured {number} pages.", { number }),
	);
	useEffect(() => {
		if (!activeScan) return;
		const scan = activeScan;
		const { id, mode, exportPlan, clearAfterExport } = scan;
		let published =
			feedProgress.current?.id === id
				? feedProgress.current.count
				: (activeScan.publishedPages ?? 0);
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout>;
		let failures = 0;
		function finish() {
			storeActiveScan();
			if (mode === "continuous")
				updateScan((params) => params.delete("scanOnFeed"));
			setActiveScan(undefined);
			setCancellation(undefined);
			setScanProgress(undefined);
			setScanStatus("");
		}
		async function poll() {
			try {
				const response = await client.api.jobs[":id"].$get(
					{ param: { id } },
					{ init: { signal: controller.signal } },
				);
				if (controller.signal.aborted) return;
				if (response.status === 404 || response.status === 410) {
					reportScanner("This scan is no longer available.", "error");
					finish();
					return;
				}
				if (response.status !== 200)
					throw new Error("Could not read scan progress.");
				const job = await response.json();
				if (controller.signal.aborted) return;
				failures = 0;
				if (job.state === "scanning") {
					if (mode !== "preview")
						setScanProgress({ id, pageCount: job.pageCount });
					setScanStatus(
						mode === "preview"
							? "Capturing preview…"
							: "waitingForPaper" in job && job.waitingForPaper
								? "Waiting for a sheet… {number} captured"
								: "Scanning… {number} captured",
					);
					timer = setTimeout(() => void poll(), 300);
					if (mode !== "continuous") return;
				}
				const result = Array.from(
					{ length: job.pageCount - published },
					(_, offset) => {
						const index = published + offset;
						const page = { id: `${id}-${index}`, jobId: id, index };
						return {
							...page,
							url: originalUrl(page),
							edit:
								job.crops[index] || job.orientation
									? {
											...defaultEdit,
											...job.orientation,
											crop: job.crops[index],
										}
									: undefined,
						};
					},
				);
				if (mode === "preview") {
					setPreview(result[0]);
				} else if (result.length) {
					setPane("pages");
					setPages((current) => {
						const fresh = result.filter(
							(page) => !current.some((item) => item.id === page.id),
						);
						return fresh.length ? [...current, ...fresh] : current;
					});
					if (mode === "continuous" && job.state === "scanning") {
						published = job.pageCount;
						feedProgress.current = { id, count: published };
						storeActiveScan({ ...scan, publishedPages: published });
					}
				}
				if (job.state === "scanning") return;
				const message =
					job.state === "failed"
						? (job.error ?? "Scan failed.")
						: job.state === "cancelled"
							? (job.error ?? "Scan cancelled.")
							: mode === "preview"
								? "Preview ready."
								: capturedMessage(job.pageCount);
				if (job.state === "failed") reportScanner(message, "error");
				else {
					if (job.state === "cancelled") setScannerStatus(message);
					recordActivity(message);
				}
				finish();
				if (job.state === "done" && result.length && exportPlan)
					void exportCaptured(exportPlan, result, clearAfterExport === true);
			} catch {
				if (controller.signal.aborted) return;
				const message = "Waiting to reconnect to the scanner server…";
				setScanStatus(message);
				if (!failures) recordActivity(message, "warning");
				timer = setTimeout(
					() => void poll(),
					Math.min(5000, 500 * 2 ** Math.min(failures++, 4)),
				);
			}
		}

		void poll();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [
		activeScan,
		setPages,
		setPane,
		reportScanner,
		recordActivity,
		exportCaptured,
		updateScan,
		setScannerStatus,
	]);

	function clearAutoStart(startFeed = false) {
		updateScan((params) => {
			params.delete("autostart");
			params.delete("autostartexport");
			if (startFeed) params.set("scanOnFeed", "true");
		});
	}

	async function scan(
		mode: ScanRequest["mode"],
		fullArea = false,
		exportPlan?: ExportPlan,
		clearAfterExport = false,
	) {
		if (
			busy ||
			(mode === "continuous"
				? !continuousSupported || invalidOption || exporting
				: feedArmed) ||
			startingRef.current ||
			!driverOptions ||
			!deviceAvailable ||
			!sourceAvailable
		)
			return;
		startingRef.current = true;
		clearAutoStart(mode === "continuous");
		const fields = driverOptions.filter(isGeometryOption);
		let scanOptions = options;
		if (fullArea) {
			const width = fields.find((field) => field.id === "-x")?.max;
			const height = fields.find((field) => field.id === "-y")?.max;
			if (width && height)
				scanOptions = fitPaper(fields, options, { width, height });
		}
		setStartingMode(mode);
		setScannerStatus("");
		setPreviewStatus("");
		setScanStatus("Starting scan…");
		let accepted = false;
		try {
			const response = await client.api.scans.$post({
				json: {
					scannerId,
					sourceId,
					options: scanOptions,
					orientation,
					mode,
					autoCropPasses: autoCropPasses || undefined,
				},
			});
			if (response.status === 503) {
				setScanStatus("");
				reportScanner(
					await responseError(
						response,
						"Scanner backend is unavailable. Try refreshing scanners.",
					),
					"error",
				);
				return;
			}
			if (response.status === 409) {
				setScanStatus("");
				reportScanner(
					"Scanner is busy. Wait for the current scan to finish.",
					"warning",
				);
				return;
			}
			if (response.status !== 202)
				throw new Error(
					await responseError(
						response,
						"Could not start the scan. Check the scanner and settings.",
					),
				);
			const { id } = await response.json();
			if (mode === "preview") {
				previewGeometry.current = {
					id,
					fields,
					values: scanOptions,
				};
				setPane("preview");
			}
			const scan = { id, mode, exportPlan, clearAfterExport };
			storeActiveScan(scan);
			setActiveScan(scan);
			accepted = true;
		} catch (error) {
			setScanStatus("");
			reportScanner(
				error instanceof Error ? error.message : "Scan failed.",
				"error",
			);
		} finally {
			if (!accepted && mode === "continuous")
				updateScan((params) => params.delete("scanOnFeed"));
			startingRef.current = false;
			setStartingMode(undefined);
		}
	}

	function applyPreviewArea(crop: NonNullable<PageEdit["crop"]>) {
		const geometry = previewGeometry.current;
		if (!preview || !geometry || geometry.id !== preview.jobId) return;
		const { fields, values } = geometry;
		const left = fields.find((field) => field.id === "-l");
		const top = fields.find((field) => field.id === "-t");
		const width = fields.find((field) => field.id === "-x");
		const height = fields.find((field) => field.id === "-y");
		if (!left || !top || !width || !height) return;
		const w = geometryValue(values, width);
		const h = geometryValue(values, height);
		let next = updateGeometry(
			fields,
			options,
			left,
			geometryValue(values, left) + crop.x * w,
		);
		next = updateGeometry(
			fields,
			next,
			top,
			geometryValue(values, top) + crop.y * h,
		);
		next = updateGeometry(fields, next, width, crop.width * w);
		setOptions(updateGeometry(fields, next, height, crop.height * h));
		setPreviewStatus("Scan area fitted to the preview.");
		recordActivity("Scan area fitted to the preview.");
		setSelectionPage(undefined);
	}

	async function fitPreviewArea() {
		const geometry = previewGeometry.current;
		if (!preview || !geometry || geometry.id !== preview.jobId || busy) return;
		setFittingPreview(true);
		setPreviewStatus("");
		try {
			const response = await client.api.jobs[":id"].pages[":index"][
				"auto-crop"
			].$post({
				param: pageParams(preview),
				json: defaultEdit,
			});
			if (response.status !== 200) throw new Error();
			const { crop } = await response.json();
			if (!crop) {
				const message =
					"No clear document boundary. Adjust the scan area manually.";
				setPreviewStatus(message);
				recordActivity(message, "warning");
				return;
			}
			applyPreviewArea(crop);
		} catch {
			const message = "Could not detect a document boundary.";
			setPreviewStatus(message);
			recordActivity(message, "error");
		} finally {
			setFittingPreview(false);
		}
	}

	async function refreshRunningScans() {
		try {
			const response = await client.api.scans.active.$get();
			if (!response.ok) throw new Error();
			setRunningScans(await response.json());
		} catch {
			reportScanner("Could not load active scans.", "error");
		}
	}

	const loadRunningScans = useEffectEvent(() => {
		void refreshRunningScans();
	});
	useEffect(() => {
		if (wide && view === "scan" && !busy) loadRunningScans();
	}, [wide, view, busy]);

	function reconnect(scan: ActiveScan) {
		if (busy) return;
		storeActiveScan(scan);
		setActiveScan(scan);
		if (scan.mode === "preview") setPane("preview");
		pushRoute("scan");
	}

	async function cancel() {
		if (!jobId || cancelling) return;
		setCancellation({ id: jobId });
		try {
			const response = await client.api.jobs[":id"].cancel.$post({
				param: { id: jobId },
			});
			if (!response.ok) throw new Error();
		} catch {
			setCancellation((current) =>
				current?.id === jobId ? { id: jobId, failed: true } : current,
			);
			recordActivity("Could not cancel the scan.", "error");
		}
	}

	async function listWorkbenches() {
		setProjectsLoading(true);
		setProjectsError(false);
		try {
			const response = await client.api.workbenches.$get();
			if (!response.ok) throw new Error();
			setSavedWorkbenches(await response.json());
		} catch {
			setProjectsError(true);
			recordActivity("Could not load scan projects.", "error");
		} finally {
			setProjectsLoading(false);
		}
	}

	function openSaveProject() {
		setDialogStatus("");
		setSaveProjectOpen(true);
	}

	async function saveWorkbench() {
		setWorkingWithSave(true);
		setDialogStatus("");
		try {
			const response = await client.api.workbenches.$post({
				json: {
					name: workbenchName.trim(),
					pages: pages.map(({ id, jobId, index, edit }) => ({
						id,
						jobId,
						index,
						edit,
					})),
				},
			});
			if (response.status !== 201)
				throw new Error(
					await responseError(response, "Could not save this project."),
				);
			const saved = await response.json();
			setSavedWorkbenches((items) => [saved, ...items]);
			setSaveProjectOpen(false);
			const message = t("Saved project: {name}.", { name: saved.name });
			if (view === "library") reportLibrary(message);
			else recordActivity(message);
		} catch (error) {
			const message =
				error instanceof Error && !(error instanceof TypeError)
					? error.message
					: "Could not save this project.";
			setDialogStatus(message);
			recordActivity(message, "error");
		} finally {
			setWorkingWithSave(false);
		}
	}

	function reportLibrary(message: string, level: "info" | "error" = "info") {
		setLibraryFeedback({ message, level });
		recordActivity(message, level);
	}

	async function deleteWorkbench(id: string) {
		if (!window.confirm(t("Delete this saved project?"))) return;
		setWorkingWithSave(true);
		try {
			const response = await client.api.workbenches[":id"].$delete({
				param: { id },
			});
			if (!response.ok) throw new Error();
			setSavedWorkbenches((items) => items.filter((item) => item.id !== id));
			updateParams("projects", (params) => {
				if (params.get("project") === id) params.delete("project");
			});
			reportLibrary("Saved project deleted.");
		} catch {
			reportLibrary("Could not delete the saved project.", "error");
		} finally {
			setWorkingWithSave(false);
		}
	}

	async function renameWorkbench(id: string, name: string) {
		setWorkingWithSave(true);
		try {
			const response = await client.api.workbenches[":id"].$patch({
				param: { id },
				json: { name },
			});
			if (!response.ok) throw new Error();
			const saved = await response.json();
			setSavedWorkbenches((items) =>
				items.map((item) => (item.id === id ? saved : item)),
			);
			reportLibrary("Saved project renamed.");
			return true;
		} catch {
			reportLibrary("Could not rename the saved project.", "error");
			return false;
		} finally {
			setWorkingWithSave(false);
		}
	}

	async function openWorkbench(id: string) {
		if (
			pages.length &&
			!window.confirm(
				t(
					"Opening this project replaces the pages in Scan. You can undo this. Continue?",
				),
			)
		)
			return;
		setWorkingWithSave(true);
		try {
			const response = await client.api.workbenches[":id"].$get({
				param: { id },
			});
			if (response.status !== 200) throw new Error();
			const saved = await response.json();
			setPages(() =>
				saved.pages.map((page) => ({ ...page, url: originalUrl(page) })),
			);
			setEditingId(undefined);
			setWorkbenchName(saved.name);
			recordActivity(t("Opened project: {name}.", { name: saved.name }));
			setPane("pages");
			pushRoute("scan");
		} catch {
			reportLibrary("Could not open this project.", "error");
		} finally {
			setWorkingWithSave(false);
		}
	}

	async function importFiles(files: File[]) {
		if (!files.length) return;
		setImporting(true);
		setImportNotice(undefined);
		const imported: ScanPage[] = [];
		const failures: string[] = [];
		try {
			for (const file of files) {
				try {
					const response = await client.api.imports.$post(undefined, {
						init: { body: file },
					});
					if (response.status !== 201) {
						const message = await responseError(
							response,
							"Could not import the document. Please try again.",
						);
						failures.push(`${file.name} (${t(message)})`);
						continue;
					}
					const { id: jobId, pageCount } = await response.json();
					for (let index = 0; index < pageCount; index++) {
						const page = { id: `${jobId}-${index}`, jobId, index };
						imported.push({ ...page, url: originalUrl(page) });
					}
				} catch {
					failures.push(
						`${file.name} (${t("Could not reach the Scape server. Check your connection and try again.")})`,
					);
				}
			}
			if (imported.length) {
				setPages((current) => [...current, ...imported]);
				setPane("pages");
			}
			const importedMessage = t("Imported {number} pages.", {
				number: imported.length,
			});
			if (failures.length) {
				const message = `${importedMessage} ${t("Could not import: {files}.", { files: failures.join(", ") })}`;
				const level = imported.length ? "warning" : "error";
				setImportNotice({ message, level });
				recordActivity(message, level);
			} else recordActivity(importedMessage);
		} finally {
			setImporting(false);
		}
	}

	async function refreshLibrary() {
		const response = await client.api.library.$get();
		if (!response.ok) throw new Error("Could not load saved files.");
		const files = await response.json();
		setLibraryFiles(files);
		return files;
	}

	async function loadSavedFiles() {
		setLibraryLoading(true);
		setLibraryError(false);
		try {
			await refreshLibrary();
		} catch {
			setLibraryError(true);
			recordActivity("Could not load saved files.", "error");
		} finally {
			setLibraryLoading(false);
		}
	}

	async function importSavedFile(id: string) {
		setFileBusy(true);
		try {
			const param = { id };
			const route = client.api.library[":id"];
			const response = await route.import.$post({ param });
			if (response.status !== 201)
				throw new Error(
					await responseError(response, "Could not open the saved file."),
				);
			const { id: jobId, pageCount } = await response.json();
			const restored = Array.from({ length: pageCount }, (_, index) => {
				const page = { id: `${jobId}-${index}`, jobId, index };
				return { ...page, url: originalUrl(page) };
			});
			setPages((current) => [...current, ...restored]);
			setEditingId(restored[0]?.id);
			recordActivity(
				t("Opened {number} pages from saved file.", { number: pageCount }),
			);
			setPane("pages");
			pushRoute("scan");
		} catch (error) {
			reportLibrary(
				error instanceof Error && !(error instanceof TypeError)
					? error.message
					: "Could not open the saved file.",
				"error",
			);
		} finally {
			setFileBusy(false);
		}
	}

	async function renameSavedFile(id: string, name: string) {
		setFileBusy(true);
		try {
			const response = await client.api.library[":id"].$patch({
				param: { id },
				json: { name },
			});
			if (!response.ok) throw new Error();
			const renamed = await response.json();
			setLibraryFiles((files) =>
				files?.map((file) => (file.id === id ? renamed : file)),
			);
			reportLibrary("Saved file renamed.");
			return true;
		} catch {
			reportLibrary("Could not rename the saved file.", "error");
			return false;
		} finally {
			setFileBusy(false);
		}
	}

	async function deleteSavedFile(id: string) {
		const file = libraryFiles.find((file) => file.id === id);
		if (
			!file ||
			!window.confirm(t("Delete saved file {name}?", { name: file.name }))
		)
			return;
		setFileBusy(true);
		try {
			const response = await client.api.library[":id"].$delete({
				param: { id },
			});
			if (!response.ok) throw new Error();
			setLibraryFiles((files) => files?.filter((file) => file.id !== id));
			updateParams("files", (params) => {
				if (params.get("file") === id) params.delete("file");
			});
			reportLibrary("Saved file deleted.");
		} catch {
			reportLibrary("Could not delete the saved file.", "error");
		} finally {
			setFileBusy(false);
		}
	}

	async function sendSavedFile(workflowId: string) {
		if (!selectedFile || !workflowId) return;
		setExporting(true);
		setDialogStatus("");
		try {
			const response = await client.api.library[":id"].workflow.$post({
				param: { id: selectedFile },
				json: { workflowId },
			});
			if (!response.ok)
				throw new Error(
					await responseError(response, "Could not send the saved file."),
				);
			setFileDialog(undefined);
			reportLibrary("Export workflow completed.");
		} catch (error) {
			const message =
				error instanceof Error && !(error instanceof TypeError)
					? error.message
					: "Could not send the saved file.";
			setDialogStatus(message);
			recordActivity(message, "error");
		} finally {
			setExporting(false);
		}
	}

	function changeOption(id: string, value: boolean | number | string) {
		setOptions({ ...options, [id]: value });
		savePreference(
			driverPreferencesKey,
			JSON.stringify({
				...readDriverPreferences(driverPreferencesKey),
				[id]: value,
			}),
		);
	}

	const defaultScanMode = feederSource ? "batch" : "single";
	const autoStart = scanParams.get("autostart") === "true";
	const autoExport = scanParams.get("autostartexport") === "true";
	const startFromLink = useEffectEvent(
		(onFeed: boolean, withExport: boolean, plan?: ExportPlan) => {
			if (window.location.hash !== paneHash("scan", scanParams)) return;
			if (invalidOption) {
				clearAutoStart();
				if (onFeed) updateScan((params) => params.delete("scanOnFeed"));
				reportScanner(
					"Some scanner options in this link are unavailable.",
					"error",
				);
				return;
			}
			if (withExport && !plan) {
				clearAutoStart();
				reportScanner(
					"Choose a valid export workflow before starting Scan & Export.",
					"warning",
				);
				return;
			}
			void scan(onFeed ? "continuous" : defaultScanMode, false, plan);
		},
	);
	useEffect(() => {
		if (
			view !== "scan" ||
			!device ||
			!source ||
			!deviceAvailable ||
			discovering ||
			readingCapabilities ||
			!sourceAvailable ||
			busy ||
			exporting ||
			(scanOnFeed
				? !continuousSupported
				: (!autoStart && !autoExport) || (autoExport && !currentExportSetup))
		)
			return;
		startFromLink(
			scanOnFeed,
			!scanOnFeed && autoExport,
			!scanOnFeed && autoExport ? currentExportSetup?.plan : undefined,
		);
	}, [
		view,
		device,
		source,
		deviceAvailable,
		discovering,
		readingCapabilities,
		sourceAvailable,
		busy,
		exporting,
		autoStart,
		autoExport,
		scanOnFeed,
		continuousSupported,
		currentExportSetup,
	]);

	const hasFullArea =
		driverOptions?.some(
			(option) => isGeometryOption(option) && option.id === "-x",
		) &&
		driverOptions.some(
			(option) => isGeometryOption(option) && option.id === "-y",
		);
	const historyActions = (
		<div className="actions edit-history">
			<Button
				icon={Undo2}
				aria-label={t("Undo")}
				title={t("Undo")}
				variant="ghost"
				disabled={!history.past.length || editorDirty || busy}
				onClick={undo}
			/>
			<Button
				icon={Redo2}
				aria-label={t("Redo")}
				title={t("Redo")}
				variant="ghost"
				disabled={!history.future.length || editorDirty || busy}
				onClick={redo}
			/>
		</div>
	);

	const compactScannerSetup =
		showingPages && pages.length > 0 && Boolean(driverOptions);

	function canExport() {
		if (!editorDirty) return true;
		const message = "Save page edits before exporting.";
		setExportNotice(message);
		recordActivity(message, "warning");
		requestAnimationFrame(() => saveEditsButton.current?.focus());
		return false;
	}
	const documentExportDisabled = (busy && !capturingFeed) || exporting;
	const scanExportDisabled =
		busy ||
		feedArmed ||
		exporting ||
		!sourceAvailable ||
		!currentExportSetup?.plan;

	const activityLog = (
		<ActivityLog
			entries={activity.entries}
			open={activity.open}
			setExpanded={activity.setExpanded}
		/>
	);
	const libraryFeedback = (
		<>
			{libraryStatus && (
				<p
					className="library-status"
					role={libraryLevel === "error" ? "alert" : "status"}
				>
					{t(libraryStatus)}
				</p>
			)}
			{librarySection === "files" ? (
				libraryLoading ? (
					<p className="library-meta" role="status">
						{t("Loading saved files…")}
					</p>
				) : (
					libraryError && (
						<div className="actions">
							<p role="alert">{t("Could not load saved files.")}</p>
							<Button icon={RefreshCw} onClick={() => void loadSavedFiles()}>
								{t("Retry loading saved files")}
							</Button>
						</div>
					)
				)
			) : projectsLoading ? (
				<p className="library-meta" role="status">
					{t("Loading scan projects…")}
				</p>
			) : (
				projectsError && (
					<div className="actions">
						<p role="alert">{t("Could not load scan projects.")}</p>
						<Button icon={RefreshCw} onClick={() => void listWorkbenches()}>
							{t("Retry")}
						</Button>
					</div>
				)
			)}
		</>
	);

	const downloadFileUrl = activeFile
		? client.api.library[":id"].$url({
				param: { id: activeFile.id },
				query: {},
			}).href
		: undefined;
	const nativeFileUrl =
		activeFile && canViewExportInline(activeFile.type)
			? client.api.library[":id"].$url({
					param: { id: activeFile.id },
					query: { view: "inline" },
				}).href
			: undefined;
	const libraryDate = new Intl.DateTimeFormat(
		document.documentElement.lang || undefined,
		{ dateStyle: "medium", timeStyle: "short" },
	);

	function fileRow({ id, name, type, savedAt }: SavedFile) {
		const image = [
			"image/png",
			"image/jpeg",
			"image/tiff",
			"application/pdf",
		].includes(type);
		return {
			id,
			name,
			meta: `${fileFormats[type.split(";")[0]] ?? t("File")} · ${libraryDate.format(new Date(savedAt))}`,
			icon: (
				<>
					<FileText size={17} aria-hidden="true" />
					{image && (
						<img
							alt=""
							loading="lazy"
							onLoad={(event) => {
								event.currentTarget.dataset.ready = "";
							}}
							src={
								client.api.library[":id"].preview.$url({
									param: { id },
									query: { size: "thumbnail" },
								}).href
							}
						/>
					)}
				</>
			),
		};
	}

	function projectRow({ id, name, savedAt, pageCount }: SavedWorkbench) {
		return {
			id,
			name,
			icon: <Layers size={17} aria-hidden="true" />,
			meta: `${t("Page count: {number}", { number: pageCount })} · ${libraryDate.format(new Date(savedAt))}`,
		};
	}

	const captureMessage = cancelling
		? "Cancelling…"
		: cancelState?.failed
			? "Could not cancel the scan."
			: scanStatus ||
				(activeScan?.mode === "preview" ? "Capturing preview…" : "Scanning…");
	const scannerMessage = t(
		capturing
			? captureMessage
			: discovering
				? "Finding scanners…"
				: loadingDevice
					? "Reading scanner capabilities…"
					: scannerStatus || setupError,
		{ number: capturedSoFar },
	);
	const activeScansContent = (
		<>
			<Button
				icon={RefreshCw}
				type="button"
				onClick={() => void refreshRunningScans()}
			>
				{t("Refresh active scans")}
			</Button>
			{runningScans.length === 0 ? (
				<p>{t("No active scans.")}</p>
			) : (
				<ul>
					{runningScans.map((scan) => (
						<li key={scan.id}>
							<span>
								{scanners.find(({ id }) => id === scan.scannerId)?.label ??
									scan.scannerId}
								{" · "}
								{t("Page count: {number}", { number: scan.pageCount })}
							</span>
							<Button
								icon={RefreshCw}
								disabled={busy}
								onClick={() => reconnect(scan)}
							>
								{t("Reconnect to scan")}
							</Button>
						</li>
					))}
				</ul>
			)}
		</>
	);

	return (
		<AppShell
			navigationLabel={t("Scanner navigation")}
			items={[
				{
					id: "scan",
					icon: ScanLine,
					label: t("Scan"),
					accessibleLabel: t("Scan tab"),
				},
				{ id: "library", icon: FolderOpen, label: t("Library") },
				{ id: "processing", icon: Workflow, label: t("Processing") },
			]}
			current={view}
			navigate={(next) => {
				if (next === "library") navigate(lastLibraryRoute.current);
				else if (next === "processing") navigate(lastProcessingRoute.current);
				else {
					if (view === "scan" && scanOnTab) void scan("single");
					navigate("scan");
				}
			}}
			settings={
				<>
					<LanguageControl />
					<ThemeControl />
					<label className="toggle">
						{t("Scan on Tab clicks")}
						<input
							type="checkbox"
							checked={scanOnTab}
							onChange={(event) => changeScanOnTab(event.target.checked)}
						/>
					</label>
					<InstallControl />
					<a
						href="/about"
						onClick={(event) => {
							if (!allowLeavingEdit()) event.preventDefault();
						}}
					>
						{t("About")}
					</a>
				</>
			}
		>
			<div
				className={view === "scan" ? "workbench" : "workbench workbench-only"}
			>
				<section
					className="controls scan-quick"
					data-setup-collapsed={
						compactScannerSetup && !scannerSetupOpen ? "" : undefined
					}
					aria-label={t("Scanner controls")}
					hidden={view !== "scan"}
				>
					<header id="scanner-heading" className="workbench-heading">
						<h2>{t("Scanner controls")}</h2>
						<Button
							icon={RefreshCw}
							variant="ghost"
							aria-label={t("Refresh scanners")}
							title={t("Refresh scanners")}
							type="button"
							disabled={busy || discovering || loadingDevice}
							onClick={() => {
								setDiscovering(true);
								setScannerStatus("");
								setPreviewStatus("");
								setCapabilities(undefined);
								setPreview(undefined);
								setOrientation(undefined);
							}}
						></Button>
					</header>
					<p
						className={capturing ? "sr-only" : "scanner-status"}
						role="status"
						data-level={
							capturing || discovering || loadingDevice
								? undefined
								: scannerLevel
						}
					>
						{scannerMessage}
					</p>
					<fieldset
						id="scanner-device"
						className="basic-device"
						aria-busy={loadingDevice}
						disabled={busy || discovering || loadingDevice || !scanners.length}
					>
						<label>
							{t("Scanner")}
							<select
								value={scannerId}
								onChange={(event) => {
									const scanner = event.target.value;
									savePreference(scannerKey, scanner);
									changeDevice(scanner, readPreference(sourceKey(scanner)));
								}}
							>
								{device && !deviceAvailable && (
									<option value={device}>{device}</option>
								)}
								{scanners.map(({ id, label }) => (
									<option key={id} value={id}>
										{t(label)}
									</option>
								))}
							</select>
						</label>
						{sources && (
							<label>
								{t("Source")}
								<select
									value={sourceId}
									onChange={(event) => {
										savePreference(scannerKey, scannerId);
										savePreference(sourceKey(scannerId), event.target.value);
										changeDevice(scannerId, event.target.value);
									}}
								>
									{source && !selectedSource && (
										<option value={source}>{source}</option>
									)}
									{sources.map(({ id, label }) => (
										<option key={id} value={id}>
											{t(label)}
										</option>
									))}
								</select>
							</label>
						)}
						{loadingDevice && (
							<span className="device-loading" aria-hidden="true">
								<LoaderCircle className="size-5 motion-safe:animate-spin" />
							</span>
						)}
					</fieldset>
					<div
						className="actions scan-actions"
						data-continuous={capturingFeed ? "" : undefined}
					>
						{capturing && (
							<span className="scan-progress" aria-hidden="true">
								<LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" />
								<span>{scannerMessage}</span>
							</span>
						)}
						{capturing && !capturingFeed ? (
							<Button
								className="scan-cancel"
								icon={X}
								variant="danger"
								disabled={!jobId || cancelling}
								onClick={() => void cancel()}
							>
								{t("Cancel")}
							</Button>
						) : (
							<>
								<Button
									className="scan-primary"
									icon={feederSource ? Layers : ScanLine}
									variant="scan"
									disabled={busy || feedArmed || !sourceAvailable}
									onClick={() => void scan(defaultScanMode)}
								>
									{t(feederSource ? "Scan batch" : "Scan")}
								</Button>
								{(continuousSupported || capturingFeed) && (
									<Button
										className="scan-primary scan-feed"
										icon={capturingFeed ? X : FileInput}
										variant={capturingFeed ? "danger" : "scan"}
										disabled={
											capturingFeed
												? !jobId || cancelling
												: busy ||
													feedArmed ||
													exporting ||
													!sourceAvailable ||
													invalidOption
										}
										onClick={() =>
											void (capturingFeed ? cancel() : scan("continuous"))
										}
									>
										{t(capturingFeed ? "Cancel scan feed" : "Scan feed")}
									</Button>
								)}
							</>
						)}

						{compactScannerSetup && (
							<Button
								className="scan-setup-toggle"
								icon={SlidersHorizontal}
								aria-label={t("Scanner setup")}
								title={t("Scanner setup")}
								aria-expanded={scannerSetupOpen}
								aria-controls="scanner-heading scanner-device scanner-advanced"
								onClick={() => toggleScanPanel("setup")}
							/>
						)}

						{(!capturing || capturingFeed) && (
							<div className="scan-preview-pair">
								<Button
									icon={Eye}
									disabled={busy || feedArmed || !sourceAvailable}
									onClick={() => {
										if (showingPages && preview) setPane("preview");
										else void scan("preview");
									}}
								>
									{t(
										preview
											? showingPages
												? "Show preview"
												: "Refresh preview"
											: "Preview",
									)}
								</Button>
								{hasFullArea && (
									<Button
										icon={Eye}
										disabled={busy || feedArmed || !sourceAvailable}
										onClick={() => void scan("preview", true)}
									>
										{t("Preview full")}
									</Button>
								)}
							</div>
						)}
						{(!capturing || capturingFeed) && feederSource && (
							<Button
								className="scan-sheet"
								icon={ScanLine}
								variant="scan"
								disabled={busy || feedArmed || !sourceAvailable}
								onClick={() => void scan("single")}
							>
								{t("Scan one sheet")}
							</Button>
						)}
						{(!capturing || capturingFeed) && (
							<div className="scan-export-actions">
								<Button
									icon={ArrowUp}
									variant="export"
									disabled={scanExportDisabled}
									onClick={() =>
										void scan(defaultScanMode, false, currentExportSetup?.plan)
									}
								>
									{t("Scan & Export")}
								</Button>
								<ConfirmButton
									variant="clear"
									disabled={scanExportDisabled}
									onConfirm={() =>
										void scan(
											defaultScanMode,
											false,
											currentExportSetup?.plan,
											true,
										)
									}
								>
									{t("Scan & Export & Clear")}
								</ConfirmButton>
							</div>
						)}
					</div>
					<section id="scanner-advanced" className="scan-advanced">
						<h3 className="advanced-heading">
							<span className="advanced-heading-label">
								{t("Advanced scanner controls")}
							</span>
							<Button
								icon={SlidersHorizontal}
								variant="ghost"
								aria-expanded={advancedOpen}
								aria-controls="scanner-advanced-fields"
								onClick={() => toggleScanPanel("advanced")}
							>
								{t("Advanced scanner controls")}
								<ChevronDown
									className="disclosure-arrow size-4"
									aria-hidden="true"
								/>
							</Button>
						</h3>
						<div id="scanner-advanced-fields" className="advanced-content">
							<fieldset
								className="driver-settings"
								disabled={busy || discovering || !scanners.length}
							>
								{driverOptions && (
									<div className="driver-options">
										<h4 className="group-title">{t("Driver options")}</h4>
										{driverOptions
											.filter((option) => !isGeometryOption(option))
											.map((option) => {
												const value = options[option.id] ?? option.default;
												return (
													<label
														key={option.id}
														htmlFor={`device-option-${option.id}`}
														className={
															option.kind === "boolean" ? "toggle" : undefined
														}
													>
														{t(option.label)}
														{option.kind === "boolean" ? (
															<input
																id={`device-option-${option.id}`}
																type="checkbox"
																checked={Boolean(value)}
																onChange={(e) =>
																	changeOption(option.id, e.target.checked)
																}
															/>
														) : option.kind === "choice" ? (
															<select
																id={`device-option-${option.id}`}
																value={String(value)}
																onChange={(e) =>
																	changeOption(option.id, e.target.value)
																}
															>
																{option.values.map((choice) => (
																	<option key={choice}>{choice}</option>
																))}
															</select>
														) : (
															<input
																id={`device-option-${option.id}`}
																type="number"
																value={Number(value)}
																min={option.min}
																max={option.max}
																step={option.step}
																onChange={(e) => {
																	if (Number.isFinite(e.target.valueAsNumber))
																		changeOption(
																			option.id,
																			e.target.valueAsNumber,
																		);
																}}
															/>
														)}
													</label>
												);
											})}
									</div>
								)}
								{driverOptions?.some(isGeometryOption) && (
									<ScanArea
										key={`${scannerId}:${sourceId}`}
										collapsible={!wide}
										fields={driverOptions.filter(isGeometryOption)}
										values={options}
										setValues={setOptions}
										unit={scanParams.get("unit") === "px" ? "px" : "mm"}
										setUnit={(unit) =>
											updateScan((params) =>
												setParam(
													params,
													"unit",
													unit === "px" ? unit : undefined,
												),
											)
										}
										ratio={
											Number.isFinite(ratio) && ratio > 0 ? ratio : undefined
										}
										setRatio={(ratio) =>
											updateScan((params) =>
												setParam(
													params,
													"ratio",
													ratio === undefined ? undefined : String(ratio),
												),
											)
										}
									/>
								)}

								{driverOptions && (
									<div className="capture-adjustments">
										<h4 className="group-title">{t("Capture adjustments")}</h4>
										<label>
											{t("Crop during scan")}
											<select
												value={autoCropPasses}
												onChange={(event) =>
													updateScan((params) =>
														setParam(
															params,
															"crop",
															event.target.value === "0"
																? undefined
																: event.target.value,
														),
													)
												}
											>
												<option value={0}>{t("Off")}</option>
												<option value={1}>{t("Automatic · 1 pass")}</option>
												<option value={2}>{t("Automatic · 2 passes")}</option>
												<option value={3}>{t("Automatic · 3 passes")}</option>
											</select>
										</label>
									</div>
								)}
							</fieldset>
							{wide ? (
								<section
									className="active-scans"
									aria-label={t("Active scans")}
								>
									<h4 className="scan-section-title">{t("Active scans")}</h4>
									{activeScansContent}
								</section>
							) : (
								<Disclosure
									title={t("Active scans")}
									icon={ScanLine}
									className="active-scans"
									onToggle={(event) => {
										if (event.currentTarget.open) void refreshRunningScans();
									}}
								>
									{activeScansContent}
								</Disclosure>
							)}
						</div>
					</section>
				</section>

				{view === "scan" && activityLog}

				<div className="scan-document-workspace" hidden={view !== "scan"}>
					<section
						className="sheet scan-stage"
						aria-labelledby="scan-stage-title"
						hidden={view !== "scan"}
					>
						<header className="document-bar">
							<div className="document-title">
								<h2 id="scan-stage-title">
									{t(showingPages ? "Pages" : "Preview")}
								</h2>
								{showingPages && (
									<span className="page-count">{pages.length}</span>
								)}
								{showingPages && editing && (
									<Button
										icon={Trash2}
										variant="danger"
										className="delete-page"
										aria-label={t("Delete page {number}", {
											number: activeNumber,
										})}
										title={t("Delete page {number}", { number: activeNumber })}
										onClick={() => {
											if (!allowLeavingEdit()) return;
											setEditingId(
												pages[activeNumber]?.id ?? pages[activeNumber - 2]?.id,
											);
											setPages((current) =>
												current.filter(({ id }) => id !== editing.id),
											);
										}}
									>
										<span>{t("Delete")}</span>
									</Button>
								)}
								{showingPages && editing && (
									<ConfirmButton
										className="clear-pages"
										variant="danger"
										disabled={importing || exporting}
										onConfirm={() => {
											updateEditorDirty(false);
											setEditingId();
											setPages(() => []);
										}}
									>
										{t("Clear")}
									</ConfirmButton>
								)}
							</div>
							<div className="actions stage-actions">
								{!showingPages &&
									(pages.length > 0 || history.past.length > 0) && (
										<Button icon={Layers} onClick={() => setPane("pages")}>
											{t("Show pages")} · {pages.length}
										</Button>
									)}
								<Button
									icon={FolderOpen}
									aria-label={t("Import")}
									title={t("Import")}
									disabled={importing || busy}
									onClick={() => importInput.current?.click()}
								>
									<span>{t("Import")}</span>
								</Button>
								{showingPages && pages.length > 0 && (
									<>
										<Button
											icon={FileDown}
											variant="export"
											aria-label={t("Export")}
											title={t("Export")}
											disabled={documentExportDisabled}
											aria-controls="scan-export"
											onClick={() => {
												if (!canExport()) return;
												exportHeading.current?.focus({ preventScroll: true });
												exportHeading.current?.scrollIntoView({
													block: "start",
												});
											}}
										>
											<span>{t("Export")}</span>
										</Button>
										<ActionMenu label={t("Document actions")}>
											{(close) => (
												<>
													{pages.length > 1 && (
														<label>
															{t("Bulk page order")}
															<select
																value=""
																onChange={(event) => {
																	reorderPages(event.target.value);
																	close();
																}}
															>
																<option value="" disabled>
																	{t("Choose a page order")}
																</option>
																<option value="reverse">
																	{t("Reverse pages")}
																</option>
																<option value="interleave">
																	{t("Interleave fronts and backs")}
																</option>
																<option value="interleave-reverse">
																	{t("Interleave with backs reversed")}
																</option>
																<option value="swap">
																	{t("Swap each page pair")}
																</option>
																<option value="split">
																	{t("Split odd and even pages")}
																</option>
															</select>
														</label>
													)}

													<Button
														icon={Layers}
														disabled={
															editorDirty || busy || importing || exporting
														}
														onClick={() => {
															close();
															openSaveProject();
														}}
													>
														{t("Save as project")}
													</Button>
												</>
											)}
										</ActionMenu>
									</>
								)}
							</div>
						</header>

						{importing && <p role="status">{t("Importing documents…")}</p>}
						{importNotice && (
							<p
								className="preview-status"
								data-level={importNotice.level}
								role={importNotice.level === "error" ? "alert" : "status"}
							>
								{importNotice.message}
							</p>
						)}
						<input
							hidden
							ref={importInput}
							aria-label={t("Import documents")}
							type="file"
							accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.zip,application/pdf,image/png,image/jpeg,image/tiff,application/zip"
							multiple
							disabled={importing || busy}
							onChange={(event) => {
								const files = Array.from(event.target.files ?? []);
								event.target.value = "";
								void importFiles(files);
							}}
						/>
						<div className="stage-content scan-preview" hidden={showingPages}>
							{previewStatus && (
								<p className="preview-status" role="status">
									{t(previewStatus)}
								</p>
							)}
							{!preview && !capturedSoFar && (
								<div className="empty-state">
									<ScanLine aria-hidden="true" />
									{t("Preview or scan a page to see it here.")}
								</div>
							)}
							{preview && (
								<figure ref={previewFigure}>
									{selectingPreview ? (
										<div className="crop-host" ref={previewCropHost} />
									) : (
										orientedPreview && (
											<PageThumbnail
												page={orientedPreview}
												label={t("Scanner preview")}
											/>
										)
									)}
									<div className="actions preview-actions">
										{previewGeometry.current?.id === preview.jobId &&
											previewGeometry.current.fields.length === 4 && (
												<Button
													icon={Eye}
													type="button"
													disabled={busy}
													onClick={() => void fitPreviewArea()}
												>
													{t("Fit scan area to preview")}
												</Button>
											)}
										{previewGeometry.current?.id === preview.jobId &&
											previewGeometry.current.fields.length === 4 &&
											(selectingPreview ? (
												<Button
													icon={Eye}
													type="button"
													disabled={busy}
													onClick={() => {
														const selection = selectedPreviewCrop();
														if (selection) applyPreviewArea(selection);
													}}
												>
													{t("Apply scan area")}
												</Button>
											) : (
												<Button
													icon={Crop}
													type="button"
													disabled={busy}
													onClick={() => setSelectionPage(preview.id)}
												>
													{t("Select scan area")}
												</Button>
											))}
										{!selectingPreview && (
											<div className="actions preview-orientation">
												<Button
													icon={RotateCcw}
													type="button"
													disabled={busy}
													onClick={() =>
														changeOrientation({
															angle: ((orientation?.angle ?? 0) + 270) % 360,
														})
													}
													aria-label={t("Rotate preview left")}
													title={t("Rotate preview left")}
												/>
												<Button
													icon={RotateCw}
													type="button"
													disabled={busy}
													onClick={() =>
														changeOrientation({
															angle: ((orientation?.angle ?? 0) + 90) % 360,
														})
													}
													aria-label={t("Rotate preview right")}
													title={t("Rotate preview right")}
												/>
												<Button
													icon={FlipHorizontal2}
													type="button"
													disabled={busy}
													aria-pressed={orientation?.mirror ?? false}
													onClick={() =>
														changeOrientation({ mirror: !orientation?.mirror })
													}
													aria-label={t("Mirror preview")}
													title={t("Mirror preview")}
												/>
												<Button
													icon={FlipVertical2}
													type="button"
													disabled={busy}
													aria-pressed={orientation?.flip ?? false}
													onClick={() =>
														changeOrientation({ flip: !orientation?.flip })
													}
													aria-label={t("Flip preview vertically")}
													title={t("Flip preview vertically")}
												/>
												{orientation && (
													<Button
														icon={RotateCcw}
														type="button"
														disabled={busy}
														onClick={() => setOrientation(undefined)}
														aria-label={t("Reset scan orientation")}
														title={t("Reset scan orientation")}
													/>
												)}
											</div>
										)}
										<Button
											icon={Eye}
											type="button"
											disabled={busy}
											onClick={() => {
												setPreview(undefined);
												setOrientation(undefined);
											}}
										>
											{t("Clear preview")}
										</Button>
									</div>
									<figcaption>{t("Preview")}</figcaption>
								</figure>
							)}
							{activeScan && !capturingFeed && capturedSoFar > 0 && (
								<ol className="pages" aria-label={t("Pages captured so far")}>
									{Array.from({ length: capturedSoFar }, (_, index) =>
										originalUrl({ jobId: activeScan.id, index }, "thumbnail"),
									).map((url, index) => (
										<li key={url}>
											<img
												loading="lazy"
												src={url}
												alt={t("Incoming page {number}", { number: index + 1 })}
											/>
										</li>
									))}
								</ol>
							)}
						</div>
						<div className="stage-content" hidden={!showingPages}>
							{editorDirty && exportNotice && (
								<p className="export-notice" role="status">
									{t(exportNotice)}
								</p>
							)}
							{editing && (
								<PageStrip
									items={pages.map(({ id }) => id)}
									active={editing.id}
									select={selectPage}
									move={movePage}
									thumbnail={(index) => (
										<PageThumbnail
											page={pages[index]}
											label={t("Scanned page {number}", {
												number: index + 1,
											})}
										/>
									)}
								/>
							)}
							{view === "scan" && editing && (
								<PageEditor
									key={`${editing.id}:${JSON.stringify(editing.edit)}`}
									source={editing.url}
									initial={editing.edit ?? defaultEdit}
									render={renderEdit}
									autoCrop={async (edit) => {
										const response = await client.api.jobs[":id"].pages[
											":index"
										]["auto-crop"].$post({
											param: pageParams(editing),
											json: edit,
										});
										if (response.status !== 200)
											throw new Error(
												await responseError(
													response,
													"Automatic crop failed. Use manual crop or try again.",
												),
											);
										return (await response.json()).crop ?? undefined;
									}}
									onDirtyChange={updatePageDirty}
									visible={showingPages}
									historyActions={historyActions}
									saveButton={saveEditsButton}
									previewHeight={editorPreviewHeight}
									resizePreview={setEditorPreviewHeight}
									save={(edit, preview) => {
										savedPreviews.current.add(preview);
										setPages((current) =>
											current.map((page) =>
												page.id === editing.id
													? { ...page, edit, preview }
													: page,
											),
										);
										updateEditorDirty(false);
									}}
								/>
							)}

							{pages.length === 0 && (
								<>
									{historyActions}
									<div className="empty-state">
										<Files aria-hidden="true" />
										{t("Scan or import documents to get started.")}
									</div>
								</>
							)}
						</div>
					</section>

					{view === "scan" && (
						<section
							className="processing-card scan-export"
							id="scan-export"
							aria-labelledby="scan-export-heading"
						>
							<Suspense
								fallback={
									<>
										{renderExportHeading()}
										<p>{t("Loading processing…")}</p>
									</>
								}
							>
								<ScanExport
									renderHeading={renderExportHeading}
									pages={pages.map(({ jobId, index, edit }) => ({
										jobId,
										index,
										edit,
									}))}
									onActivity={recordActivity}
									onBusy={setExporting}
									onSetup={setExportSetup}
									runDisabled={documentExportDisabled}
									onClear={() => clearExported(pages)}
									canRun={canExport}
									params={scanParams}
									updateParams={updateScan}
								/>
							</Suspense>
						</section>
					)}
				</div>
				{inProcessing && (
					<ProcessingScreen
						section={route}
						params={routeParams}
						updateParams={(update) => updateParams(route, update)}
						navigate={navigate}
						onActivity={recordActivity}
					/>
				)}

				<SectionShell
					className="library-pane"
					title={t("Library")}
					hidden={view !== "library"}
					navigationLabel={t("Library sections")}
					items={[
						{ id: "files", icon: Files, label: t("Saved files") },
						{ id: "projects", icon: Layers, label: t("Scan projects") },
					]}
					current={librarySection}
					navigate={navigate}
				>
					{librarySection === "files" ? (
						<ExplorerShell
							key="files"
							label={t("Saved files")}
							detailLabel={t("File details")}
							backLabel={t("Back to files")}
							items={matchingFiles.map(fileRow)}
							selected={activeFile && fileRow(activeFile)}
							select={(id) => {
								setSelectedFile(id);
								setLibraryStatus("");
							}}
							busy={fileBusy}
							rename={renameSavedFile}
							remove={deleteSavedFile}
							feedback={libraryFeedback}
							listTools={
								<label className="library-search">
									<Search size={16} aria-hidden="true" />
									<input
										type="search"
										aria-label={t("Search saved files")}
										placeholder={t("Search saved files")}
										value={fileQuery}
										onChange={(event) =>
											updateParams("files", (params) => {
												setParam(params, "q", event.target.value);
												params.delete("file");
											})
										}
									/>
								</label>
							}
							emptyList={
								!libraryLoading &&
								!libraryError &&
								(libraryFiles.length ? (
									<p className="library-meta">
										{t("No files match your search.")}
									</p>
								) : (
									<div className="library-message">
										<h3>{t("No saved files yet")}</h3>
										<p>
											{t(
												"Choose Saved files as the export destination to keep a copy here.",
											)}
										</p>
										<Button icon={ScanLine} onClick={() => navigate("scan")}>
											{t("Go to Scan")}
										</Button>
									</div>
								))
							}
							emptyDetail={
								<>
									<FileText size={28} aria-hidden="true" />
									<p>{t("Choose a saved file to view it.")}</p>
								</>
							}
							actions={
								activeFile && (
									<>
										{nativeFileUrl && (
											<a
												className="ui-button ui-primary library-action-link"
												href={nativeFileUrl}
												target="_blank"
												rel="noopener"
												aria-label={t("Open in browser (new tab)")}
											>
												<ExternalLink size={16} aria-hidden="true" />
												{t("Open in browser")}
											</a>
										)}
										<a
											className="ui-button ui-outline library-action-link"
											href={downloadFileUrl}
											aria-label={t("Download saved file")}
										>
											<Download size={16} aria-hidden="true" />
											{t("Download")}
										</a>
										{!activeFile.type.startsWith("text/plain") && (
											<Button
												icon={FolderOpen}
												disabled={fileBusy || busy || importing || exporting}
												onClick={() => void importSavedFile(activeFile.id)}
											>
												{t("Add to Scan")}
											</Button>
										)}

										{workflows.length > 0 && (
											<Button
												icon={ArrowUp}
												disabled={fileBusy || exporting}
												onClick={() => {
													setDialogStatus("");
													setFileDialog("send");
												}}
											>
												{t("Send saved file")}
											</Button>
										)}
									</>
								)
							}
						>
							{activeFile &&
								(nativeFileUrl && activeFile.type.startsWith("image/") ? (
									<div className="library-image-view">
										<img src={nativeFileUrl} alt={t("Saved file preview")} />
									</div>
								) : nativeFileUrl && activeFile.type === "application/pdf" ? (
									view === "library" && (
										<LibraryPdfPreview
											key={activeFile.id}
											url={nativeFileUrl}
											name={activeFile.name}
											coverUrl={
												client.api.library[":id"].preview.$url({
													param: { id: activeFile.id },
													query: {},
												}).href
											}
										/>
									)
								) : nativeFileUrl ? (
									<LibraryNativePreview
										key={activeFile.id}
										url={nativeFileUrl}
										name={activeFile.name}
										mimeType={activeFile.type}
									/>
								) : (
									<p className="library-message">
										{t("Download this file to view it.")}
									</p>
								))}
						</ExplorerShell>
					) : (
						<ExplorerShell
							key="projects"
							label={t("Scan projects")}
							detailLabel={t("Project details")}
							backLabel={t("Back to projects")}
							items={savedWorkbenches.map(projectRow)}
							selected={activeProject && projectRow(activeProject)}
							select={(id) => {
								setSelectedProject(id);
								setLibraryStatus("");
							}}
							busy={workingWithSave}
							rename={renameWorkbench}
							remove={deleteWorkbench}
							feedback={libraryFeedback}
							listTools={
								pages.length > 0 && (
									<Button
										icon={Layers}
										variant="default"
										disabled={busy || importing || workingWithSave}
										onClick={openSaveProject}
									>
										{t("Save current project")}
									</Button>
								)
							}
							emptyList={
								!projectsLoading &&
								!projectsError && (
									<div className="library-message">
										<h3>{t("No scan projects yet")}</h3>
										<p>
											{pages.length
												? t("Save the current pages to return to them later.")
												: t(
														"Scan or import pages first, then save them as a project.",
													)}
										</p>
									</div>
								)
							}
							emptyDetail={
								<>
									<Layers size={28} aria-hidden="true" />
									<p>{t("Choose a project to view it.")}</p>
								</>
							}
							actions={
								activeProject && (
									<Button
										icon={FolderOpen}
										variant="default"
										disabled={busy || importing || workingWithSave}
										aria-label={t("Open project {name}", {
											name: activeProject.name,
										})}
										onClick={() => void openWorkbench(activeProject.id)}
									>
										{t("Open project")}
									</Button>
								)
							}
						>
							<p>
								{t(
									"A project saves your pages, their order, and edits so you can reopen them in Scan.",
								)}
							</p>
						</ExplorerShell>
					)}
				</SectionShell>
			</div>
			{fileDialog && activeFile && (
				<PanelDialog
					title={t("Send saved file")}
					close={() => {
						if (!fileBusy && !exporting) setFileDialog(undefined);
					}}
				>
					<form
						className="library-dialog-form"
						onSubmit={(event) => {
							event.preventDefault();
							const workflow = new FormData(event.currentTarget).get(
								"workflow",
							);
							if (typeof workflow === "string") void sendSavedFile(workflow);
						}}
					>
						<p>{activeFile.name}</p>
						<label>
							{t("Saved file workflow")}
							<select
								name="workflow"
								value={fileParams.get("workflow") ?? ""}
								onChange={(event) =>
									updateParams("files", (params) =>
										setParam(params, "workflow", event.target.value),
									)
								}
								required
								disabled={exporting}
							>
								<option value="" disabled>
									{t("Choose a workflow")}
								</option>
								{workflows.map(({ id, label }) => (
									<option key={id} value={id}>
										{label}
									</option>
								))}
							</select>
						</label>
						<Button
							icon={ArrowUp}
							variant="default"
							type="submit"
							disabled={fileBusy || exporting}
						>
							{t("Send")}
						</Button>
					</form>
					{dialogStatus && (
						<p className="pipeline-error" role="alert">
							{t(dialogStatus)}
						</p>
					)}
				</PanelDialog>
			)}

			{saveProjectOpen && (
				<PanelDialog
					title={t("Save as project")}
					close={() => {
						if (!workingWithSave) setSaveProjectOpen(false);
					}}
				>
					<form
						className="library-dialog-form"
						onSubmit={(event) => {
							event.preventDefault();
							void saveWorkbench();
						}}
					>
						<p>
							{t(
								"Save these pages, their order, and edits to reopen later from Library.",
							)}
						</p>
						<label>
							{t("Project name")}
							<input
								type="text"
								maxLength={100}
								required
								value={workbenchName}
								disabled={workingWithSave}
								onChange={(event) => setWorkbenchName(event.target.value)}
							/>
						</label>
						<Button
							icon={Check}
							variant="default"
							type="submit"
							disabled={
								!pages.length || !workbenchName.trim() || workingWithSave
							}
						>
							{t("Save project")}
						</Button>
					</form>
					{dialogStatus && (
						<p className="pipeline-error" role="alert">
							{t(dialogStatus)}
						</p>
					)}
				</PanelDialog>
			)}
		</AppShell>
	);
}

const root = document.getElementById("root");
if (root)
	createRoot(root).render(
		<LanguageProvider>
			<ScanScreen />
		</LanguageProvider>,
	);

void fetch("/manifest.webmanifest")
	.then(async (response) => {
		if (!response.ok) return;
		const manifest: unknown = await response.json();
		if (
			manifest &&
			typeof manifest === "object" &&
			"name" in manifest &&
			typeof manifest.name === "string"
		) {
			document.title = manifest.name;
		}
	})
	.catch(() => {});

if (import.meta.env.PROD && "serviceWorker" in navigator) {
	void navigator.serviceWorker.register("/service-worker.js").catch(() => {});
}
