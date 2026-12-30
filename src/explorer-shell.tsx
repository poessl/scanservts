import {
	Check,
	ChevronLeft,
	ChevronRight,
	Pencil,
	Trash2,
	X,
} from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { useText } from "./language.js";
import { Button } from "./ui.js";

export type ExplorerItem = {
	id: string;
	name: string;
	icon: ReactNode;
	meta?: ReactNode;
	readOnly?: boolean;
};

export function ExplorerShell({
	label,
	detailLabel,
	items,
	selected,
	select,
	backLabel,
	listTools,
	feedback,
	emptyList,
	emptyDetail,
	draftTitle,
	actions,
	children,
	rename,
	remove,
	busy,
	managementDisabled,
}: {
	label: string;
	detailLabel: string;
	items: ExplorerItem[];
	selected?: ExplorerItem;
	select: (id: string) => void;
	backLabel: string;
	listTools?: ReactNode;
	feedback?: ReactNode;
	emptyList?: ReactNode;
	emptyDetail?: ReactNode;
	draftTitle?: string;
	actions?: ReactNode;
	children?: ReactNode;
	rename?: (id: string, name: string) => Promise<boolean>;
	remove?: (id: string) => Promise<void>;
	busy?: boolean;
	managementDisabled?: boolean;
}) {
	const t = useText();
	const detailId = useId();
	const list = useRef<HTMLElement>(null);
	const heading = useRef<HTMLHeadingElement>(null);
	const lastRow = useRef<HTMLButtonElement>(null);
	const [listSelection, setListSelection] = useState<string>();
	const browsing = Boolean(selected && listSelection === selected.id);
	const [draft, setDraft] = useState<{ id: string; name: string }>();
	const editing = selected && draft?.id === selected.id ? draft : undefined;
	const title = selected?.name ?? draftTitle;
	const manageable = selected && !selected.readOnly;
	const controlsDisabled = busy || managementDisabled;

	const focusName = useCallback((input: HTMLInputElement | null) => {
		input?.focus();
		input?.select();
	}, []);

	useEffect(() => {
		if (draftTitle) heading.current?.focus();
	}, [draftTitle]);

	function focusHeading() {
		requestAnimationFrame(() => heading.current?.focus());
	}

	function startRename(item: ExplorerItem) {
		setListSelection(undefined);
		setDraft({ id: item.id, name: item.name });
	}

	function back() {
		setDraft(undefined);
		if (selected) setListSelection(selected.id);
		else select("");
		requestAnimationFrame(() => {
			if (lastRow.current?.isConnected) lastRow.current.focus();
			else list.current?.focus();
		});
	}

	async function deleteItem(id: string) {
		await remove?.(id);
		requestAnimationFrame(() => {
			if (document.activeElement !== document.body) return;
			if (list.current?.offsetParent) list.current.focus();
			else heading.current?.focus();
		});
	}

	return (
		<div className="explorer-shell">
			{feedback}
			<div
				className="library-split"
				data-detail-open={title && !browsing ? "" : undefined}
			>
				<section
					className="sheet library-list"
					aria-label={label}
					tabIndex={-1}
					ref={list}
				>
					{listTools}
					{items.length ? (
						<ul className="library-rows" aria-label={label}>
							{items.map((item) => {
								const active = item.id === selected?.id;
								const renameRow =
									active && rename && !item.readOnly && !controlsDisabled;
								const deleteLabel = t("Delete {name}", { name: item.name });
								return (
									<li key={item.id}>
										<button
											type="button"
											className="library-file-row"
											aria-label={
												renameRow
													? t("Rename {name}", { name: item.name })
													: item.name
											}
											title={renameRow ? t("Rename") : undefined}
											aria-pressed={active}
											aria-controls={detailId}
											disabled={busy}
											onClick={(event) => {
												lastRow.current = event.currentTarget;
												if (renameRow) {
													startRename(item);
													return;
												}
												setDraft(undefined);
												setListSelection(undefined);
												select(item.id);
												if (
													event.detail === 0 ||
													matchMedia("(max-width: 44.99rem)").matches
												)
													focusHeading();
											}}
										>
											<span className="library-thumb">{item.icon}</span>
											<span className="library-row-copy">
												<strong>{item.name}</strong>
												{item.meta && (
													<span className="library-meta">{item.meta}</span>
												)}
											</span>
										</button>
										{renameRow && browsing && (
											<Button
												icon={ChevronRight}
												className="library-back"
												variant="ghost"
												aria-label={t("Open details for {name}", {
													name: item.name,
												})}
												onClick={() => {
													setListSelection(undefined);
													focusHeading();
												}}
											/>
										)}

										{remove && !item.readOnly && (
											<Button
												icon={Trash2}
												variant="danger"
												aria-label={deleteLabel}
												title={deleteLabel}
												disabled={controlsDisabled}
												onClick={() => void deleteItem(item.id)}
											/>
										)}
									</li>
								);
							})}
						</ul>
					) : (
						emptyList
					)}
				</section>
				<section
					className="sheet library-detail"
					id={detailId}
					aria-label={detailLabel}
				>
					{title ? (
						<>
							<Button
								className="library-back"
								icon={ChevronLeft}
								variant="ghost"
								disabled={busy}
								onClick={back}
							>
								{backLabel}
							</Button>
							<header className="library-detail-heading">
								<h3 tabIndex={-1} ref={heading} aria-label={title}>
									{manageable && rename && !editing ? (
										<button
											className="explorer-title"
											type="button"
											disabled={controlsDisabled}
											aria-label={t("Rename {name}", { name: selected.name })}
											onClick={() => startRename(selected)}
										>
											{title}
										</button>
									) : (
										title
									)}
								</h3>
								{selected?.meta && (
									<p className="library-meta">{selected.meta}</p>
								)}
							</header>
							{editing && rename && (
								<form
									className="actions explorer-rename"
									onSubmit={async (event) => {
										event.preventDefault();
										const name = editing.name.trim();
										if (!name || controlsDisabled) return;
										if (await rename(editing.id, name)) {
											setDraft(undefined);
											focusHeading();
										}
									}}
								>
									<input
										ref={focusName}
										aria-label={t("New name")}
										required
										maxLength={100}
										disabled={controlsDisabled}
										value={editing.name}
										onChange={(event) =>
											setDraft({ ...editing, name: event.target.value })
										}
										onKeyDown={(event) => {
											if (event.key === "Escape" && !busy) {
												setDraft(undefined);
												focusHeading();
											}
										}}
									/>
									<Button
										icon={Check}
										type="submit"
										variant="default"
										disabled={controlsDisabled || !editing.name.trim()}
									>
										{t("Save name")}
									</Button>
									<Button
										icon={X}
										disabled={busy}
										onClick={() => {
											setDraft(undefined);
											focusHeading();
										}}
									>
										{t("Cancel")}
									</Button>
								</form>
							)}
							{(actions || (manageable && (rename || remove))) && (
								<div className="actions library-file-actions">
									{actions}
									{manageable && (rename || remove) && (
										<div className="actions explorer-management">
											{rename && (
												<Button
													icon={Pencil}
													disabled={controlsDisabled}
													onClick={() => startRename(selected)}
												>
													{t("Rename")}
												</Button>
											)}
											{remove && (
												<Button
													icon={Trash2}
													variant="danger"
													disabled={controlsDisabled}
													onClick={() => void deleteItem(selected.id)}
												>
													{t("Delete")}
												</Button>
											)}
										</div>
									)}
								</div>
							)}
							{children}
						</>
					) : (
						emptyDetail && (
							<div className="library-detail-empty">{emptyDetail}</div>
						)
					)}
				</section>
			</div>
		</div>
	);
}
