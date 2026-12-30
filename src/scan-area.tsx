import { Crop } from "lucide-react";
import { paperPresets } from "./export-format.js";
import { useText } from "./language.js";
import {
	fitPaper,
	type GeometryOption,
	geometryValue,
	millimetersFromPixels,
	pixelsFromMillimeters,
	resolutionDpi,
	type ScanValues,
	updateGeometry,
} from "./scan-geometry.js";
import { Disclosure } from "./ui.js";

const presets = Object.entries(paperPresets);

type Props = {
	collapsible: boolean;
	fields: GeometryOption[];
	values: ScanValues;
	setValues: (value: ScanValues) => void;
	unit: "mm" | "px";
	setUnit: (unit: "mm" | "px") => void;
	ratio?: number;
	setRatio: (ratio?: number) => void;
};

export function ScanArea({
	collapsible,
	fields,
	values,
	setValues,
	unit,
	setUnit,
	ratio,
	setRatio,
}: Props) {
	const t = useText();
	const dpi = resolutionDpi(values);
	const isPixel = unit === "px" && dpi !== undefined;
	const width = fields.find((field) => field.id === "-x");
	const height = fields.find((field) => field.id === "-y");

	const availablePresets =
		width && height
			? presets.filter(
					([, preset]) =>
						preset.width >= width.min &&
						preset.width <= width.max &&
						preset.height >= height.min &&
						preset.height <= height.max,
				)
			: [];

	function matchesDimension(field: GeometryOption, size: number) {
		const actual = geometryValue(values, field);
		const rounded = (mm: number) => mm.toFixed(5);
		return (
			rounded(actual) === rounded(size) ||
			(dpi !== undefined &&
				rounded(actual) ===
					rounded(millimetersFromPixels(pixelsFromMillimeters(size, dpi), dpi)))
		);
	}

	const selectedPreset =
		width &&
		height &&
		availablePresets.find(
			([, preset]) =>
				matchesDimension(width, preset.width) &&
				matchesDimension(height, preset.height),
		)?.[0];

	const controls = (
		<>
			{width && height && (
				<>
					<label>
						{t("Paper preset")}
						<select
							value={selectedPreset || ""}
							onChange={(event) => {
								const preset = availablePresets.find(
									([id]) => id === event.target.value,
								)?.[1];
								if (!preset) return;
								setValues(fitPaper(fields, values, preset));
								if (ratio) setRatio(preset.width / preset.height);
							}}
						>
							<option value="" disabled>
								{t("Custom size")}
							</option>
							{availablePresets.map(([id, preset]) => (
								<option key={id} value={id}>
									{preset.label}
								</option>
							))}
						</select>
					</label>
					<label className="toggle">
						{t("Lock aspect ratio")}
						<input
							type="checkbox"
							checked={Boolean(ratio)}
							onChange={(event) => {
								const w = geometryValue(values, width);
								const h = geometryValue(values, height);
								setRatio(
									event.target.checked && w > 0 && h > 0 ? w / h : undefined,
								);
							}}
						/>
					</label>
				</>
			)}
			<label>
				{t("Scan area units")}
				<select
					value={isPixel ? "px" : "mm"}
					onChange={(event) =>
						setUnit(event.target.value === "px" ? "px" : "mm")
					}
				>
					<option value="mm">{t("Millimeters")}</option>
					<option value="px" disabled={!dpi}>
						{t("Pixels at scan resolution")}
					</option>
				</select>
			</label>
			<div className="geometry-fields">
				{fields.map((field) => {
					const mm = geometryValue(values, field);
					return (
						<label key={field.id}>
							{t(field.label)} ({isPixel ? "px" : "mm"})
							<input
								type="number"
								step={isPixel ? 1 : "any"}
								value={
									isPixel
										? pixelsFromMillimeters(mm, dpi)
										: Number(mm.toFixed(5))
								}
								onChange={(event) => {
									const value = event.target.valueAsNumber;
									setValues(
										updateGeometry(
											fields,
											values,
											field,
											isPixel ? millimetersFromPixels(value, dpi) : value,
											ratio,
										),
									);
								}}
							/>
						</label>
					);
				})}
			</div>
		</>
	);
	return collapsible ? (
		<Disclosure title={t("Scan area")} icon={Crop} className="scan-area">
			{controls}
		</Disclosure>
	) : (
		<section className="scan-area" aria-label={t("Scan area")}>
			<h4 className="scan-section-title">{t("Scan area")}</h4>
			{controls}
		</section>
	);
}
