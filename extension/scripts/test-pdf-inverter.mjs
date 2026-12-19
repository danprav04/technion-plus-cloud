import assert from "node:assert/strict";
import zlib from "node:zlib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import {
	A4_HEIGHT_PT,
	A4_WIDTH_PT,
	buildOutputFilename,
	computeA4Layout,
	invertPixelData,
	measureAverageLuminance,
	parsePageRange,
} from "../src/js/pdf_invert_math.ts";
import {buildPdfFromPages} from "../src/js/pdf_writer.ts";

// 1. A4 layout resolution & aspect ratio preservation
{
	const p300 = computeA4Layout(A4_WIDTH_PT, A4_HEIGHT_PT, 300, "auto", 0);
	assert.equal(p300.orientation, "portrait");
	assert.equal(p300.widthPx, 2480);
	assert.equal(p300.heightPx, 3508);
	assert.equal(Math.round(p300.drawWidth), 2480);
	assert.ok(Math.abs(p300.drawHeight - 3508) <= 1);
	assert.ok(Math.abs(p300.pageWidthPt - A4_WIDTH_PT) < 0.01);
	assert.ok(Math.abs(p300.pageHeightPt - A4_HEIGHT_PT) < 0.01);

	const slide16x9 = computeA4Layout(960, 540, 300, "auto", 10);
	assert.equal(slide16x9.orientation, "landscape");
	assert.equal(slide16x9.widthPx, 3508);
	assert.equal(slide16x9.heightPx, 2480);
	assert.ok(Math.abs(slide16x9.drawWidth / slide16x9.drawHeight - 960 / 540) < 0.001);
	assert.ok(slide16x9.drawX >= slide16x9.marginPx - 0.5);
	assert.ok(slide16x9.drawY >= slide16x9.marginPx - 0.5);

	const forcedPortrait = computeA4Layout(960, 540, 150, "portrait", 0);
	assert.equal(forcedPortrait.orientation, "portrait");
	assert.equal(forcedPortrait.widthPx, 1240);
	assert.equal(forcedPortrait.heightPx, 1754);
	assert.ok(forcedPortrait.drawY > 0); // letterboxed vertically

	const ultra = computeA4Layout(595, 842, 400, "portrait", 0);
	assert.equal(ultra.widthPx, 3307);
	assert.equal(ultra.heightPx, 4677);
}

// 2. Page range parser
{
	assert.deepEqual(parsePageRange("", 4), {ok: true, pages: [1, 2, 3, 4]});
	assert.deepEqual(parsePageRange("3, 1-2, 2, 5–6", 6), {ok: true, pages: [1, 2, 3, 5, 6]});
	assert.deepEqual(parsePageRange("5-2", 6), {ok: false, error: "reversed"});
	assert.deepEqual(parsePageRange("1-9", 6), {ok: false, error: "out_of_range"});
	assert.deepEqual(parsePageRange("0", 6), {ok: false, error: "out_of_range"});
	assert.deepEqual(parsePageRange("abc", 6), {ok: false, error: "invalid"});
}

// 3. Pixel inversion modes
{
	// Pure black, dark gray (#1e1e1e), white, pure red, pure blue, transparent
	const buildSample = () =>
		new Uint8ClampedArray([
			0,
			0,
			0,
			255, // pure black
			30,
			30,
			30,
			255, // dark gray tablet background
			255,
			255,
			255,
			255, // white text
			239,
			68,
			68,
			255, // bright red ink
			59,
			130,
			246,
			255, // bright blue ink
			255,
			255,
			255,
			0, // transparent pixel
		]);

	const smart = buildSample();
	invertPixelData(smart, {mode: "smart", whiteClip: 0.14});
	// Black -> pure white
	assert.deepEqual(Array.from(smart.slice(0, 4)), [255, 255, 255, 255]);
	// Dark gray (#1e1e1e) -> pure white via whitening threshold
	assert.deepEqual(Array.from(smart.slice(4, 8)), [255, 255, 255, 255]);
	// White text -> pure black
	assert.deepEqual(Array.from(smart.slice(8, 12)), [0, 0, 0, 255]);
	// Red ink stays red-dominant (R > G and R > B)
	assert.ok(smart[12] > smart[13] + 40 && smart[12] > smart[14] + 40, `Expected red ink, got ${smart.slice(12, 16)}`);
	// Blue ink stays blue-dominant (B > R and B > G)
	assert.ok(
		smart[18] > smart[16] + 40 && smart[18] > smart[17] + 15,
		`Expected blue ink, got ${smart.slice(16, 20)}`
	);
	// Transparent pixel composited over black -> white
	assert.deepEqual(Array.from(smart.slice(20, 24)), [255, 255, 255, 255]);

	const classic = buildSample();
	invertPixelData(classic, {mode: "classic", whiteClip: 0});
	assert.deepEqual(Array.from(classic.slice(0, 4)), [255, 255, 255, 255]);
	assert.deepEqual(Array.from(classic.slice(4, 8)), [225, 225, 225, 255]);
	assert.deepEqual(Array.from(classic.slice(8, 12)), [0, 0, 0, 255]);
	assert.deepEqual(Array.from(classic.slice(12, 16)), [16, 187, 187, 255]);

	const gray = buildSample();
	invertPixelData(gray, {mode: "grayscale", whiteClip: 0.14});
	assert.equal(gray[12], gray[13]);
	assert.equal(gray[13], gray[14]);
	assert.equal(gray[16], gray[17]);
	assert.equal(gray[17], gray[18]);

	const darkImg = new Uint8ClampedArray(16 * 4);
	for (let i = 0; i < darkImg.length; i += 4) {
		darkImg[i] = 20;
		darkImg[i + 1] = 20;
		darkImg[i + 2] = 25;
		darkImg[i + 3] = 255;
	}
	assert.ok(measureAverageLuminance(darkImg, 1) < 0.15);
	assert.ok(measureAverageLuminance(smart.slice(0, 8), 1) > 0.99);
}

