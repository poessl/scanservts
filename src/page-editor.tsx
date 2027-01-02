import {
	Check,
	Crop,
	FlipHorizontal2,
	FlipVertical2,
	RefreshCw,
	RotateCcw,
	RotateCw,
	ScanLine,
	SlidersHorizontal,
	Sparkles,
} from "lucide-react";
import {
	type PointerEvent,
	type ReactNode,
	type Ref,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useCropSelection } from "./crop-selection.js";
import { EditorPreview } from "./editor-preview.js";
import { useText } from "./language.js";
import {
	type CropCorners,
	defaultEdit,
	fullPageCorners,
	type PageEdit,
	pageFilterIds,
	pageFilters,
} from "./page-edit-types.js";

import { PerspectiveCrop } from "./perspective-crop.js";
import { Button } from "./ui.js";

const tools = [
	{ id: "transform", name: "Transform", icon: RotateCw },
	{ id: "crop", name: "Crop", icon: Crop },
	{ id: "adjust", name: "Adjust", icon: SlidersHorizontal },
] as const;

type RotationDrag = {
	pointerId: number;
	centerX: number;
	centerY: number;
	bearing: number;
	delta: number;
	frameWidth: number;
	frameHeight: number;
	imageWidth: number;
	imageHeight: number;
};

type Props = {
	source: string;
	initial: PageEdit;
	render: (edit: PageEdit, signal: AbortSignal) => Promise<Blob>;
	autoCrop: (edit: PageEdit) => Promise<PageEdit["crop"]>;
	save: (edit: PageEdit, preview: string) => void;
	onDirtyChange: (dirty: boolean) => void;
	visible: boolean;
	historyActions: ReactNode;
	saveButton: Ref<HTMLButtonElement>;
	previewHeight?: number;
	resizePreview: (height?: number) => void;
};

