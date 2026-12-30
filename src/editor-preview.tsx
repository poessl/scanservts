import { GripHorizontal, Hand, Maximize, Minus, Plus } from "lucide-react";
import {
	type PointerEvent,
	type ReactNode,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useText } from "./language.js";
import { Button } from "./ui.js";

const minHeight = 176;
const maxHeight = 1100;
const maxZoom = 4;

export function EditorPreview({
	children,
	cropping,
	locked,
	height,
	resize,
}: {
	children: ReactNode;
	cropping: boolean;
	locked: boolean;
	height?: number;
	resize: (height?: number) => void;
}) {
	const t = useText();
	const viewport = useRef<HTMLElement>(null);
	const [zoom, setZoom] = useState(1);
	const [panCrop, setPanCrop] = useState(false);
	const [panning, setPanning] = useState(false);
	const [measuredHeight, setMeasuredHeight] = useState(minHeight);
	const zoomAnchor = useRef<{
		x: number;
		y: number;
		left: number;
		top: number;
	}>(null);
	const pan = useRef<{ id: number; x: number; y: number }>(null);
	const resizeDrag = useRef<{ id: number; y: number; height: number }>(null);
	const canPan = zoom > 1 && (!cropping || panCrop) && !locked;

	useEffect(() => {
		const view = viewport.current;
		if (!view) return;
		const observer = new ResizeObserver(() => {
			if (view.offsetHeight) setMeasuredHeight(view.offsetHeight);
		});
		observer.observe(view);
		return () => observer.disconnect();
	}, []);

	function zoomTo(requested: number, x?: number, y?: number) {
		const view = viewport.current;
		const next = Math.min(maxZoom, Math.max(1, requested));
		if (!view || next === zoom || locked) return;
		const left = x ?? view.clientWidth / 2;
		const top = y ?? view.clientHeight / 2;
		zoomAnchor.current = {
			x: (view.scrollLeft + left) / zoom,
			y: (view.scrollTop + top) / zoom,
			left,
			top,
		};
		if (next === 1) setPanCrop(false);
		setZoom(next);
	}

	useLayoutEffect(() => {
		const view = viewport.current;
		const anchor = zoomAnchor.current;
		if (!view || !anchor) return;
		zoomAnchor.current = null;
		view.scrollTo(anchor.x * zoom - anchor.left, anchor.y * zoom - anchor.top);
	}, [zoom]);

	const zoomWithWheel = useEffectEvent((event: WheelEvent) => {
		const view = viewport.current;
		if (!view || (!event.ctrlKey && !event.metaKey) || locked || !event.deltaY)
			return;
		event.preventDefault();
		const bounds = view.getBoundingClientRect();
		zoomTo(
			zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1),
			event.clientX - bounds.left,
			event.clientY - bounds.top,
		);
	});

	useEffect(() => {
		const view = viewport.current;
		if (!view) return;
		const handleWheel = (event: WheelEvent) => zoomWithWheel(event);
		view.addEventListener("wheel", handleWheel, { passive: false });
		return () => view.removeEventListener("wheel", handleWheel);
	}, []);

	function startPan(event: PointerEvent<HTMLElement>) {
		if (
			!canPan ||
			event.button !== 0 ||
			event.pointerType === "touch" ||
			pan.current ||
			(event.target instanceof Element &&
				event.target.closest("button, [role=slider]"))
		)
			return;
		const view = event.currentTarget;
		event.preventDefault();
		view.focus({ preventScroll: true });
		view.setPointerCapture(event.pointerId);
		pan.current = {
			id: event.pointerId,
			x: event.clientX + view.scrollLeft,
			y: event.clientY + view.scrollTop,
		};
		setPanning(true);
	}

	function resizeTo(value: number) {
		resize(Math.round(Math.min(maxHeight, Math.max(minHeight, value))));
	}

	return (
		<div className="editor-preview">
			<fieldset className="preview-tools" aria-label={t("Preview controls")}>
				<Button
					icon={Minus}
					variant="ghost"
					aria-label={t("Zoom out")}
					title={t("Zoom out")}
					disabled={locked || zoom === 1}
					onClick={() => zoomTo(zoom / 1.25)}
				/>
				<output aria-label={t("Preview zoom")}>
					{Math.round(zoom * 100)}%
				</output>
				<Button
					icon={Plus}
					variant="ghost"
					aria-label={t("Zoom in")}
					title={t("Zoom in")}
					disabled={locked || zoom === maxZoom}
					onClick={() => zoomTo(zoom * 1.25)}
				/>
				<Button
					icon={Maximize}
					variant="ghost"
					disabled={locked || zoom === 1}
					onClick={() => zoomTo(1)}
				>
					{t("Fit page")}
				</Button>
				{cropping && (
					<Button
						icon={Hand}
						variant="ghost"
						aria-pressed={panCrop}
						aria-label={t("Pan preview")}
						title={t("Pan preview")}
						disabled={locked || zoom === 1}
						onClick={() => setPanCrop(!panCrop)}
					/>
				)}
			</fieldset>
			<section
				ref={viewport}
				className="editor-viewport"
				aria-label={t("Page preview viewport")}
				tabIndex={zoom > 1 ? 0 : -1}
				style={{ height }}
				data-pan={canPan || undefined}
				data-panning={panning || undefined}
				onPointerDown={startPan}
				onPointerMove={(event) => {
					const drag = pan.current;
					if (drag?.id === event.pointerId)
						event.currentTarget.scrollTo(
							drag.x - event.clientX,
							drag.y - event.clientY,
						);
				}}
				onLostPointerCapture={(event) => {
					if (pan.current?.id !== event.pointerId) return;
					pan.current = null;
					setPanning(false);
				}}
			>
				<div
					className="editor-canvas"
					inert={cropping && panCrop}
					style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}
				>
					{children}
				</div>
			</section>
			<div
				className="preview-resize"
				role="slider"
				aria-orientation="vertical"
				aria-label={t("Resize preview")}
				title={t("Resize preview")}
				aria-valuemin={minHeight}
				aria-valuemax={maxHeight}
				aria-valuenow={measuredHeight}
				tabIndex={locked ? -1 : 0}
				onPointerDown={(event) => {
					if (locked || event.button !== 0 || resizeDrag.current) return;
					event.currentTarget.focus({ preventScroll: true });
					event.currentTarget.setPointerCapture(event.pointerId);
					resizeDrag.current = {
						id: event.pointerId,
						y: event.clientY,
						height: viewport.current?.offsetHeight ?? measuredHeight,
					};
				}}
				onPointerMove={(event) => {
					const drag = resizeDrag.current;
					if (drag?.id === event.pointerId)
						resizeTo(drag.height + event.clientY - drag.y);
				}}
				onLostPointerCapture={(event) => {
					if (resizeDrag.current?.id === event.pointerId)
						resizeDrag.current = null;
				}}
				onDoubleClick={() => {
					if (!locked) resize();
				}}
				onKeyDown={(event) => {
					if (locked) return;
					const height = viewport.current?.offsetHeight ?? measuredHeight;
					const sizes: Record<string, number> = {
						ArrowUp: height + 24,
						ArrowDown: height - 24,
						Home: minHeight,
						End: maxHeight,
					};
					if (event.key === "Enter") resize();
					else if (Object.hasOwn(sizes, event.key)) resizeTo(sizes[event.key]);
					else return;
					event.preventDefault();
				}}
			>
				<GripHorizontal size={18} aria-hidden="true" />
			</div>
		</div>
	);
}
