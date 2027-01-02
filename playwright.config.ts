import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
	testDir: "./e2e",
	timeout: 60_000,
	workers: 1,
	use: { baseURL: "http://localhost:3000" },
	projects: [
		{ name: "desktop", use: { ...devices["Desktop Chrome"] } },
		{ name: "phone", use: { ...devices["iPhone 13"] } },
	],
	webServer: {
		command: "pnpm build && pnpm dev:api",
		url: "http://localhost:3000/api/scanners",
		env: {
			SCAPE_SCANNER: "fake",
			SCAPE_APP_NAME: "Office Scanner",
			SCAPE_PROCESSING_ADMIN_TOKEN: "playwright-processing-admin",
			SCAPE_EXPORT_DEFAULTS: '{"paper":"letter"}',
			SCAPE_DATA_DIR: "test-results/scanner-data",
			SCAPE_WORKFLOWS: JSON.stringify({
				outbox: {
					kind: "directory",
					label: "Test outbox",
					directory: resolve("test-results/outbox"),
				},
			}),
		},
	},
});
