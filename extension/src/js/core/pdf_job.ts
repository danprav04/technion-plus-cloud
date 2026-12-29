import {
	computeA4Layout,
	invertPixelData,
	type InvertMode,
	type OrientationMode,
	type OutputFormat,
} from "../pdf_invert_math.js";
import {buildPdfBlob, encodeCanvasToJpeg, encodeRgbaToFlateRgb, type PdfImagePage} from "../pdf_writer.js";

export interface PdfConvertSettings {
	mode: InvertMode;
	whiteClip: number;
	dpi: number;
	orientation: OrientationMode;
	marginMm: number;
	outputFormat: OutputFormat;
	jpegQuality: number;
	pages: number[];
}

export async function loadPdfDocument(file: File): Promise<import("pdfjs-dist").PDFDocumentProxy> {
	const pdfjs = (await import(chrome.runtime.getURL("lib/pdfjs/pdf.min.mjs"))) as typeof import("pdfjs-dist");
	pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdfjs/pdf.worker.min.mjs");
	const bytes = new Uint8Array(await file.arrayBuffer());
	return await pdfjs.getDocument({
		data: bytes,
		cMapUrl: chrome.runtime.getURL("lib/pdfjs/cmaps/"),
		cMapPacked: true,
		standardFontDataUrl: chrome.runtime.getURL("lib/pdfjs/standard_fonts/"),
		iccUrl: chrome.runtime.getURL("lib/pdfjs/iccs/"),
	}).promise;
}

export async function renderPreviewPair(
	pdf: import("pdfjs-dist").PDFDocumentProxy,
	pageNumber: number,
	beforeCanvas: HTMLCanvasElement,
	afterCanvas: HTMLCanvasElement,
	settings: Pick<PdfConvertSettings, "mode" | "whiteClip">
): Promise<void> {
	const page = await pdf.getPage(pageNumber);
	const baseViewport = page.getViewport({scale: 1});
	const targetWidth = 420;
	const scale = Math.min(2, targetWidth / Math.max(1, baseViewport.width));
	const viewport = page.getViewport({scale});

	beforeCanvas.width = Math.round(viewport.width);
	beforeCanvas.height = Math.round(viewport.height);
	const beforeCtx = beforeCanvas.getContext("2d", {willReadFrequently: true});
	if (!beforeCtx) return;

	await page.render({canvas: beforeCanvas, canvasContext: beforeCtx, viewport}).promise;

	afterCanvas.width = beforeCanvas.width;
	afterCanvas.height = beforeCanvas.height;
	const afterCtx = afterCanvas.getContext("2d", {willReadFrequently: true});
	if (!afterCtx) return;

	const imgData = beforeCtx.getImageData(0, 0, beforeCanvas.width, beforeCanvas.height);
	invertPixelData(imgData.data, {mode: settings.mode, whiteClip: settings.whiteClip});
	afterCtx.putImageData(imgData, 0, 0);
}

export async function convertPdfToLightA4(
	pdf: import("pdfjs-dist").PDFDocumentProxy,
	settings: PdfConvertSettings,
	onProgress: (done: number, total: number, pageNum: number) => void,
	isCancelled: () => boolean
): Promise<Blob | null> {
	const outPages: PdfImagePage[] = [];
	const workCanvas = document.createElement("canvas");
	const workCtx = workCanvas.getContext("2d", {willReadFrequently: true});
	const outCanvas = document.createElement("canvas");
	const outCtx = outCanvas.getContext("2d", {willReadFrequently: true});
	if (!workCtx || !outCtx) throw new Error("Canvas context unavailable");

	for (let i = 0; i < settings.pages.length; i++) {
		if (isCancelled()) return null;
		const pageNum = settings.pages[i];
		onProgress(i, settings.pages.length, pageNum);

		const page = await pdf.getPage(pageNum);
		const rawViewport = page.getViewport({scale: 1});
		const layout = computeA4Layout(
			rawViewport.width,
			rawViewport.height,
			settings.dpi,
			settings.orientation,
			settings.marginMm
		);

		const renderScale = layout.drawWidth / Math.max(1, rawViewport.width);
		const viewport = page.getViewport({scale: renderScale});

		workCanvas.width = Math.max(1, Math.round(viewport.width));
		workCanvas.height = Math.max(1, Math.round(viewport.height));
		await page.render({canvas: workCanvas, canvasContext: workCtx, viewport}).promise;

		const imgData = workCtx.getImageData(0, 0, workCanvas.width, workCanvas.height);
		invertPixelData(imgData.data, {mode: settings.mode, whiteClip: settings.whiteClip});
		workCtx.putImageData(imgData, 0, 0);

		outCanvas.width = layout.widthPx;
		outCanvas.height = layout.heightPx;
		outCtx.fillStyle = "#ffffff";
		outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
		outCtx.drawImage(workCanvas, layout.drawX, layout.drawY, layout.drawWidth, layout.drawHeight);

		if (settings.outputFormat === "lossless") {
			const pagePixels = outCtx.getImageData(0, 0, outCanvas.width, outCanvas.height);
			const encoded = await encodeRgbaToFlateRgb(pagePixels.data, outCanvas.width * outCanvas.height);
			outPages.push({
				widthPx: outCanvas.width,
				heightPx: outCanvas.height,
				pageWidthPt: layout.pageWidthPt,
				pageHeightPt: layout.pageHeightPt,
				encoding: encoded.encoding,
				data: encoded.data,
			});
		} else {
			const jpeg = await encodeCanvasToJpeg(outCanvas, settings.jpegQuality);
			outPages.push({
				widthPx: outCanvas.width,
				heightPx: outCanvas.height,
				pageWidthPt: layout.pageWidthPt,
				pageHeightPt: layout.pageHeightPt,
				encoding: "jpeg",
				data: jpeg,
			});
		}
		onProgress(i + 1, settings.pages.length, pageNum);
	}

	return buildPdfBlob(outPages, {title: "TechniOne A4 Light PDF"});
}
