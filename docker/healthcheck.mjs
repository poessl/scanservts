import { get } from "node:http";

let host = process.env.SCANSERVTS_HOST || "127.0.0.1";
if (host === "0.0.0.0") host = "127.0.0.1";
if (host === "::") host = "::1";

get(
	{
		host,
		port: Number(process.env.PORT ?? 3000),
		path: "/health",
		signal: AbortSignal.timeout(4_000),
	},
	(response) => {
		response.resume();
		if (response.statusCode !== 200) {
			console.error(`Health probe returned HTTP ${response.statusCode}`);
			process.exitCode = 1;
		}
	},
).on("error", (error) => {
	console.error(error.message);
	process.exitCode = 1;
});