export function PageEditor({
	source,
	initial,
	render,
	autoCrop,
	save,
	onDirtyChange,
	visible,
	historyActions,
	saveButton,
	previewHeight,
	resizePreview,
}: Props) {
	const t = useText();
	const [edit, setEdit] = useState(initial);
	const [angleInput, setAngleInput] = useState(String(initial.angle));
	const [image, setImage] = useState(source);
	const [error, setError] = useState("");
	const [previewAttempt, setPreviewAttempt] = useState(0);
	const [detecting, setDetecting] = useState(false);
	const [{ message: cropStatus, failed: cropFailed }, setCropFeedback] =
		useState({ message: "", failed: false });
	const setCropStatus = (message: string) =>
		setCropFeedback({ message, failed: false });
	const previewImage = useRef<HTMLImageElement>(null);
	const rotationDrag = useRef<RotationDrag>(null);
	const [rotation, setRotation] = useState<{ delta: number; scale: number }>();
	const dirty = JSON.stringify(edit) !== JSON.stringify(initial);
	const rotationDirection = edit.mirror === edit.flip ? 1 : -1;
	function draggedAngle(delta: number) {
		return (
			Math.round(((edit.angle + delta * rotationDirection) % 360) * 10) / 10
		);
	}
	const displayedAngle = rotation ? draggedAngle(rotation.delta) : edit.angle;

	useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

	const [tool, setTool] = useState<(typeof tools)[number]["id"]>("transform");
	const [corners, setCorners] = useState<CropCorners>();
	const selectingPerspective = tool === "crop" && corners !== undefined;
	const previewRequest = useMemo(
		() => ({ edit, render, selectingPerspective, previewAttempt }),
		[edit, render, selectingPerspective, previewAttempt],
	);
	const [settledPreview, setSettledPreview] = useState<typeof previewRequest>();
	const pending = settledPreview !== previewRequest;
	const saveUnavailable =
		pending || detecting || selectingPerspective || !!error;
	const { cropHost, selectedCrop } = useCropSelection(
		!visible || pending || error || tool !== "crop" || selectingPerspective
			? undefined
			: image,
		true,
	);

	useEffect(() => {
		const { edit, render, selectingPerspective } = previewRequest;
		const controller = new AbortController();
		let url: string | undefined;
		setError("");
		void render(
			selectingPerspective
				? { ...edit, crop: undefined, perspective: undefined }
				: edit,
			controller.signal,
		)
			.then((blob) => {
				if (controller.signal.aborted) return;
				url = URL.createObjectURL(blob);
				setImage(url);
				setSettledPreview(previewRequest);
			})
			.catch((error: unknown) => {
				if (!controller.signal.aborted) {
					setError(
						error instanceof TypeError
							? "Could not reach the Scape server. Check your connection and try again."
							: error instanceof Error
								? error.message
								: "Could not render the page edits. Try again or reset the edits.",
					);
					setSettledPreview(previewRequest);
				}
			});
		return () => {
			controller.abort();
			if (url) URL.revokeObjectURL(url);
		};
	}, [previewRequest]);

	const hasCrop = Boolean(edit.crop || edit.perspective);

	function changeOrientation(
		change: Partial<Pick<PageEdit, "angle" | "mirror" | "flip" | "deskew">>,
	) {
		if (
			hasCrop &&
			!window.confirm(
				t("Changing orientation removes the current crop. Continue?"),
			)
		)
			return false;
		setEdit((current) => ({
			...current,
			...change,
			crop: undefined,
			perspective: undefined,
		}));
		return true;
	}

	function setAngle(angle: number) {
		if (angle === edit.angle || changeOrientation({ angle }))
			setAngleInput(String(angle));
	}

	function rotate(offset: number) {
		setAngle((edit.angle + offset) % 360);
	}

	function startRotation(event: PointerEvent<HTMLDivElement>) {
		const preview = previewImage.current;
		if (event.button !== 0 || rotationDrag.current || !preview?.naturalWidth)
			return;
		const frame = preview.getBoundingClientRect();
		const centerX = frame.left + frame.width / 2;
		const centerY = frame.top + frame.height / 2;
		const fit = Math.min(
			frame.width / preview.naturalWidth,
			frame.height / preview.naturalHeight,
		);
		event.currentTarget.focus({ preventScroll: true });
		event.currentTarget.setPointerCapture(event.pointerId);
		rotationDrag.current = {
			pointerId: event.pointerId,
			centerX,
			centerY,
			bearing: Math.atan2(event.clientY - centerY, event.clientX - centerX),
			delta: 0,
			frameWidth: frame.width,
			frameHeight: frame.height,
			imageWidth: preview.naturalWidth * fit,
			imageHeight: preview.naturalHeight * fit,
		};
		setRotation({ delta: 0, scale: 1 });
	}

	function moveRotation(event: PointerEvent<HTMLDivElement>) {
		const drag = rotationDrag.current;
		if (drag?.pointerId !== event.pointerId) return;
		const x = event.clientX - drag.centerX;
		const y = event.clientY - drag.centerY;
		if (Math.hypot(x, y) < 12) return;
		const radians = Math.atan2(y, x) - drag.bearing;
		drag.delta = (((radians * 180) / Math.PI + 540) % 360) - 180;
		const cos = Math.abs(Math.cos(radians));
		const sin = Math.abs(Math.sin(radians));
		setRotation({
			delta: drag.delta,
			scale: Math.min(
				1,
				drag.frameWidth / (drag.imageWidth * cos + drag.imageHeight * sin),
				drag.frameHeight / (drag.imageWidth * sin + drag.imageHeight * cos),
			),
		});
	}

	function endRotation(event: PointerEvent<HTMLDivElement>, commit = false) {
		const drag = rotationDrag.current;
		if (drag?.pointerId !== event.pointerId) return;
		rotationDrag.current = null;
		setRotation(undefined);
		if (commit && visible && drag.delta) setAngle(draggedAngle(drag.delta));
	}

	function applyCrop() {
		const local = selectedCrop();
		if (!local || (local.width > 0.999 && local.height > 0.999)) return;
		const prior = edit.crop ?? { x: 0, y: 0, width: 1, height: 1 };
		setEdit({
			...edit,
			crop: {
				x: prior.x + local.x * prior.width,
				y: prior.y + local.y * prior.height,
				width: local.width * prior.width,
				height: local.height * prior.height,
			},
		});
	}

	function startPerspectiveCrop() {
		const { x, y, width, height } = edit.crop ?? {
			x: 0,
			y: 0,
			width: 1,
			height: 1,
		};
		const right = Math.min(1, x + width);
		const bottom = Math.min(1, y + height);
		setCorners(
			edit.perspective ?? [
				{ x, y },
				{ x: right, y },
				{ x: right, y: bottom },
				{ x, y: bottom },
			],
		);
		setCropStatus("");
	}

	function applyPerspectiveCrop() {
		if (!corners) return;
		const fullPage = corners.every(
			({ x, y }, index) =>
				x === fullPageCorners[index].x && y === fullPageCorners[index].y,
		);
		setEdit({
			...edit,
			crop: undefined,
			perspective: fullPage ? undefined : corners,
		});
		setCorners(undefined);
		setCropStatus(fullPage ? "" : "Perspective crop applied.");
	}

	async function detectCrop() {
		setDetecting(true);
		setCropStatus("");
		try {
			const crop = await autoCrop(edit);
			if (crop) {
				setEdit((current) =>
					current === edit ? { ...current, crop } : current,
				);
				setCropStatus("Automatic crop applied.");
			} else {
				setCropStatus("No clear document boundary. Use manual crop.");
			}
		} catch (error) {
			setCropFeedback({
				message:
					error instanceof Error && !(error instanceof TypeError)
						? error.message
						: "Automatic crop failed. Use manual crop or try again.",
				failed: true,
			});
		} finally {
			setDetecting(false);
		}
	}

	return (
		<div className="inline-editor">
			<section className="editor-workspace" aria-label={t("Page editor")}>
				<EditorPreview
					cropping={tool === "crop"}
					locked={rotation !== undefined}
					height={previewHeight}
					resize={resizePreview}
				>
					{pending && <p aria-live="polite">{t("Rendering page…")}</p>}
					{selectingPerspective ? (
						!pending &&
						!error && (
							<PerspectiveCrop
								image={image}
								corners={corners}
								change={setCorners}
							/>
						)
					) : tool === "crop" ? (
						<div
							ref={cropHost}
							className="crop-host"
							hidden={pending || Boolean(error)}
						/>
					) : (
						!pending &&
						!error && (
							<img
								ref={previewImage}
								src={image}
								alt={t("Page preview")}
								draggable={false}
								style={
									rotation
										? {
												transform: `rotate(${rotation.delta}deg) scale(${rotation.scale})`,
											}
										: undefined
								}
							/>
						)
					)}
					{tool === "transform" && !pending && !error && image !== source && (
						<div
							className="rotation-orbit"
							style={
								rotation
									? { transform: `rotate(${rotation.delta}deg)` }
									: undefined
							}
						>
							<div
								className="rotation-handle"
								role="slider"
								tabIndex={0}
								aria-label={t("Drag to rotate")}
								aria-valuemin={-360}
								aria-valuemax={360}
								aria-valuenow={displayedAngle}
								aria-valuetext={`${displayedAngle}°`}
								title={t("Drag to rotate")}
								onPointerDown={startRotation}
								onPointerMove={moveRotation}
								onPointerUp={(event) => endRotation(event, true)}
								onLostPointerCapture={endRotation}
								onKeyDown={(event) => {
									const drag = rotationDrag.current;
									if (drag) {
										if (event.key === "Escape")
											event.currentTarget.releasePointerCapture(drag.pointerId);
										return;
									}
									const step = event.shiftKey ? 10 : 1;
									const angles: Record<string, number> = {
										ArrowLeft: Math.max(-360, edit.angle - step),
										ArrowDown: Math.max(-360, edit.angle - step),
										ArrowRight: Math.min(360, edit.angle + step),
										ArrowUp: Math.min(360, edit.angle + step),
										Home: -360,
										End: 360,
									};
									if (!Object.hasOwn(angles, event.key)) return;
									event.preventDefault();
									setAngle(angles[event.key]);
								}}
							>
								<RotateCw aria-hidden="true" size={18} />
							</div>
						</div>
					)}
				</EditorPreview>
				<div className="editor-tools" inert={rotation !== undefined}>
					{error && (
						<div className="editor-preview-error">
							<p className="pipeline-error" role="alert">
								{t(error)}
							</p>
							<Button
								icon={RefreshCw}
								variant="default"
								onClick={() => setPreviewAttempt((attempt) => attempt + 1)}
							>
								{t("Retry page preview")}
							</Button>
						</div>
					)}
					<fieldset className="tool-selector" aria-label={t("Page tools")}>
						{tools.map(({ id, name, icon }) => (
							<Button
								key={id}
								icon={icon}
								variant="ghost"
								aria-pressed={tool === id}
								onClick={() => {
									setTool(id);
									if (id !== "crop") setCorners(undefined);
								}}
							>
								<span>{t(name)}</span>
							</Button>
						))}
					</fieldset>
					{tool === "transform" && (
						<div className="tool-panel">
							{hasCrop && (
								<p className="tool-hint">
									{t("Changing orientation clears the crop.")}
								</p>
							)}
							<fieldset className="tool-buttons" aria-label={t("Orientation")}>
								<Button
									icon={RotateCcw}
									title={t("Rotate left")}
									aria-label={t("Rotate left")}
									onClick={() => rotate(-90)}
								/>
								<Button
									icon={RotateCw}
									title={t("Rotate right")}
									aria-label={t("Rotate right")}
									onClick={() => rotate(90)}
								/>
								<Button
									icon={FlipHorizontal2}
									title={t("Mirror")}
									aria-label={t("Mirror")}
									aria-pressed={edit.mirror}
									onClick={() => changeOrientation({ mirror: !edit.mirror })}
								/>
								<Button
									icon={FlipVertical2}
									title={t("Flip vertically")}
									aria-label={t("Flip vertically")}
									aria-pressed={edit.flip}
									onClick={() => changeOrientation({ flip: !edit.flip })}
								/>
							</fieldset>
							<label>
								{t("Angle (degrees)")}
								<input
									type="text"
									inputMode="decimal"
									value={rotation ? String(displayedAngle) : angleInput}
									onBlur={() => setAngleInput(String(edit.angle))}
									onChange={(event) => {
										const value = event.target.value;
										setAngleInput(value);
										if (!/^-?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value)) return;
										const angle = Number(value.replace(",", "."));
										if (
											Math.abs(angle) <= 360 &&
											angle !== edit.angle &&
											!changeOrientation({ angle })
										)
											setAngleInput(String(edit.angle));
									}}
								/>
							</label>

							<Button
								icon={Sparkles}
								aria-pressed={edit.deskew}
								onClick={() => changeOrientation({ deskew: !edit.deskew })}
							>
								{t("Automatic deskew")}
							</Button>
						</div>
					)}
					{tool === "crop" && (
						<div className="tool-panel">
							{selectingPerspective && (
								<p>
									{t(
										"Drag the corners to the page edges. Use the arrow keys to adjust a focused corner.",
									)}
								</p>
							)}
							<div className="tool-buttons">
								{selectingPerspective ? (
									<>
										<Button
											icon={Crop}
											disabled={pending || Boolean(error)}
											onClick={applyPerspectiveCrop}
										>
											{t("Apply perspective crop")}
										</Button>
										<Button
											icon={RotateCcw}
											onClick={() => setCorners(undefined)}
										>
											{t("Cancel")}
										</Button>
									</>
								) : (
									<>
										<Button
											icon={Crop}
											disabled={pending || detecting || Boolean(error)}
											onClick={applyCrop}
										>
											{t("Apply crop")}
										</Button>
										<Button
											icon={Sparkles}
											disabled={pending || detecting || Boolean(error)}
											onClick={() => void detectCrop()}
										>
											{t("Automatic crop")}
										</Button>
										<Button
											icon={ScanLine}
											disabled={pending || detecting || Boolean(error)}
											onClick={startPerspectiveCrop}
										>
											{t("Perspective crop")}
										</Button>
									</>
								)}
							</div>
							{cropStatus && (
								<p
									className={cropFailed ? "pipeline-error" : undefined}
									role={cropFailed ? "alert" : "status"}
								>
									{t(cropStatus)}
								</p>
							)}
						</div>
					)}
					{tool === "adjust" && (
						<div className="tool-panel">
							{" "}
							<label>
								{t("Image filter")}
								<select
									value={edit.filter ?? "none"}
									onChange={(event) => {
										const filter = pageFilterIds.find(
											(id) => id === event.target.value,
										);
										if (filter) setEdit({ ...edit, filter });
									}}
								>
									{Object.entries(pageFilters).map(([id, label]) => (
										<option value={id} key={id}>
											{t(label)}
										</option>
									))}
								</select>
							</label>
						</div>
					)}
					<footer className="editor-footer">
						{historyActions}
						<div className="actions editor-commit">
							{dirty && (
								<Button
									icon={RotateCcw}
									variant="ghost"
									onClick={() => {
										setEdit(initial);
										setAngleInput(String(initial.angle));
										setCropStatus("");
										setCorners(undefined);
									}}
								>
									{t("Discard edits")}
								</Button>
							)}
							<Button
								icon={RotateCcw}
								variant="ghost"
								aria-label={t("Reset edits")}
								title={t("Reset edits")}
								onClick={() => {
									setAngleInput("0");
									setEdit(defaultEdit);
									setCropStatus("");
									setCorners(undefined);
								}}
							/>
							<Button
								icon={Check}
								ref={saveButton}
								variant="default"
								className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
								disabled={!dirty}
								// Export can direct focus here while the edited preview renders.
								aria-disabled={saveUnavailable || undefined}
								onClick={() => {
									if (saveUnavailable) return;
									void fetch(image)
										.then((response) => response.blob())
										.then((blob) => save(edit, URL.createObjectURL(blob)))
										.catch(() => setError("Could not save page preview."));
								}}
							>
								{t("Save edits")}
							</Button>
						</div>
					</footer>
				</div>
			</section>
		</div>
	);
}
