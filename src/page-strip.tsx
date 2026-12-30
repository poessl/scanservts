import {
	closestCenter,
	DndContext,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	horizontalListSortingStrategy,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
} from "@dnd-kit/sortable";
import { GripVertical } from "lucide-react";
import type { ReactNode } from "react";
import { useText } from "./language.js";
import { Button } from "./ui.js";

function PageItem({
	id,
	number,
	active,
	select,
	children,
}: {
	id: string;
	number: number;
	active: boolean;
	select: () => void;
	children: ReactNode;
}) {
	const t = useText();
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		transform,
		transition,
		isDragging,
		isOver,
	} = useSortable({ id });
	return (
		<li
			ref={setNodeRef}
			data-dragging={isDragging || undefined}
			data-drop-target={isOver && !isDragging ? "" : undefined}
			style={{
				transform: transform
					? `translate3d(${transform.x}px, 0, 0)`
					: undefined,
				transition,
			}}
		>
			<button
				type="button"
				className="page-tile"
				aria-label={t("Edit page {number}", { number })}
				aria-pressed={active}
				onClick={select}
			>
				{children}
				<span>{number}</span>
			</button>
			<Button
				ref={setActivatorNodeRef}
				className="page-grip"
				icon={GripVertical}
				variant="ghost"
				{...attributes}
				{...listeners}
				aria-label={t("Reorder page {number}", { number })}
				title={t("Reorder page {number}", { number })}
			/>
		</li>
	);
}

export function PageStrip({
	items,
	active,
	select,
	move,
	thumbnail,
}: {
	items: string[];
	active: string;
	select: (id: string) => void;
	move: (from: number, offset: number) => void;
	thumbnail: (index: number) => ReactNode;
}) {
	const t = useText();
	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	);
	return (
		<DndContext
			sensors={sensors}
			collisionDetection={closestCenter}
			onDragEnd={({ active, over }) => {
				if (!over || active.id === over.id) return;
				const from = items.indexOf(String(active.id));
				const to = items.indexOf(String(over.id));
				if (from >= 0 && to >= 0) move(from, to - from);
			}}
		>
			<SortableContext items={items} strategy={horizontalListSortingStrategy}>
				<ol className="page-strip" aria-label={t("Document pages")}>
					{items.map((id, index) => (
						<PageItem
							key={id}
							id={id}
							number={index + 1}
							active={id === active}
							select={() => select(id)}
						>
							{thumbnail(index)}
						</PageItem>
					))}
				</ol>
			</SortableContext>
		</DndContext>
	);
}