// 4. Filename builder
{
	assert.equal(buildOutputFilename("lecture-01.pdf"), "lecture-01-light-A4.pdf");
	assert.equal(buildOutputFilename("סיכום אינפי.PDF"), "סיכום אינפי-light-A4.pdf");
	assert.equal(buildOutputFilename("  notes  "), "notes-light-A4.pdf");
}

// 5. PDF 1.4 writer round-trip verified by pdfjs-dist!
{
	// 2x2 RGB image: top-left white, top-right red, bottom-left blue, bottom-right black
	const rgb = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0, 255, 0, 0, 0]);
	const deflated = new Uint8Array(zlib.deflateSync(rgb));

	const {chunks, byteLength} = buildPdfFromPages(
		[
			{
				widthPx: 2,
				heightPx: 2,
				pageWidthPt: A4_WIDTH_PT,
				pageHeightPt: A4_HEIGHT_PT,
				encoding: "flate",
				data: deflated,
			},
			{
				widthPx: 2,
				heightPx: 2,
				pageWidthPt: A4_HEIGHT_PT,
				pageHeightPt: A4_WIDTH_PT,
				encoding: "raw",
				data: rgb,
			},
		],
		{title: "בדיקה (PDF) — A4", createdAt: new Date(Date.UTC(2026, 11, 19, 20, 0, 0))}
	);

	const fullBytes = new Uint8Array(byteLength);
	let offset = 0;
	for (const chunk of chunks) {
		fullBytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	assert.equal(offset, byteLength);

	// Verify xref entries are strictly 20 bytes each and point to "N 0 obj"
	const latin1 = new TextDecoder("latin1").decode(fullBytes);
	assert.ok(latin1.startsWith("%PDF-1.4\n"));
	const xrefPos = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(latin1)?.[1]);
	assert.ok(Number.isFinite(xrefPos) && xrefPos > 0);
	const xrefSection = latin1.slice(xrefPos);
	const xrefLines = xrefSection.split("\n");
	assert.equal(xrefLines[0], "xref");
	assert.equal(xrefLines[1], "0 10"); // 3 base + 2 pages * 3 + free entry 0
	assert.equal(xrefLines[2].length, 19); // 20 bytes including '\n'
	assert.equal(xrefLines[2], "0000000000 65535 f ");
	for (let objId = 1; objId <= 9; objId++) {
		const entry = xrefLines[2 + objId];
		assert.equal(entry.length, 19, `xref entry ${objId} must be 20 bytes with LF`);
		const objOffset = Number(entry.slice(0, 10));
		assert.ok(latin1.slice(objOffset).startsWith(`${objId} 0 obj\n`), `offset mismatch for obj ${objId}`);
	}

	// Parse back with pdfjs-dist!
	const loadingTask = pdfjs.getDocument({data: fullBytes, verbosity: 0});
	const doc = await loadingTask.promise;
	assert.equal(doc.numPages, 2);

	const page1 = await doc.getPage(1);
	const vp1 = page1.getViewport({scale: 1});
	assert.ok(Math.abs(vp1.width - A4_WIDTH_PT) < 0.05);
	assert.ok(Math.abs(vp1.height - A4_HEIGHT_PT) < 0.05);

	const page2 = await doc.getPage(2);
	const vp2 = page2.getViewport({scale: 1});
	assert.ok(Math.abs(vp2.width - A4_HEIGHT_PT) < 0.05);
	assert.ok(Math.abs(vp2.height - A4_WIDTH_PT) < 0.05);

	const meta = await doc.getMetadata();
	assert.equal(meta.info.Title, "בדיקה (PDF) — A4");
	assert.equal(meta.info.Producer, "Technion++ PDF Inverter");

	await loadingTask.destroy();
}

console.log("ALL PDF INVERTER TESTS PASSED");
