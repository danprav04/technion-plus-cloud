export type PdfImageEncoding = "jpeg" | "flate" | "raw";

export interface PdfImagePage {
	widthPx: number;
	heightPx: number;
	pageWidthPt: number;
	pageHeightPt: number;
	encoding: PdfImageEncoding;
	data: Uint8Array;
}

export interface PdfBuildOptions {
	title?: string;
	producer?: string;
	createdAt?: Date;
}

export interface PdfBuildResult {
	chunks: Uint8Array[];
	byteLength: number;
}

const textEncoder = new TextEncoder();

function encodeAscii(str: string): Uint8Array {
	return textEncoder.encode(str);
}

function formatPdfNumber(num: number): string {
	const rounded = Math.round(num * 100) / 100;
	if (Number.isInteger(rounded)) return String(rounded);
	return rounded.toFixed(2).replace(/\.?0+$/, "");
}

function encodePdfString(text: string): string {
	const isPureAscii = Array.from(text).every((ch) => {
		const code = ch.charCodeAt(0);
		return code >= 0x20 && code <= 0x7e;
	});
	if (isPureAscii) {
		return `(${text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")})`;
	}
	// UTF-16BE with BOM as hex string per PDF 1.4 spec (supports Hebrew filenames cleanly).
	let hex = "FEFF";
	for (let i = 0; i < text.length; i++) {
		hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
	}
	return `<${hex}>`;
}

function formatPdfDate(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(
		date.getUTCHours()
	)}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

/**
 * Builds a standards-compliant PDF 1.4 document from rasterized image pages.
 * Keeps data in chunked `Uint8Array[]` segments to avoid duplicating large high-DPI payloads.
 */
export function buildPdfFromPages(pages: PdfImagePage[], options: PdfBuildOptions = {}): PdfBuildResult {
	if (pages.length === 0) {
		throw new Error("Cannot build PDF without pages");
	}

	const chunks: Uint8Array[] = [];
	let byteLength = 0;
	const push = (chunk: Uint8Array) => {
		chunks.push(chunk);
		byteLength += chunk.byteLength;
	};
	const pushAscii = (str: string) => push(encodeAscii(str));

	// PDF 1.4 header + binary marker comment
	pushAscii("%PDF-1.4\n");
	push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

	const totalObjects = 3 + pages.length * 3;
	const offsets = new Array<number>(totalObjects + 1).fill(0);

	const writeObjectHeader = (objId: number) => {
		offsets[objId] = byteLength;
		pushAscii(`${objId} 0 obj\n`);
	};

	const kidsRefs = pages.map((_, idx) => `${6 + idx * 3} 0 R`).join(" ");

	// 1: Catalog
	writeObjectHeader(1);
	pushAscii("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

	// 2: Pages root
	writeObjectHeader(2);
	pushAscii(`<< /Type /Pages /Kids [${kidsRefs}] /Count ${pages.length} >>\nendobj\n`);

	// 3: Document Info
	const title = options.title ?? "Light Mode A4 PDF";
	const producer = options.producer ?? "Technion++ PDF Inverter";
	const createdAt = formatPdfDate(options.createdAt ?? new Date());
	writeObjectHeader(3);
	pushAscii(
		`<< /Title ${encodePdfString(title)} /Producer ${encodePdfString(producer)} /CreationDate (${createdAt}) >>\nendobj\n`
	);

	// Per-page objects: Image XObject, Content Stream, Page Dictionary
	for (let i = 0; i < pages.length; i++) {
		const page = pages[i];
		const imgObjId = 4 + i * 3;
		const contentObjId = 5 + i * 3;
		const pageObjId = 6 + i * 3;

		const pageW = formatPdfNumber(page.pageWidthPt);
		const pageH = formatPdfNumber(page.pageHeightPt);
		const filterEntry =
			page.encoding === "jpeg" ? " /Filter /DCTDecode" : page.encoding === "flate" ? " /Filter /FlateDecode" : "";

		writeObjectHeader(imgObjId);
		pushAscii(
			`<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8${filterEntry} /Length ${page.data.byteLength} >>\nstream\n`
		);
		push(page.data);
		pushAscii("\nendstream\nendobj\n");

		const contentStream = encodeAscii(
			`1 1 1 rg\n0 0 ${pageW} ${pageH} re\nf\nq\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`
		);
		writeObjectHeader(contentObjId);
		pushAscii(`<< /Length ${contentStream.byteLength} >>\nstream\n`);
		push(contentStream);
		pushAscii("endstream\nendobj\n");

		writeObjectHeader(pageObjId);
		pushAscii(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
		);
	}

	const xrefOffset = byteLength;
	pushAscii(`xref\n0 ${totalObjects + 1}\n`);
	pushAscii("0000000000 65535 f \n");
	for (let objId = 1; objId <= totalObjects; objId++) {
		pushAscii(`${String(offsets[objId]).padStart(10, "0")} 00000 n \n`);
	}

	pushAscii(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

	return {chunks, byteLength};
}

export function buildPdfBlob(pages: PdfImagePage[], options: PdfBuildOptions = {}): Blob {
	const {chunks} = buildPdfFromPages(pages, options);
	return new Blob(chunks as BlobPart[], {type: "application/pdf"});
}

/**
 * Compresses raw RGBA pixels into a zlib-wrapped RGB stream compatible with PDF `/FlateDecode`.
 */
export async function encodeRgbaToFlateRgb(
	rgba: Uint8ClampedArray,
	pixelCount: number
): Promise<{encoding: "flate" | "raw"; data: Uint8Array}> {
	const rgb = new Uint8Array(pixelCount * 3);
	for (let i = 0, j = 0; i < pixelCount * 4; i += 4, j += 3) {
		rgb[j] = rgba[i];
		rgb[j + 1] = rgba[i + 1];
		rgb[j + 2] = rgba[i + 2];
	}

	if (typeof CompressionStream === "undefined") {
		return {encoding: "raw", data: rgb};
	}

	const stream = new Blob([rgb]).stream().pipeThrough(new CompressionStream("deflate"));
	const compressed = await new Response(stream).arrayBuffer();
	return {encoding: "flate", data: new Uint8Array(compressed)};
}

/**
 * Encodes an HTML canvas page into JPEG bytes via `toBlob`.
 */
export async function encodeCanvasToJpeg(canvas: HTMLCanvasElement, quality = 0.92): Promise<Uint8Array> {
	const blob = await new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(
			(result) => {
				if (result) resolve(result);
				else reject(new Error("Canvas JPEG encoding failed"));
			},
			"image/jpeg",
			quality
		);
	});
	return new Uint8Array(await blob.arrayBuffer());
}
