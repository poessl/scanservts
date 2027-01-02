export async function readApiProblem(response: Response) {
	const body: unknown = await response.json().catch(() => undefined);
	if (!body || typeof body !== "object") return {};
	return {
		error:
			"error" in body && typeof body.error === "string"
				? body.error
				: undefined,
		stepId:
			"stepId" in body && typeof body.stepId === "string"
				? body.stepId
				: undefined,
		stage:
			"stage" in body && typeof body.stage === "string"
				? body.stage
				: undefined,
		stepIndex:
			"stepIndex" in body &&
			typeof body.stepIndex === "number" &&
			Number.isInteger(body.stepIndex)
				? body.stepIndex
				: undefined,
	};
}

export async function responseError(response: Response, fallback: string) {
	return (await readApiProblem(response)).error ?? fallback;
}
