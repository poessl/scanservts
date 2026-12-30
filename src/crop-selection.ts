import { type Cropper, createCropper, DEFAULT_TEMPLATE } from "cropperjs";
import { useEffect, useRef } from "react";

const fullPageTemplate = DEFAULT_TEMPLATE.replace(
	'initial-coverage="0.5"',
	'initial-coverage="1" precise',
);

function readCrop(instance: Cropper | null) {
	const raster = instance?.getCropperImage()?.getBoundingClientRect();
	const selection = instance?.getCropperSelection()?.getBoundingClientRect();
	if (!raster?.width || !raster.height || !selection) return;
	const left = Math.max(raster.left, selection.left);
	const top = Math.max(raster.top, selection.top);
	const right = Math.min(raster.right, selection.right);
	const bottom = Math.min(raster.bottom, selection.bottom);
	if (right <= left || bottom <= top) return;
	return {
		x: (left - raster.left) / raster.width,
		y: (top - raster.top) / raster.height,
		width: (right - left) / raster.width,
		height: (bottom - top) / raster.height,
	};
}

function trackEditorCropSize(instance: Cropper) {
	const canvas = instance.getCropperCanvas();
	const image = instance.getCropperImage();
	const selection = instance.getCropperSelection();
	if (!canvas || !image || !selection) return;

	let size = canvas.getBoundingClientRect();
	const observer = new ResizeObserver(() => {
		const bounds = canvas.getBoundingClientRect();
		if (!bounds.width || !bounds.height) return;
		if (bounds.width === size.width && bounds.height === size.height) return;
		size = bounds;
		const crop = readCrop(instance);
		if (!crop) return;
		image.$center("contain");
		const raster = image.getBoundingClientRect();
		selection.$change(
			raster.left - bounds.left + crop.x * raster.width,
			raster.top - bounds.top + crop.y * raster.height,
			crop.width * raster.width,
			crop.height * raster.height,
		);
	});
	observer.observe(canvas);
	return observer;
}

export function useCropSelection(image?: string, fullPage = false) {
	const cropHost = useRef<HTMLDivElement>(null);
	const cropper = useRef<Cropper>(null);

	useEffect(() => {
		if (!image || !cropHost.current) return;
		const host = cropHost.current;
		const sourceImage = document.createElement("img");
		sourceImage.alt = "Page to crop";
		sourceImage.src = image;
		host.append(sourceImage);
		const instance = createCropper(sourceImage, {
			container: host,
			template: fullPage ? fullPageTemplate : DEFAULT_TEMPLATE,
		});
		cropper.current = instance;
		const observer = fullPage ? trackEditorCropSize(instance) : undefined;
		return () => {
			observer?.disconnect();
			instance.destroy();
			sourceImage.remove();
			cropper.current = null;
		};
	}, [image, fullPage]);

	function selectedCrop() {
		return readCrop(cropper.current);
	}
	return { cropHost, selectedCrop };
}
