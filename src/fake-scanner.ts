import { setTimeout as wait } from "node:timers/promises";
import type { PageCapture, ScannerDirectory } from "./scanner.js";

export const fakeScannerDirectory: ScannerDirectory = {
	async list() {
		return [{ id: "fake", label: "Demo scanner" }];
	},
	async capabilities(_scannerId, sourceId) {
		return {
			sources: [
				{ id: "flatbed", label: "Flatbed", duplex: false },
				{ id: "duplex", label: "Duplex feeder", duplex: true },
			],
			options: [
				{
					kind: "boolean",
					id: "deskew",
					label: "Driver deskew",
					default: false,
				},
				{
					kind: "choice",
					id: "resolution",
					label: "Resolution",
					values: ["150", "300", "600"],
					default: "300",
				},
				{
					kind: "number",
					id: "-l",
					label: "Left",
					min: 0,
					max: 216,
					step: 0.1,
					default: 0,
				},
				{
					kind: "number",
					id: "-t",
					label: "Top",
					min: 0,
					max: 356,
					step: 0.1,
					default: 0,
				},
				{
					kind: "number",
					id: "-x",
					label: "Width",
					min: 1,
					max: 216,
					step: 0.1,
					default: 216,
				},
				{
					kind: "number",
					id: "-y",
					label: "Height",
					min: 1,
					max: sourceId === "duplex" ? 356 : 297,
					step: 0.1,
					default: sourceId === "duplex" ? 356 : 297,
				},
			],
		};
	},
};

const sample = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAHgAAACqCAAAAABD+dQqAAABCklEQVR4nO3VsRECAAzDQCZj/41omcBcRHyBQlrgO/vx+lEPYWFhYWFhYWFhYeH/gZ8fK8CfgQL8HTAhM1wFajAFMNwCCHySsLAwLs2O77QEJmSGq0ANpgCGWwCBTxIWFsal2fGdlsCEzHAVqMEUwHALIPBJwsLCuDQ7vtMSmJAZrgI1mAIYbgEEPklYWBiXZsd3WgITMsNVoAZTAMMtgMAnCQsL49Ls+E5LYEJmuArUYApguAUQ+CRhYWFcmh3faQlMyAxXgRpMAQy3AAKfJCwsjEuz4zstgQmZ4SpQgymA4RZA4JOEhYVxaXZ8pyUwITNcBWowBTDcAgh8krCwsLCwsLCwsLCwMO8NHICXyKxvJ2wAAAAASUVORK5CYII=",
	"base64",
);

export const fakePageCapture: PageCapture = {
	async *capture(request, signal) {
		const pageCount =
			request.mode === "preview"
				? 1
				: request.sourceId === "duplex"
					? request.mode === "batch"
						? 4
						: 2
					: 1;
		for (let index = 0; index < pageCount; index++) {
			await wait(100, undefined, { signal });
			yield { bytes: sample, contentType: "image/png" };
		}
	},
};
