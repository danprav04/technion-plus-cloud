import {resolveTheme} from "./utils.js";
import {
	buildOutputFilename,
	computeA4Layout,
	invertPixelData,
	measureAverageLuminance,
	parsePageRange,
	type InvertMode,
	type OrientationMode,
	type OutputFormat,
} from "./pdf_invert_math.js";
import {buildPdfBlob, encodeCanvasToJpeg, encodeRgbaToFlateRgb, type PdfImagePage} from "./pdf_writer.js";

interface PdfViewport {
	width: number;
	height: number;
}

interface PdfRenderTask {
	promise: Promise<void>;
	cancel(): void;
}

interface PdfPageProxy {
	getViewport(params: {scale: number}): PdfViewport;
	render(params: {canvas: HTMLCanvasElement; viewport: PdfViewport; background?: string}): PdfRenderTask;
	cleanup(): void;
}

interface PdfDocumentProxy {
	numPages: number;
	getPage(pageNumber: number): Promise<PdfPageProxy>;
}

interface PdfLoadingTask {
	promise: Promise<PdfDocumentProxy>;
	destroy(): Promise<void>;
}

interface PdfJsModule {
	GlobalWorkerOptions: {workerSrc: string};
	getDocument(params: {
		data: Uint8Array;
		cMapUrl: string;
		cMapPacked: boolean;
		standardFontDataUrl: string;
		iccUrl: string;
	}): PdfLoadingTask;
}

interface InversionSettings {
	mode: InvertMode;
	whiteClip: number;
	dpi: number;
	orientation: OrientationMode;
	marginMm: number;
	format: OutputFormat;
}

const PREVIEW_MAX_WIDTH = 520;
const JPEG_QUALITY = 0.92;
const LIGHT_PDF_WARN_THRESHOLD = 0.72;

let pdfjsModule: PdfJsModule | null = null;
let loadedTask: PdfLoadingTask | null = null;
let loadedPdf: PdfDocumentProxy | null = null;
let loadedFileName = "";
let currentPreviewPage = 1;
let cachedPreviewSource: {
	pageNumber: number;
	orientation: OrientationMode;
	marginMm: number;
	widthPx: number;
	heightPx: number;
	drawX: number;
	drawY: number;
	drawWidth: number;
	drawHeight: number;
	imageData: ImageData;
} | null = null;
let lastSourcePagePt: PdfViewport = {width: 595.28, height: 841.89};
let previewDebounceTimer: number | null = null;
let previewRenderSeq = 0;
let activeCancelRequested = false;
let isConverting = false;
let lastResultUrl: string | null = null;

function byId<T extends HTMLElement>(id: string): T {
	return document.getElementById(id) as T;
}

const dropzone = byId<HTMLElement>("dropzone");
const fileInput = byId<HTMLInputElement>("pdf_file_input");
const pickFileBtn = byId<HTMLButtonElement>("pick_file_btn");
const replaceFileBtn = byId<HTMLButtonElement>("replace_file_btn");
const clearFileBtn = byId<HTMLButtonElement>("clear_file_btn");
const errorBanner = byId<HTMLDivElement>("error_banner");
const lightHintBanner = byId<HTMLDivElement>("light_hint_banner");
const workspace = byId<HTMLElement>("workspace");
const fileNameEl = byId<HTMLDivElement>("file_name");
const fileStatsEl = byId<HTMLDivElement>("file_stats");
const dpiSelect = byId<HTMLSelectElement>("dpi_select");
const orientationSelect = byId<HTMLSelectElement>("orientation_select");
const marginSelect = byId<HTMLSelectElement>("margin_select");
const formatSelect = byId<HTMLSelectElement>("format_select");
const whiteClipSlider = byId<HTMLInputElement>("white_clip_slider");
const whiteClipValue = byId<HTMLSpanElement>("white_clip_value");
const resolutionReadout = byId<HTMLSpanElement>("resolution_readout");
const pageRangeInput = byId<HTMLInputElement>("page_range_input");
const rangeError = byId<HTMLDivElement>("range_error");
const convertBtn = byId<HTMLButtonElement>("convert_btn");
const cancelBtn = byId<HTMLButtonElement>("cancel_btn");
const progressCard = byId<HTMLDivElement>("progress_card");
const progressLabel = byId<HTMLSpanElement>("progress_label");
const progressPercent = byId<HTMLSpanElement>("progress_percent");
const progressFill = byId<HTMLDivElement>("progress_fill");
const resultCard = byId<HTMLDivElement>("result_card");
const resultTitle = byId<HTMLElement>("result_title");
const resultMeta = byId<HTMLSpanElement>("result_meta");
const resultDownloadLink = byId<HTMLAnchorElement>("result_download_link");
const prevPageBtn = byId<HTMLButtonElement>("prev_page_btn");
const nextPageBtn = byId<HTMLButtonElement>("next_page_btn");
const pageIndicator = byId<HTMLSpanElement>("page_indicator");
const previewStage = byId<HTMLDivElement>("preview_stage");
const previewBeforeCanvas = byId<HTMLCanvasElement>("preview_before_canvas");
const previewAfterCanvas = byId<HTMLCanvasElement>("preview_after_canvas");

