import type { ScanOrientation } from "./page-edit-types.js";

export type Scanner = { id: string; label: string; continuous?: boolean };
export type ScanSource = {
	id: string;
	label: string;
	duplex: boolean;
	feeder?: boolean;
};
export type ScannerOption =
	| { kind: "boolean"; id: string; label: string; default: boolean }
	| {
			kind: "number";
			id: string;
			label: string;
			default: number;
			min: number;
			max: number;
			step: number;
	  }
	| {
			kind: "choice";
			id: string;
			label: string;
			default: string;
			values: string[];
	  };

export type SourceOptions = ScanSource & { options: ScannerOption[] | null };

export interface ScannerDirectory {
	list(refresh?: boolean): Promise<Scanner[]>;
	sourceOptions?(scannerId: string): Promise<SourceOptions[]>;
	capabilities(
		scannerId: string,
		sourceId?: string,
	): Promise<{
		sources: ScanSource[];
		options: ScannerOption[];
	}>;
}

export const scanModes = ["preview", "single", "batch", "continuous"] as const;

export type ScanRequest = {
	scannerId: string;
	sourceId: string;
	options: Record<string, boolean | number | string>;
	mode: (typeof scanModes)[number];
	autoCropPasses?: number;
	orientation?: ScanOrientation;
};

export type CapturedPage = { bytes: Uint8Array; contentType: "image/png" };

export type WaitForPaper = (signal: AbortSignal) => Promise<void>;

export interface PageCapture {
	paperSensor?(scannerId: string): Promise<WaitForPaper | undefined>;
	capture(
		request: ScanRequest,
		signal: AbortSignal,
	): AsyncIterable<CapturedPage>;
}
