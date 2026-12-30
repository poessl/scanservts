import { expect, test } from "@rstest/core";
import { fakeScannerDirectory } from "../src/fake-scanner.js";
import {
	fitPaper,
	isGeometryOption,
	millimetersFromPixels,
	pixelsFromMillimeters,
	updateGeometry,
} from "../src/scan-geometry.js";

test("paper presets fit each source and geometry respects the scan origin and locked ratio", async () => {
	const flatbed = (
		await fakeScannerDirectory.capabilities("fake", "flatbed")
	).options.filter(isGeometryOption);
	const feeder = (
		await fakeScannerDirectory.capabilities("fake", "duplex")
	).options.filter(isGeometryOption);
	const legal = { width: 215.9, height: 355.6 };
	const page = fitPaper(flatbed, {}, legal);
	expect(page["-y"]).toBeCloseTo(297);
	expect(Number(page["-x"]) / Number(page["-y"])).toBeCloseTo(
		legal.width / legal.height,
	);
	expect(fitPaper(feeder, {}, legal)["-y"]).toBeCloseTo(355.6);
	const left = flatbed.find((field) => field.id === "-l");
	if (!left) throw new Error("Missing left offset");
	const moved = updateGeometry(flatbed, { "-x": 200, "-y": 200 }, left, 36, 1);
	expect(moved).toMatchObject({ "-l": 36, "-x": 180, "-y": 180 });
	expect(pixelsFromMillimeters(25.4, 600)).toBe(600);
	expect(millimetersFromPixels(300, 600)).toBeCloseTo(12.7);
});
