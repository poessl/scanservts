import { AlertCircle, AlertTriangle, ChevronDown, History } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useText } from "./language.js";

type ActivityLevel = "info" | "warning" | "error";
export type RecordActivity = (message: string, level?: ActivityLevel) => void;
type Entry = { id: number; message: string; level: ActivityLevel; time: Date };
const wideScreen = "(min-width: 60rem)";

export function useActivityLog() {
	const sequence = useRef(0);
	const [entries, setEntries] = useState<Entry[]>([]);
	const [wide, setWide] = useState(() => matchMedia(wideScreen).matches);
	const [expanded, setExpanded] = useState<boolean>();
	const open = expanded ?? wide;

	useEffect(() => {
		const media = matchMedia(wideScreen);
		const sync = () => setWide(media.matches);
		media.addEventListener("change", sync);
		return () => media.removeEventListener("change", sync);
	}, []);

	const record = useCallback<RecordActivity>((message, level = "info") => {
		const entry = { id: ++sequence.current, message, level, time: new Date() };
		setEntries((current) => [entry, ...current.slice(0, 29)]);
		if (level !== "info") setExpanded(true);
	}, []);

	return { entries, open, setExpanded, record };
}

export function ActivityLog({
	entries,
	open,
	setExpanded,
}: Pick<
	ReturnType<typeof useActivityLog>,
	"entries" | "open" | "setExpanded"
>) {
	const t = useText();
	const latest = entries[0];
	const formatTime = new Intl.DateTimeFormat(
		document.documentElement.lang || undefined,
		{ timeStyle: "short" },
	);

	return (
		<aside className="activity-log sheet" aria-label={t("Activity log")}>
			<details
				open={open}
				onToggle={(event) => {
					const expanded = event.currentTarget.open;
					if (expanded !== open) setExpanded(expanded);
				}}
			>
				<summary className="disclosure-title">
					<History aria-hidden="true" />
					{t("Activity log")}
					<ChevronDown className="disclosure-arrow" aria-hidden="true" />
				</summary>
				{entries.length ? (
					<ol className="activity-entries">
						{entries.map(({ id, message, level, time }) => (
							<li key={id} data-level={level}>
								<time dateTime={time.toISOString()}>
									{formatTime.format(time)}
								</time>
								<p>
									{level === "warning" && (
										<AlertTriangle role="img" aria-label={t("Warning")} />
									)}
									{level === "error" && (
										<AlertCircle role="img" aria-label={t("Error")} />
									)}
									{t(message)}
								</p>
							</li>
						))}
					</ol>
				) : (
					<p className="activity-empty">{t("No activity yet.")}</p>
				)}
			</details>
			<p className={open ? "sr-only" : "activity-latest"} role="status">
				{latest && <span key={latest.id}>{t(latest.message)}</span>}
			</p>
		</aside>
	);
}