async function loadPdfJs(): Promise<PdfJsModule> {
	if (pdfjsModule) return pdfjsModule;
	const mod = (await import(chrome.runtime.getURL("lib/pdfjs/pdf.min.mjs"))) as PdfJsModule;
	mod.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdfjs/pdf.worker.min.mjs");
	pdfjsModule = mod;
	return mod;
}

function getSettings(): InversionSettings {
	const modeInput = document.querySelector<HTMLInputElement>('input[name="invert_mode"]:checked');
	const mode = (modeInput?.value as InvertMode) || "smart";
	return {
		mode,
		whiteClip: Number(whiteClipSlider.value) / 100,
		dpi: Number(dpiSelect.value) || 300,
		orientation: (orientationSelect.value as OrientationMode) || "auto",
		marginMm: Number(marginSelect.value) || 0,
		format: (formatSelect.value as OutputFormat) || "jpeg",
	};
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function showError(message: string): void {
	errorBanner.textContent = message;
	errorBanner.hidden = false;
}

function clearError(): void {
	errorBanner.textContent = "";
	errorBanner.hidden = true;
}

function revokeResultUrl(): void {
	if (lastResultUrl) {
		URL.revokeObjectURL(lastResultUrl);
		lastResultUrl = null;
	}
	resultCard.hidden = true;
}

function updateResolutionBadge(): void {
	const settings = getSettings();
	const layout = computeA4Layout(
		lastSourcePagePt.width,
		lastSourcePagePt.height,
		settings.dpi,
		settings.orientation,
		settings.marginMm
	);
	resolutionReadout.textContent = `${layout.widthPx} × ${layout.heightPx} px`;
	whiteClipValue.textContent = `${whiteClipSlider.value}%`;
}

function updatePager(): void {
	const total = loadedPdf?.numPages ?? 0;
	pageIndicator.textContent = `דף ${currentPreviewPage} מתוך ${total}`;
	prevPageBtn.disabled = currentPreviewPage <= 1 || isConverting;
	nextPageBtn.disabled = currentPreviewPage >= total || isConverting;
}

function setControlsDisabled(disabled: boolean): void {
	replaceFileBtn.disabled = disabled;
	clearFileBtn.disabled = disabled;
	dpiSelect.disabled = disabled;
	orientationSelect.disabled = disabled;
	marginSelect.disabled = disabled;
	formatSelect.disabled = disabled;
	whiteClipSlider.disabled = disabled;
	pageRangeInput.disabled = disabled;
	convertBtn.disabled = disabled;
	document.querySelectorAll<HTMLInputElement>('input[name="invert_mode"]').forEach((input) => {
		input.disabled = disabled;
	});
	updatePager();
}

function yieldToUi(): Promise<void> {
	return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function applyPreviewInversion(): void {
	if (!cachedPreviewSource) return;
	const settings = getSettings();
	const {widthPx, heightPx, drawX, drawY, drawWidth, drawHeight, imageData} = cachedPreviewSource;

	const workingCanvas = document.createElement("canvas");
	workingCanvas.width = imageData.width;
	workingCanvas.height = imageData.height;
	const workingCtx = workingCanvas.getContext("2d");
	if (!workingCtx) return;

	const cloned = new Uint8ClampedArray(imageData.data);
	invertPixelData(cloned, {mode: settings.mode, whiteClip: settings.whiteClip});
	workingCtx.putImageData(new ImageData(cloned, imageData.width, imageData.height), 0, 0);

	previewAfterCanvas.width = widthPx;
	previewAfterCanvas.height = heightPx;
	const afterCtx = previewAfterCanvas.getContext("2d");
	if (!afterCtx) return;

	afterCtx.fillStyle = "#ffffff";
	afterCtx.fillRect(0, 0, widthPx, heightPx);
	afterCtx.drawImage(workingCanvas, drawX, drawY, drawWidth, drawHeight);
}

async function renderPreviewPage(pageNumber: number): Promise<void> {
	if (!loadedPdf) return;
	const seq = ++previewRenderSeq;
	const settings = getSettings();

	const page = await loadedPdf.getPage(pageNumber);
	const unscaled = page.getViewport({scale: 1});
	if (seq !== previewRenderSeq) {
		page.cleanup();
		return;
	}

	lastSourcePagePt = {width: unscaled.width, height: unscaled.height};
	updateResolutionBadge();

	// Compute A4 preview canvas size fitting within PREVIEW_MAX_WIDTH.
	const baseDpi = settings.orientation === "landscape" || unscaled.width > unscaled.height ? 44 : 62;
	const layout = computeA4Layout(unscaled.width, unscaled.height, baseDpi, settings.orientation, settings.marginMm);
	const previewScaleFactor = Math.min(1, PREVIEW_MAX_WIDTH / layout.widthPx);
	const previewWidthPx = Math.max(1, Math.round(layout.widthPx * previewScaleFactor));
	const previewHeightPx = Math.max(1, Math.round(layout.heightPx * previewScaleFactor));
	const drawX = Math.round(layout.drawX * previewScaleFactor);
	const drawY = Math.round(layout.drawY * previewScaleFactor);
	const drawWidth = Math.max(1, Math.round(layout.drawWidth * previewScaleFactor));
	const drawHeight = Math.max(1, Math.round(layout.drawHeight * previewScaleFactor));

	const srcViewport = page.getViewport({scale: drawWidth / unscaled.width});
	const srcCanvas = document.createElement("canvas");
	srcCanvas.width = drawWidth;
	srcCanvas.height = drawHeight;

	await page.render({
		canvas: srcCanvas,
		viewport: srcViewport,
		background: "rgb(0, 0, 0)",
	}).promise;
	page.cleanup();

	if (seq !== previewRenderSeq) return;

	const srcCtx = srcCanvas.getContext("2d", {willReadFrequently: true});
	if (!srcCtx) return;
	const srcImageData = srcCtx.getImageData(0, 0, drawWidth, drawHeight);

	previewBeforeCanvas.width = previewWidthPx;
	previewBeforeCanvas.height = previewHeightPx;
	const beforeCtx = previewBeforeCanvas.getContext("2d");
	if (beforeCtx) {
		beforeCtx.fillStyle = "#000000";
		beforeCtx.fillRect(0, 0, previewWidthPx, previewHeightPx);
		beforeCtx.drawImage(srcCanvas, drawX, drawY, drawWidth, drawHeight);
	}

	if (pageNumber === 1) {
		const avgLum = measureAverageLuminance(srcImageData.data, 12);
		if (avgLum > LIGHT_PDF_WARN_THRESHOLD) {
			lightHintBanner.textContent =
				"שים לב: הדף הראשון נראה בהיר כבר עכשיו. אם הקובץ במצב בהיר, היפוך יהפוך אותו לכהה.";
			lightHintBanner.hidden = false;
		} else {
			lightHintBanner.hidden = true;
		}
	}

	cachedPreviewSource = {
		pageNumber,
		orientation: settings.orientation,
		marginMm: settings.marginMm,
		widthPx: previewWidthPx,
		heightPx: previewHeightPx,
		drawX,
		drawY,
		drawWidth,
		drawHeight,
		imageData: srcImageData,
	};

	applyPreviewInversion();
	updatePager();
}

function schedulePreviewRefresh(forceRerenderSource: boolean): void {
	updateResolutionBadge();
	if (!loadedPdf) return;
	if (previewDebounceTimer !== null) {
		window.clearTimeout(previewDebounceTimer);
	}
	previewDebounceTimer = window.setTimeout(() => {
		previewDebounceTimer = null;
		const settings = getSettings();
		const needsSourceRender =
			forceRerenderSource ||
			!cachedPreviewSource ||
			cachedPreviewSource.pageNumber !== currentPreviewPage ||
			cachedPreviewSource.orientation !== settings.orientation ||
			cachedPreviewSource.marginMm !== settings.marginMm;
		if (needsSourceRender) {
			void renderPreviewPage(currentPreviewPage).catch((err) => {
				console.error("TPP PDF preview failed:", err);
				showError("שגיאה ביצירת התצוגה המקדימה עבור הדף הנבחר.");
			});
		} else {
			applyPreviewInversion();
		}
	}, 60);
}

async function resetDocument(): Promise<void> {
	previewRenderSeq++;
	cachedPreviewSource = null;
	lightHintBanner.hidden = true;
	rangeError.hidden = true;
	revokeResultUrl();
	clearError();
	if (loadedTask) {
		try {
			await loadedTask.destroy();
		} catch (err) {
			console.warn("TPP PDF destroy warning:", err);
		}
		loadedTask = null;
	}
	loadedPdf = null;
	loadedFileName = "";
	currentPreviewPage = 1;
	pageRangeInput.value = "";
	fileInput.value = "";
	workspace.hidden = true;
	dropzone.hidden = false;
}

function isPdfHeader(bytes: Uint8Array): boolean {
	// %PDF-
	return (
		bytes.length >= 5 &&
		bytes[0] === 0x25 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x44 &&
		bytes[3] === 0x46 &&
		bytes[4] === 0x2d
	);
}

async function handleSelectedFile(file: File): Promise<void> {
	clearError();
	if (isConverting) return;

	if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
		showError("נא לבחור קובץ PDF תקין (סיומת .pdf).");
		return;
	}

	try {
		const buffer = await file.arrayBuffer();
		const bytes = new Uint8Array(buffer);
		if (!isPdfHeader(bytes)) {
			showError("הקובץ שנבחר אינו נראה כקובץ PDF תקין.");
			return;
		}

		await resetDocument();

		const pdfjs = await loadPdfJs();
		const task = pdfjs.getDocument({
			data: bytes,
			cMapUrl: chrome.runtime.getURL("lib/pdfjs/cmaps/"),
			cMapPacked: true,
			standardFontDataUrl: chrome.runtime.getURL("lib/pdfjs/standard_fonts/"),
			iccUrl: chrome.runtime.getURL("lib/pdfjs/iccs/"),
		});
		loadedTask = task;
		const doc = await task.promise;

		loadedPdf = doc;
		loadedFileName = file.name;
		currentPreviewPage = 1;

		const firstPage = await doc.getPage(1);
		const vp = firstPage.getViewport({scale: 1});
		firstPage.cleanup();
		lastSourcePagePt = {width: vp.width, height: vp.height};

		const mmW = Math.round((vp.width / 72) * 25.4);
		const mmH = Math.round((vp.height / 72) * 25.4);
		const orientText = vp.width > vp.height ? "לרוחב" : "לאורך";

		fileNameEl.textContent = file.name;
		fileStatsEl.textContent = `${doc.numPages} דפים · מקור: ${mmW}×${mmH} מ"מ (${orientText}) · ${formatBytes(file.size)}`;

		dropzone.hidden = true;
		workspace.hidden = false;
		updateResolutionBadge();
		await renderPreviewPage(1);
	} catch (err) {
		console.error("TPP failed to open PDF:", err);
		const name = err instanceof Error ? err.name : "";
		if (name === "PasswordException") {
			showError("הקובץ מוגן בסיסמה ולכן לא ניתן להמיר אותו כרגע.");
		} else {
			showError("לא ניתן לפתוח את קובץ ה־PDF. ייתכן שהקובץ פגום או שאינו נתמך.");
		}
		await resetDocument().catch(() => undefined);
	}
}

function getRangeErrorMessage(error: "invalid" | "out_of_range" | "reversed", totalPages: number): string {
	switch (error) {
		case "reversed":
			return "טווח הפוך — המספר הראשון חייב להיות קטן או שווה לשני.";
		case "out_of_range":
			return `מספר דף מחוץ לטווח (1 עד ${totalPages}).`;
		default:
			return "פורמט לא תקין. דוגמה תקינה: 1-5, 8";
	}
}

async function runConversion(): Promise<void> {
	if (!loadedPdf || isConverting) return;
	clearError();
	rangeError.hidden = true;

	const rangeResult = parsePageRange(pageRangeInput.value, loadedPdf.numPages);
	if (!rangeResult.ok) {
		rangeError.textContent = getRangeErrorMessage(rangeResult.error, loadedPdf.numPages);
		rangeError.hidden = false;
		pageRangeInput.focus();
		return;
	}

	const settings = getSettings();
	const pagesToProcess = rangeResult.pages;
	const outputFilename = buildOutputFilename(loadedFileName);

	revokeResultUrl();
	isConverting = true;
	activeCancelRequested = false;
	setControlsDisabled(true);
	convertBtn.hidden = true;
	cancelBtn.hidden = false;
	progressCard.hidden = false;
	progressFill.style.width = "0%";
	progressPercent.textContent = "0%";
	progressLabel.textContent = `מעבד דף 1 מתוך ${pagesToProcess.length}...`;

	const srcCanvas = document.createElement("canvas");
	const a4Canvas = document.createElement("canvas");
	const encodedPages: PdfImagePage[] = [];

	try {
		for (let idx = 0; idx < pagesToProcess.length; idx++) {
			if (activeCancelRequested) {
				progressCard.hidden = true;
				return;
			}

			const pageNum = pagesToProcess[idx];
			const pct = Math.round((idx / pagesToProcess.length) * 100);
			progressLabel.textContent = `מעבד דף ${idx + 1} מתוך ${pagesToProcess.length} (עמוד ${pageNum})...`;
			progressPercent.textContent = `${pct}%`;
			progressFill.style.width = `${pct}%`;

			const page = await loadedPdf.getPage(pageNum);
			const unscaled = page.getViewport({scale: 1});
			const layout = computeA4Layout(
				unscaled.width,
				unscaled.height,
				settings.dpi,
				settings.orientation,
				settings.marginMm
			);

			const drawW = Math.max(1, Math.round(layout.drawWidth));
			const drawH = Math.max(1, Math.round(layout.drawHeight));
			const drawX = Math.round(layout.drawX);
			const drawY = Math.round(layout.drawY);

			srcCanvas.width = drawW;
			srcCanvas.height = drawH;
			const srcViewport = page.getViewport({scale: drawW / unscaled.width});

			await page.render({
				canvas: srcCanvas,
				viewport: srcViewport,
				background: "rgb(0, 0, 0)",
			}).promise;
			page.cleanup();

			if (activeCancelRequested) {
				progressCard.hidden = true;
				return;
			}

			const srcCtx = srcCanvas.getContext("2d", {willReadFrequently: true});
			if (!srcCtx) throw new Error("Failed to acquire source canvas context");
			const srcImageData = srcCtx.getImageData(0, 0, drawW, drawH);
			invertPixelData(srcImageData.data, {mode: settings.mode, whiteClip: settings.whiteClip});
			srcCtx.putImageData(srcImageData, 0, 0);

			a4Canvas.width = layout.widthPx;
			a4Canvas.height = layout.heightPx;
			const a4Ctx = a4Canvas.getContext("2d", {willReadFrequently: settings.format === "lossless"});
			if (!a4Ctx) throw new Error("Failed to acquire A4 canvas context");

			a4Ctx.fillStyle = "#ffffff";
			a4Ctx.fillRect(0, 0, layout.widthPx, layout.heightPx);
			a4Ctx.drawImage(srcCanvas, drawX, drawY, drawW, drawH);

			if (settings.format === "lossless") {
				const fullImg = a4Ctx.getImageData(0, 0, layout.widthPx, layout.heightPx);
				const encoded = await encodeRgbaToFlateRgb(fullImg.data, layout.widthPx * layout.heightPx);
				encodedPages.push({
					widthPx: layout.widthPx,
					heightPx: layout.heightPx,
					pageWidthPt: layout.pageWidthPt,
					pageHeightPt: layout.pageHeightPt,
					encoding: encoded.encoding,
					data: encoded.data,
				});
			} else {
				const jpegBytes = await encodeCanvasToJpeg(a4Canvas, JPEG_QUALITY);
				encodedPages.push({
					widthPx: layout.widthPx,
					heightPx: layout.heightPx,
					pageWidthPt: layout.pageWidthPt,
					pageHeightPt: layout.pageHeightPt,
					encoding: "jpeg",
					data: jpegBytes,
				});
			}

			await yieldToUi();
		}

		progressLabel.textContent = "בונה קובץ PDF...";
		progressPercent.textContent = "100%";
		progressFill.style.width = "100%";
		await yieldToUi();

		const blob = buildPdfBlob(encodedPages, {
			title: outputFilename.replace(/\.pdf$/i, ""),
			producer: "Technion++ PDF Inverter",
		});
		lastResultUrl = URL.createObjectURL(blob);

		resultTitle.textContent = `הומר בהצלחה (${pagesToProcess.length} דפים)`;
		resultMeta.textContent = `A4 · ${settings.dpi} DPI · ${formatBytes(blob.size)}`;
		resultDownloadLink.href = lastResultUrl;
		resultDownloadLink.download = outputFilename;
		resultCard.hidden = false;

		// Trigger immediate download
		resultDownloadLink.click();
		progressCard.hidden = true;
	} catch (err) {
		console.error("TPP PDF conversion failed:", err);
		progressCard.hidden = true;
		showError("אירעה שגיאה בעת המרת ה־PDF. נסה רזולוציה נמוכה יותר או פורמט JPEG.");
	} finally {
		srcCanvas.width = 0;
		srcCanvas.height = 0;
		a4Canvas.width = 0;
		a4Canvas.height = 0;
		isConverting = false;
		activeCancelRequested = false;
		setControlsDisabled(false);
		convertBtn.hidden = false;
		cancelBtn.hidden = true;
	}
}

function wireDragAndDrop(target: HTMLElement): void {
	target.addEventListener("dragover", (event) => {
		event.preventDefault();
		if (!isConverting) target.classList.add("drag_over");
	});
	target.addEventListener("dragleave", (event) => {
		if (!target.contains(event.relatedTarget as Node | null)) {
			target.classList.remove("drag_over");
		}
	});
	target.addEventListener("drop", (event) => {
		event.preventDefault();
		target.classList.remove("drag_over");
		if (isConverting) return;
		const file = event.dataTransfer?.files?.[0];
		if (file) void handleSelectedFile(file);
	});
}

function setupEvents(): void {
	pickFileBtn.addEventListener("click", (event) => {
		event.stopPropagation();
		fileInput.click();
	});
	replaceFileBtn.addEventListener("click", () => fileInput.click());
	clearFileBtn.addEventListener("click", () => void resetDocument());

	dropzone.addEventListener("click", () => fileInput.click());
	dropzone.addEventListener("keydown", (event) => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			fileInput.click();
		}
	});

	fileInput.addEventListener("change", () => {
		const file = fileInput.files?.[0];
		if (file) void handleSelectedFile(file);
	});

	wireDragAndDrop(dropzone);
	wireDragAndDrop(workspace);

	document.querySelectorAll<HTMLInputElement>('input[name="invert_mode"]').forEach((input) => {
		input.addEventListener("change", () => schedulePreviewRefresh(false));
	});
	whiteClipSlider.addEventListener("input", () => schedulePreviewRefresh(false));
	dpiSelect.addEventListener("change", () => updateResolutionBadge());
	formatSelect.addEventListener("change", () => updateResolutionBadge());
	orientationSelect.addEventListener("change", () => schedulePreviewRefresh(true));
	marginSelect.addEventListener("change", () => schedulePreviewRefresh(true));

	pageRangeInput.addEventListener("input", () => {
		rangeError.hidden = true;
	});

	document.querySelectorAll<HTMLInputElement>('input[name="preview_view"]').forEach((input) => {
		input.addEventListener("change", () => {
			previewStage.className = `preview_stage view_${input.value}`;
		});
	});

	prevPageBtn.addEventListener("click", () => {
		if (currentPreviewPage <= 1 || !loadedPdf) return;
		currentPreviewPage--;
		schedulePreviewRefresh(true);
	});
	nextPageBtn.addEventListener("click", () => {
		if (!loadedPdf || currentPreviewPage >= loadedPdf.numPages) return;
		currentPreviewPage++;
		schedulePreviewRefresh(true);
	});

	convertBtn.addEventListener("click", () => void runConversion());
	cancelBtn.addEventListener("click", () => {
		activeCancelRequested = true;
		progressLabel.textContent = "מבטל...";
	});

	window.addEventListener("beforeunload", () => {
		revokeResultUrl();
		if (loadedTask) void loadedTask.destroy();
	});
}

const storageData: StorageData = await chrome.storage.local.get({theme: "auto"});
resolveTheme(storageData.theme);
updateResolutionBadge();
setupEvents();
