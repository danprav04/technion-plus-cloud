import {useEffect, useRef, useState} from "preact/hooks";
import {convertPdfToLightA4, loadPdfDocument, renderPreviewPair} from "../../../../js/core/pdf_job.js";
import {
	buildOutputFilename,
	parsePageRange,
	type InvertMode,
	type OrientationMode,
	type OutputFormat,
} from "../../../../js/pdf_invert_math.js";
import {Icon} from "../../../components/Icons";
import type {ToastMessage} from "../../../components/Toast";

export function PdfInverterTool({notify}: {notify: (text: string, kind?: ToastMessage["kind"]) => void}) {
	const fileInputRef = useRef<HTMLInputElement>(null);
	const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
	const afterCanvasRef = useRef<HTMLCanvasElement>(null);
	const pdfDocRef = useRef<import("pdfjs-dist").PDFDocumentProxy | null>(null);
	const cancelRef = useRef(false);

	const [fileName, setFileName] = useState("");
	const [totalPages, setTotalPages] = useState(0);
	const [previewPage, setPreviewPage] = useState(1);
	const [dragging, setDragging] = useState(false);

	const [mode, setMode] = useState<InvertMode>("smart");
	const [whiteClip, setWhiteClip] = useState(0.14);
	const [dpi, setDpi] = useState(200);
	const [orientation, setOrientation] = useState<OrientationMode>("auto");
	const [marginMm, setMarginMm] = useState(6);
	const [outputFormat, setOutputFormat] = useState<OutputFormat>("jpeg");
	const [pageRange, setPageRange] = useState("");

	const [converting, setConverting] = useState(false);
	const [progress, setProgress] = useState({done: 0, total: 0, page: 0});
	const [outputUrl, setOutputUrl] = useState<string | null>(null);

	useEffect(() => {
		return () => {
			if (outputUrl) URL.revokeObjectURL(outputUrl);
		};
	}, [outputUrl]);

	useEffect(() => {
		const doc = pdfDocRef.current;
		const before = beforeCanvasRef.current;
		const after = afterCanvasRef.current;
		if (!doc || !before || !after || totalPages === 0) return;
		void renderPreviewPair(doc, previewPage, before, after, {mode, whiteClip}).catch((err) => {
			console.error("TechniOne: PDF preview failed", err);
		});
	}, [totalPages, previewPage, mode, whiteClip]);

	const handleSelectFile = async (file: File | undefined) => {
		if (!file) return;
		if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
			notify("נא לבחור קובץ PDF בלבד", "err");
			return;
		}
		try {
			const doc = await loadPdfDocument(file);
			pdfDocRef.current = doc;
			setFileName(file.name);
			setTotalPages(doc.numPages);
			setPreviewPage(1);
			setOutputUrl((prev) => {
				if (prev) URL.revokeObjectURL(prev);
				return null;
			});
			notify(`נטענו ${doc.numPages} עמודים`, "ok");
		} catch (err) {
			console.error("TechniOne: failed loading PDF", err);
			notify("לא ניתן לפתוח את קובץ ה־PDF", "err");
		}
	};

	const handleConvert = async () => {
		const doc = pdfDocRef.current;
		if (!doc) return;
		const range = parsePageRange(pageRange, doc.numPages);
		if (!range.ok) {
			const msg =
				range.error === "reversed"
					? "טווח עמודים הפוך (לדוגמה: 1-5)"
					: range.error === "out_of_range"
						? `עמודים מחוץ לטווח (1-${doc.numPages})`
						: "טווח עמודים לא תקין";
			notify(msg, "err");
			return;
		}

		cancelRef.current = false;
		setConverting(true);
		setProgress({done: 0, total: range.pages.length, page: range.pages[0]});
		setOutputUrl((prev) => {
			if (prev) URL.revokeObjectURL(prev);
			return null;
		});

		try {
			const blob = await convertPdfToLightA4(
				doc,
				{
					mode,
					whiteClip,
					dpi,
					orientation,
					marginMm,
					outputFormat,
					jpegQuality: 0.9,
					pages: range.pages,
				},
				(done, total, page) => setProgress({done, total, page}),
				() => cancelRef.current
			);
			if (!blob) {
				notify("ההמרה בוטלה", "info");
				return;
			}
			const url = URL.createObjectURL(blob);
			setOutputUrl(url);
			const a = document.createElement("a");
			a.href = url;
			a.download = buildOutputFilename(fileName);
			a.click();
			notify("הקובץ הומר והורד בהצלחה!", "ok");
		} catch (err) {
			console.error("TechniOne: PDF conversion failed", err);
			notify("שגיאה בהמרת ה־PDF", "err");
		} finally {
			setConverting(false);
		}
	};

	const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

	return (
		<div class="pdf-grid">
			<section class="card settings-stack">
				<div
					class={`dropzone${dragging ? " dragging" : ""}`}
					onClick={() => fileInputRef.current?.click()}
					onDragOver={(e) => {
						e.preventDefault();
						setDragging(true);
					}}
					onDragLeave={() => setDragging(false)}
					onDrop={(e) => {
						e.preventDefault();
						setDragging(false);
						void handleSelectFile(e.dataTransfer?.files?.[0]);
					}}
				>
					<Icon name="fileText" size={26} />
					<strong>{fileName || "לחץ או גרור קובץ PDF כהה"}</strong>
					<span class="field-hint">
						{totalPages > 0
							? `${totalPages} עמודים נטענו · לחץ להחלפת קובץ`
							: "הכל רץ מקומית בדפדפן, ללא העלאה לשרת"}
					</span>
					<input
						ref={fileInputRef}
						type="file"
						accept="application/pdf,.pdf"
						hidden
						onChange={(e) => {
							const input = e.currentTarget as HTMLInputElement;
							void handleSelectFile(input.files?.[0]);
							input.value = "";
						}}
					/>
				</div>

				<div class="field">
					<label class="field-label" htmlFor="pdf-mode">
						מצב היפוך צבעים
					</label>
					<select
						id="pdf-mode"
						class="select"
						value={mode}
						onChange={(e) => setMode((e.currentTarget as HTMLSelectElement).value as InvertMode)}
					>
						<option value="smart">חכם (שומר צבעי הדגשה ודיו)</option>
						<option value="classic">קלאסי (היפוך RGB מלא)</option>
						<option value="grayscale">שחור-לבן (חסכוני להדפסה)</option>
					</select>
				</div>

				<div class="field">
					<label class="field-label" htmlFor="pdf-clip">
						ניקוי רקע כהה ({Math.round(whiteClip * 100)}%)
					</label>
					<input
						id="pdf-clip"
						type="range"
						min="0"
						max="0.3"
						step="0.02"
						value={whiteClip}
						onInput={(e) => setWhiteClip(parseFloat((e.currentTarget as HTMLInputElement).value))}
					/>
				</div>

				<div class="form-grid-2">
					<div class="field">
						<label class="field-label" htmlFor="pdf-dpi">
							איכות (DPI)
						</label>
						<select
							id="pdf-dpi"
							class="select"
							value={dpi}
							onChange={(e) => setDpi(parseInt((e.currentTarget as HTMLSelectElement).value, 10))}
						>
							<option value={150}>150 (מהיר)</option>
							<option value={200}>200 (מאוזן)</option>
							<option value={300}>300 (חד להדפסה)</option>
						</select>
					</div>
					<div class="field">
						<label class="field-label" htmlFor="pdf-orient">
							כיוון A4
						</label>
						<select
							id="pdf-orient"
							class="select"
							value={orientation}
							onChange={(e) =>
								setOrientation((e.currentTarget as HTMLSelectElement).value as OrientationMode)
							}
						>
							<option value="auto">אוטומטי</option>
							<option value="portrait">לאורך</option>
							<option value="landscape">לרוחב</option>
						</select>
					</div>
				</div>

				<div class="form-grid-2">
					<div class="field">
						<label class="field-label" htmlFor="pdf-margin">
							שוליים (מ"מ)
						</label>
						<input
							id="pdf-margin"
							type="number"
							class="input tnum"
							min="0"
							max="25"
							value={marginMm}
							onInput={(e) => setMarginMm(parseInt((e.currentTarget as HTMLInputElement).value, 10) || 0)}
						/>
					</div>
					<div class="field">
						<label class="field-label" htmlFor="pdf-fmt">
							קידוד
						</label>
						<select
							id="pdf-fmt"
							class="select"
							value={outputFormat}
							onChange={(e) =>
								setOutputFormat((e.currentTarget as HTMLSelectElement).value as OutputFormat)
							}
						>
							<option value="jpeg">JPEG (קל)</option>
							<option value="lossless">ללא אובדן (חד)</option>
						</select>
					</div>
				</div>

				<div class="field">
					<label class="field-label" htmlFor="pdf-pages">
						עמודים להמרה (ריק = הכל)
					</label>
					<input
						id="pdf-pages"
						class="input ltr"
						placeholder="1-5, 8"
						value={pageRange}
						onInput={(e) => setPageRange((e.currentTarget as HTMLInputElement).value)}
					/>
				</div>

				{converting ? (
					<div class="settings-stack" style={{gap: "8px"}}>
						<div class="progress-track">
							<div class="progress-fill" style={{width: `${pct}%`}} />
						</div>
						<div
							style={{
								display: "flex",
								justifyContent: "space-between",
								alignItems: "center",
								fontSize: "12px",
							}}
						>
							<span class="tnum">
								מעבד עמוד {progress.page} ({progress.done}/{progress.total})
							</span>
							<button type="button" class="btn btn-xs" onClick={() => (cancelRef.current = true)}>
								ביטול
							</button>
						</div>
					</div>
				) : (
					<button
						type="button"
						class="btn btn-primary"
						disabled={totalPages === 0}
						onClick={() => void handleConvert()}
					>
						<Icon name="download" size={15} />
						<span>המר והורד A4 בהיר</span>
					</button>
				)}

				{outputUrl && !converting && (
					<a class="btn btn-sm" href={outputUrl} download={buildOutputFilename(fileName)}>
						הורדה חוזרת של הקובץ
					</a>
				)}
			</section>

			<section class="card settings-stack">
				<div class="toolbar-row">
					<strong style={{fontSize: "14px"}}>תצוגה מקדימה</strong>
					{totalPages > 1 && (
						<div style={{display: "inline-flex", alignItems: "center", gap: "6px"}}>
							<button
								type="button"
								class="btn btn-xs"
								disabled={previewPage <= 1}
								onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
							>
								הקודם
							</button>
							<span class="tnum" style={{fontSize: "12px", color: "var(--text-secondary)"}}>
								{previewPage} / {totalPages}
							</span>
							<button
								type="button"
								class="btn btn-xs"
								disabled={previewPage >= totalPages}
								onClick={() => setPreviewPage((p) => Math.min(totalPages, p + 1))}
							>
								הבא
							</button>
						</div>
					)}
				</div>

				{totalPages === 0 ? (
					<div class="empty-state" style={{minHeight: "260px"}}>
						<Icon name="fileText" size={28} />
						<div class="empty-state-desc">בחר קובץ PDF כדי לראות השוואה לפני/אחרי בזמן אמת</div>
					</div>
				) : (
					<div class="preview-pair">
						<div class="preview-frame">
							<span class="field-hint">מקור</span>
							<canvas ref={beforeCanvasRef} />
						</div>
						<div class="preview-frame">
							<span class="field-hint">לאחר המרה</span>
							<canvas ref={afterCanvasRef} />
						</div>
					</div>
				)}
			</section>
		</div>
	);
}
