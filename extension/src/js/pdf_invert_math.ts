export type InvertMode = "smart" | "classic" | "grayscale";
export type OrientationMode = "auto" | "portrait" | "landscape";
export type OutputFormat = "jpeg" | "lossless";

export interface InvertOptions {
	mode: InvertMode;
	/** Percentage in [0, 0.35] of inverted light-gray tones snapped to pure #FFFFFF. */
	whiteClip: number;
}

export interface A4Layout {
	orientation: "portrait" | "landscape";
	pageWidthPt: number;
	pageHeightPt: number;
	widthPx: number;
	heightPx: number;
	drawX: number;
	drawY: number;
	drawWidth: number;
	drawHeight: number;
	marginPx: number;
}

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const MM_PER_INCH = 25.4;
export const POINTS_PER_INCH = 72;
export const A4_WIDTH_PT = (A4_WIDTH_MM / MM_PER_INCH) * POINTS_PER_INCH;
export const A4_HEIGHT_PT = (A4_HEIGHT_MM / MM_PER_INCH) * POINTS_PER_INCH;

export function mmToPx(mm: number, dpi: number): number {
	return Math.round((mm / MM_PER_INCH) * dpi);
}

/**
 * Computes exact ISO A4 PDF point dimensions, target pixel resolution at `dpi`,
 * and centered proportional draw box for a source page (preserving aspect ratio).
 */
export function computeA4Layout(
	srcWidthPt: number,
	srcHeightPt: number,
	dpi: number,
	orientationMode: OrientationMode = "auto",
	marginMm = 0
): A4Layout {
	const safeSrcW = Math.max(1, srcWidthPt);
	const safeSrcH = Math.max(1, srcHeightPt);
	const safeDpi = Math.max(72, Math.min(600, dpi));

	const orientation: "portrait" | "landscape" =
		orientationMode === "auto" ? (safeSrcW > safeSrcH ? "landscape" : "portrait") : orientationMode;

	const pageWidthMm = orientation === "portrait" ? A4_WIDTH_MM : A4_HEIGHT_MM;
	const pageHeightMm = orientation === "portrait" ? A4_HEIGHT_MM : A4_WIDTH_MM;
	const pageWidthPt = orientation === "portrait" ? A4_WIDTH_PT : A4_HEIGHT_PT;
	const pageHeightPt = orientation === "portrait" ? A4_HEIGHT_PT : A4_WIDTH_PT;

	const widthPx = mmToPx(pageWidthMm, safeDpi);
	const heightPx = mmToPx(pageHeightMm, safeDpi);

	const maxMarginPx = Math.floor(Math.min(widthPx, heightPx) * 0.3);
	const marginPx = Math.max(0, Math.min(maxMarginPx, mmToPx(marginMm, safeDpi)));

	const availW = Math.max(1, widthPx - marginPx * 2);
	const availH = Math.max(1, heightPx - marginPx * 2);

	const scale = Math.min(availW / safeSrcW, availH / safeSrcH);
	const drawWidth = safeSrcW * scale;
	const drawHeight = safeSrcH * scale;
	const drawX = (widthPx - drawWidth) / 2;
	const drawY = (heightPx - drawHeight) / 2;

	return {
		orientation,
		pageWidthPt,
		pageHeightPt,
		widthPx,
		heightPx,
		drawX,
		drawY,
		drawWidth,
		drawHeight,
		marginPx,
	};
}

export type PageRangeResult = {ok: true; pages: number[]} | {ok: false; error: "invalid" | "out_of_range" | "reversed"};

/**
 * Parses a human page selection like "", "1-5", "1, 3, 7-10" into sorted unique 1-based page numbers.
 */
export function parsePageRange(raw: string, totalPages: number): PageRangeResult {
	const trimmed = raw.trim();
	if (totalPages <= 0) {
		return {ok: false, error: "out_of_range"};
	}
	if (!trimmed) {
		return {ok: true, pages: Array.from({length: totalPages}, (_, idx) => idx + 1)};
	}

	const normalized = trimmed.replace(/[–—]/g, "-");
	const parts = normalized
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);

	if (parts.length === 0) {
		return {ok: false, error: "invalid"};
	}

	const selected = new Set<number>();
	for (const part of parts) {
		const singleMatch = /^(\d+)$/.exec(part);
		if (singleMatch) {
			const pageNum = Number.parseInt(singleMatch[1], 10);
			if (pageNum < 1 || pageNum > totalPages) {
				return {ok: false, error: "out_of_range"};
			}
			selected.add(pageNum);
			continue;
		}

		const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
		if (rangeMatch) {
			const start = Number.parseInt(rangeMatch[1], 10);
			const end = Number.parseInt(rangeMatch[2], 10);
			if (start > end) {
				return {ok: false, error: "reversed"};
			}
			if (start < 1 || end > totalPages) {
				return {ok: false, error: "out_of_range"};
			}
			for (let p = start; p <= end; p++) {
				selected.add(p);
			}
			continue;
		}

		return {ok: false, error: "invalid"};
	}

	return {ok: true, pages: Array.from(selected).sort((a, b) => a - b)};
}

