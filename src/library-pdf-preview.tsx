import { Minus, MoveHorizontal, Plus } from "lucide-react";
import type { PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { useEffect, useRef, useState } from "react";
import { useText } from "./language.js";
import { Button } from "./ui.js";

const pdfAssets = "/static/pdfjs/";
const minScale = 0.1;
const maxScale = 25;

export function LibraryPdfPreview({
	url,
	name,
	coverUrl,
}: {
	url: string;
	name: string;
	coverUrl: string;
}) {
	const t = useText();
	const container = useRef<HTMLDivElement>(null);
	const viewerElement = useRef<HTMLDivElement>(null);
	const viewer = useRef<PDFViewer>(null);
	const [loaded, setLoaded] = useState<{
		pages: number;
		page: number;
		scale: number;
	}>();
	const [pageInput, setPageInput] = useState<string>();
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		const host = container.current;
		const pages = viewerElement.current;
		if (failed || !host || !pages) return;
		const controller = new AbortController();
		const { signal } = controller;
		let cleanupDocument: (() => void) | undefined;

		function showCover() {
			if (!signal.aborted) setFailed(true);
		}

		void import("./pdf-viewer.js")
			.then(
				async ({
					AnnotationMode,
					EventBus,
					getDocument,
					GlobalWorkerOptions,
					LinkTarget,
					PDFLinkService,
					PDFViewer,
					version,
				}) => {
					if (signal.aborted) return;
					GlobalWorkerOptions.workerSrc = `${pdfAssets}pdf.worker.min.mjs?v=${version}`;
					const eventBus = new EventBus();
					const linkService = new PDFLinkService({
						eventBus,
						externalLinkTarget: LinkTarget.BLANK,
					});
					const options = {
						container: host,
						viewer: pages,
						linkService,
						eventBus,
						abortSignal: signal,
						annotationMode: AnnotationMode.ENABLE,
						imageResourcesPath: `${pdfAssets}web/images/`,
					};
					const pdfViewer = new PDFViewer(options);
					viewer.current = pdfViewer;
					linkService.setViewer(pdfViewer);

					eventBus.on(
						"pagesinit",
						() => {
							pdfViewer.currentScaleValue = "page-width";
							setLoaded({
								pages: pdfViewer.pagesCount,
								page: 1,
								scale: pdfViewer.currentScale,
							});
						},
						{ signal },
					);
					eventBus.on(
						"pagechanging",
						({ pageNumber }: { pageNumber: number }) =>
							setLoaded((state) => state && { ...state, page: pageNumber }),
						{ signal },
					);
					eventBus.on(
						"scalechanging",
						({ scale }: { scale: number }) =>
							setLoaded((state) => state && { ...state, scale }),
						{ signal },
					);
					eventBus.on(
						"pagerendered",
						({ error }: { error?: Error }) => {
							if (error) showCover();
						},
						{ signal },
					);

					const documentTask = getDocument({
						url,
						cMapUrl: `${pdfAssets}cmaps/`,
						iccUrl: `${pdfAssets}iccs/`,
						standardFontDataUrl: `${pdfAssets}standard_fonts/`,
						wasmUrl: `${pdfAssets}wasm/`,
					});
					let width = host.clientWidth;
					const resize = new ResizeObserver(() => {
						if (host.clientWidth === width) return;
						width = host.clientWidth;
						if (width && pdfViewer.currentScaleValue === "page-width")
							pdfViewer.currentScaleValue = "page-width";
					});
					resize.observe(host);

					cleanupDocument = () => {
						resize.disconnect();
						pdfViewer.setDocument(null);
						linkService.setDocument(null);
						viewer.current = null;
						void documentTask.destroy().catch(() => {});
					};
					const pdf = await documentTask.promise;
					if (signal.aborted) return;
					linkService.setDocument(pdf);
					pdfViewer.setDocument(pdf);
					await pdfViewer.pagesPromise;
				},
			)
			.catch(showCover);

		return () => {
			controller.abort();
			cleanupDocument?.();
		};
	}, [url, failed]);

	if (failed)
		return (
			<div className="library-image-view">
				<p role="status">
					{t("PDF preview unavailable. Open in browser or download the file.")}
				</p>
				<img src={coverUrl} alt={t("First page of {name}", { name })} />
			</div>
		);

	return (
		<div className="library-pdf">
			{loaded ? (
				<div className="actions library-pdf-toolbar">
					<form
						className="actions library-pdf-page"
						onSubmit={(event) => {
							event.preventDefault();
							const page = Math.trunc(Number(pageInput ?? loaded.page));
							if (viewer.current && page >= 1 && page <= loaded.pages)
								viewer.current.currentPageNumber = page;
							setPageInput(undefined);
						}}
					>
						<input
							type="text"
							inputMode="numeric"
							pattern="[0-9]+"
							aria-label={t("PDF page number")}
							value={pageInput ?? String(loaded.page)}
							onChange={(event) => setPageInput(event.target.value)}
							onBlur={() => setPageInput(undefined)}
						/>
						<span>{t("of {total}", { total: loaded.pages })}</span>
					</form>
					<div className="actions library-pdf-zoom">
						<Button
							icon={Minus}
							aria-label={t("Zoom out")}
							title={t("Zoom out")}
							disabled={loaded.scale <= minScale}
							onClick={() => viewer.current?.decreaseScale()}
						/>
						<output aria-label={t("PDF zoom")}>
							{Math.round(loaded.scale * 100)}%
						</output>
						<Button
							icon={Plus}
							aria-label={t("Zoom in")}
							title={t("Zoom in")}
							disabled={loaded.scale >= maxScale}
							onClick={() => viewer.current?.increaseScale()}
						/>
						<Button
							icon={MoveHorizontal}
							aria-label={t("Fit width")}
							title={t("Fit width")}
							onClick={() => {
								if (viewer.current)
									viewer.current.currentScaleValue = "page-width";
							}}
						/>
					</div>
				</div>
			) : (
				<p className="library-message" aria-live="polite">
					{t("Loading preview…")}
				</p>
			)}
			<section
				className="library-pdf-viewport"
				aria-label={t("Preview of {name}", { name })}
			>
				<div
					ref={container}
					className="library-pdf-scroll"
					// biome-ignore lint/a11y/noNoninteractiveTabindex: The PDF scroll area needs keyboard focus.
					tabIndex={0}
				>
					<div ref={viewerElement} className="pdfViewer" />
				</div>
			</section>
		</div>
	);
}
