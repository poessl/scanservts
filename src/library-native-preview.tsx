import { useEffect, useState } from "react";
import { useText } from "./language.js";

export function LibraryNativePreview({
	url,
	name,
	mimeType,
}: {
	url: string;
	name: string;
	mimeType: string;
}) {
	const t = useText();
	const [preview, setPreview] = useState<{
		source: string;
		local: string | null;
	}>();

	useEffect(() => {
		const controller = new AbortController();
		let local: string | undefined;
		// Fetching the bytes first keeps download headers out of iframe navigation.
		void fetch(url, { signal: controller.signal })
			.then(async (response) => {
				const blob = await response.blob();
				if (!response.ok || blob.type.split(";")[0] !== mimeType.split(";")[0])
					throw new Error("Unexpected preview response.");
				if (controller.signal.aborted) return;
				local = URL.createObjectURL(blob);
				setPreview({ source: url, local });
			})
			.catch(() => {
				if (!controller.signal.aborted)
					setPreview({ source: url, local: null });
			});
		return () => {
			controller.abort();
			if (local) URL.revokeObjectURL(local);
		};
	}, [url, mimeType]);

	const local = preview?.source === url ? preview.local : undefined;
	if (local)
		return (
			<iframe
				className="library-frame"
				title={t("Preview of {name}", { name })}
				src={local}
			/>
		);
	if (local === undefined)
		return (
			<p className="library-message" aria-live="polite">
				{t("Loading preview…")}
			</p>
		);
	return <p className="library-message">{t("Preview unavailable.")}</p>;
}