function clamp01(value: number): number {
	return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function applyLevels(value: number, blackClip: number, whiteClip: number): number {
	if (blackClip <= 0 && whiteClip <= 0) {
		return clamp01(value);
	}
	const upper = 1 - whiteClip;
	const denom = Math.max(0.05, upper - blackClip);
	return clamp01((value - blackClip) / denom);
}

function hueToRgb(p: number, q: number, t: number): number {
	let tt = t;
	if (tt < 0) tt += 1;
	if (tt > 1) tt -= 1;
	if (tt < 1 / 6) return p + (q - p) * 6 * tt;
	if (tt < 1 / 2) return q;
	if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
	return p;
}

/**
 * Inverts RGBA pixel bytes in place from dark mode to crisp light mode.
 *
 * - "smart": flips HSL lightness (preserving hue & saturation) so colored ink stays recognizable.
 * - "classic": exact RGB channel inversion (`255 - c`).
 * - "grayscale": inverted perceptual luminance, ideal for crisp B&W printing.
 */
export function invertPixelData(data: Uint8ClampedArray, options: InvertOptions): void {
	const whiteClip = Math.max(0, Math.min(0.35, options.whiteClip));
	const blackClip = whiteClip > 0 ? Math.min(0.06, whiteClip * 0.35) : 0;
	const mode = options.mode;

	for (let i = 0; i < data.length; i += 4) {
		const a = data[i + 3];
		// Composite transparent pixels over black before inverting so transparent areas become white paper.
		const alphaFactor = a === 255 ? 1 : a / 255;
		const r = (data[i] * alphaFactor) / 255;
		const g = (data[i + 1] * alphaFactor) / 255;
		const b = (data[i + 2] * alphaFactor) / 255;

		if (mode === "classic") {
			data[i] = Math.round(applyLevels(1 - r, blackClip, whiteClip) * 255);
			data[i + 1] = Math.round(applyLevels(1 - g, blackClip, whiteClip) * 255);
			data[i + 2] = Math.round(applyLevels(1 - b, blackClip, whiteClip) * 255);
			data[i + 3] = 255;
			continue;
		}

		if (mode === "grayscale") {
			const lum = 0.299 * r + 0.587 * g + 0.114 * b;
			const v = Math.round(applyLevels(1 - lum, blackClip, whiteClip) * 255);
			data[i] = v;
			data[i + 1] = v;
			data[i + 2] = v;
			data[i + 3] = 255;
			continue;
		}

		// "smart": HSL lightness flip with fast path for achromatic (white/gray/black) pixels.
		const max = r > g ? (r > b ? r : b) : g > b ? g : b;
		const min = r < g ? (r < b ? r : b) : g < b ? g : b;
		const delta = max - min;
		const l = (max + min) * 0.5;
		const invL = applyLevels(1 - l, blackClip, whiteClip);

		if (delta <= 1e-6) {
			const v = Math.round(invL * 255);
			data[i] = v;
			data[i + 1] = v;
			data[i + 2] = v;
			data[i + 3] = 255;
			continue;
		}

		const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
		let h: number;
		if (max === r) {
			h = (g - b) / delta + (g < b ? 6 : 0);
		} else if (max === g) {
			h = (b - r) / delta + 2;
		} else {
			h = (r - g) / delta + 4;
		}
		h /= 6;

		const q = invL < 0.5 ? invL * (1 + s) : invL + s - invL * s;
		const p = 2 * invL - q;

		data[i] = Math.round(hueToRgb(p, q, h + 1 / 3) * 255);
		data[i + 1] = Math.round(hueToRgb(p, q, h) * 255);
		data[i + 2] = Math.round(hueToRgb(p, q, h - 1 / 3) * 255);
		data[i + 3] = 255;
	}
}

/**
 * Samples pixels sparsely and returns average perceptual luminance in [0, 1].
 */
export function measureAverageLuminance(data: Uint8ClampedArray, pixelStride = 16): number {
	const stride = Math.max(1, pixelStride) * 4;
	let sum = 0;
	let count = 0;
	for (let i = 0; i < data.length; i += stride) {
		const a = data[i + 3] / 255;
		const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) * a;
		sum += lum / 255;
		count++;
	}
	return count === 0 ? 0 : sum / count;
}

export function buildOutputFilename(originalName: string): string {
	const trimmed = originalName.trim() || "document.pdf";
	const base = trimmed.replace(/\.pdf$/i, "") || "document";
	return `${base}-light-A4.pdf`;
}
