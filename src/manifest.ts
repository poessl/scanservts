import { projectDescription } from "./project.js";

export function appManifest(configuredName?: string) {
	const name = configuredName?.trim().slice(0, 100) || "scanservts";
	return {
		id: "/",
		name,
		description: projectDescription,
		short_name: name.slice(0, 24),
		start_url: "/",
		scope: "/",
		display: "standalone",
		background_color: "#edf2f2",
		theme_color: "#006461",
		icons: [192, 512].map((size) => ({
			src: `/icon-${size}.png`,
			sizes: `${size}x${size}`,
			type: "image/png",
			purpose: "any maskable",
		})),
	};
}
