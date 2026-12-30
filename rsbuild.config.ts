import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";

const apiOrigin = "http://localhost:3000";

export default defineConfig({
	plugins: [pluginReact(), pluginTailwindcss()],
	source: { entry: { index: "./src/web.tsx" } },
	output: {
		copy: [
			{
				from: "./node_modules/pdfjs-dist/LICENSE",
				to: "static/pdfjs/LICENSE.txt",
			},
			{
				from: "./node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
				to: "static/pdfjs/pdf.worker.min.mjs",
			},
			...["cmaps", "iccs", "standard_fonts", "wasm", "web/images"].map(
				(directory) => ({
					from: `./node_modules/pdfjs-dist/${directory}`,
					to: `static/pdfjs/${directory}`,
				}),
			),
		],
	},
	html: {
		title: "scanservts",
		tags: [
			{
				tag: "link",
				attrs: { rel: "manifest", href: "/manifest.webmanifest" },
			},
			{
				tag: "link",
				attrs: { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
			},
			{
				tag: "link",
				attrs: { rel: "icon", href: "/icon-192.png", type: "image/png" },
			},
		],
	},
	server: {
		proxy: {
			"/api": apiOrigin,
			"/about": apiOrigin,
			"/api-docs": apiOrigin,
			"/openapi.json": apiOrigin,
			"/manifest.webmanifest": apiOrigin,
		},
	},
});
