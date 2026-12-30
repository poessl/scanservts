import { type PointerEvent, useRef, useState } from "react";
import { useText } from "./language.js";
import { type CropCorners, isConvexCrop } from "./page-edit-types.js";

const cornerLabels = [
	"Top left corner",
	"Top right corner",
	"Bottom right corner",
	"Bottom left corner",
] as const;

export function PerspectiveCrop({
	image,
	corners,
	change,
}: {
	image: string;
	corners: CropCorners;
	change: (corners: CropCorners) => void;
}) {
	const t = useText();
	const [aspect, setAspect] = useState(1);
	const frame = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id: number; x: number; y: number }>(null);

	function move(index: number, x: number, y: number) {
		const limit = (value: number) => Math.min(1, Math.max(0, value));
		const next: CropCorners = [...corners];
		next[index] = { x: limit(x), y: limit(y) };
		if (isConvexCrop(next)) change(next);
	}

	function start(event: PointerEvent<HTMLButtonElement>, index: number) {
		const bounds = frame.current?.getBoundingClientRect();
		if (!bounds || drag.current || event.button !== 0) return;
		drag.current = {
			id: event.pointerId,
			x: event.clientX - corners[index].x * bounds.width,
			y: event.clientY - corners[index].y * bounds.height,
		};
		event.currentTarget.setPointerCapture(event.pointerId);
	}

	return (
		<div
			className="perspective-frame"
			ref={frame}
			style={{
				width: `min(calc(100cqw - var(--target) - 8px), calc((100cqh - var(--target) - 8px) * ${aspect}))`,
			}}
		>
			<img
				src={image}
				alt={t("Page to crop")}
				draggable={false}
				onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
					setAspect(naturalWidth / naturalHeight)
				}
			/>
			<svg
				className="perspective-outline"
				viewBox="0 0 100 100"
				preserveAspectRatio="none"
				aria-hidden="true"
			>
				<polygon
					points={corners.map(({ x, y }) => `${x * 100},${y * 100}`).join(" ")}
				/>
			</svg>
			{cornerLabels.map((label, index) => (
				<button
					key={label}
					type="button"
					className="perspective-corner"
					aria-label={t(label)}
					title={t(label)}
					style={{
						left: `${corners[index].x * 100}%`,
						top: `${corners[index].y * 100}%`,
					}}
					onPointerDown={(event) => start(event, index)}
					onPointerMove={(event) => {
						const active = drag.current;
						const bounds = frame.current?.getBoundingClientRect();
						if (
							active?.id !== event.pointerId ||
							!bounds?.width ||
							!bounds.height
						)
							return;
						move(
							index,
							(event.clientX - active.x) / bounds.width,
							(event.clientY - active.y) / bounds.height,
						);
					}}
					onLostPointerCapture={(event) => {
						if (drag.current?.id === event.pointerId) drag.current = null;
					}}
					onKeyDown={(event) => {
						const step = event.shiftKey ? 0.05 : 0.01;
						const { x, y } = corners[index];
						switch (event.key) {
							case "ArrowLeft":
								move(index, x - step, y);
								break;
							case "ArrowRight":
								move(index, x + step, y);
								break;
							case "ArrowUp":
								move(index, x, y - step);
								break;
							case "ArrowDown":
								move(index, x, y + step);
								break;
							default:
								return;
						}
						event.preventDefault();
					}}
				/>
			))}
		</div>
	);
}
