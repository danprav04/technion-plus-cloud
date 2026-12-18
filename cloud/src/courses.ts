const SAP_ODATA_BASE = "https://portalex.technion.ac.il/sap/opu/odata/sap/Z_CM_EV_CDIR_DATA_SRV/SmObjectSet";
const SAP_FETCH_TIMEOUT_MS = 6_000;
const SAP_HIT_TTL_MS = 24 * 3_600_000;
const SAP_MISS_TTL_MS = 6 * 3_600_000;
const SAP_MAX_CLAUSES_PER_BATCH = 10;
const SAP_MAX_BATCHES = 4;

export type SemesterName = "חורף" | "אביב" | "קיץ";

export const MOODLE_SEMESTERS: Record<string, SemesterName> = {
	"200": "חורף",
	"201": "אביב",
	"202": "קיץ",
};

export interface ParsedCourseLabel {
	unresolved: boolean;
	num: string | null;
	semester: SemesterName | null;
}

export interface ParsedMoodleCategory {
	courseNum: string | null;
	peryr: string | null;
	perid: "200" | "201" | "202" | null;
	semester: SemesterName | null;
	rawText: string;
}

export interface CourseNameLookupInput {
	num: string;
	peryr?: string | null;
	perid?: string | null;
}

const sapIsolateCache = new Map<string, {name: string | null; at: number}>();
const inFlightSapLookups = new Map<string, Promise<string | null>>();

function unescapeIcalCategory(value: string): string {
	return value.replace(/\\n/gi, " ").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\").trim();
}

function normalizeSemesterToken(token: string | null | undefined): SemesterName | null {
	const cleaned = (token ?? "").trim();
	if (cleaned === "חורף" || cleaned === "אביב" || cleaned === "קיץ") return cleaned;
	if (cleaned in MOODLE_SEMESTERS) return MOODLE_SEMESTERS[cleaned];
	return null;
}

export function extractCourseDigits(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const match = /(?:^|\D)(?:SM)?(\d{5,8})(?=\D|$)/i.exec(raw.trim());
	return match ? match[1] : null;
}

export function getCourseNumCandidates(rawNum: string): string[] {
	const trimmed = String(rawNum ?? "").trim();
	if (!trimmed) return [];

	const seen = new Set<string>();
	const add = (val: string) => {
		if (val) seen.add(val);
	};

	add(trimmed);
	const digitsMatch = /^(?:SM)?(\d{5,8})$/i.exec(trimmed);
	const digits = digitsMatch ? digitsMatch[1] : null;
	if (!digits) return Array.from(seen);

	add(digits);
	if (digits.length === 8) {
		if (digits[0] === "0" && digits[4] === "0") {
			const legacy6 = digits.slice(1, 4) + digits.slice(5, 8);
			add(legacy6);
			add(legacy6.replace(/^0+/, ""));
		}
		add(digits.replace(/^0+/, ""));
	} else if (digits.length === 7) {
		const padded8 = digits.padStart(8, "0");
		add(padded8);
		if (padded8[0] === "0" && padded8[4] === "0") {
			const legacy6 = padded8.slice(1, 4) + padded8.slice(5, 8);
			add(legacy6);
			add(legacy6.replace(/^0+/, ""));
		}
		add(digits.replace(/^0+/, ""));
	} else if (digits.length === 6) {
		add(`0${digits.slice(0, 3)}0${digits.slice(3, 6)}`);
		add(digits.padStart(8, "0"));
		add(digits.replace(/^0+/, ""));
	} else if (digits.length === 5) {
		const padded6 = digits.padStart(6, "0");
		add(padded6);
		add(`0${padded6.slice(0, 3)}0${padded6.slice(3, 6)}`);
		add(digits.padStart(8, "0"));
	}

	return Array.from(seen);
}

export function getSapCourseCandidates(rawNum: string): string[] {
	const digitsMatch = /^(?:SM)?(\d{5,8})$/i.exec(String(rawNum ?? "").trim());
	if (!digitsMatch) return [];
	const digits = digitsMatch[1];

	const seen = new Set<string>();
	const add = (val: string) => {
		if (/^\d{8}$/.test(val)) seen.add(val);
	};

	if (digits.length === 8) {
		add(digits);
	} else if (digits.length === 7) {
		add(digits.padStart(8, "0"));
	} else if (digits.length === 6) {
		add(`0${digits.slice(0, 3)}0${digits.slice(3, 6)}`);
		add(digits.padStart(8, "0"));
	} else if (digits.length === 5) {
		const padded6 = digits.padStart(6, "0");
		add(`0${padded6.slice(0, 3)}0${padded6.slice(3, 6)}`);
		add(digits.padStart(8, "0"));
	}
	return Array.from(seen);
}

export function parseUnresolvedCourseLabel(raw: string | null | undefined): ParsedCourseLabel {
	const trimmed = String(raw ?? "").trim();
	if (!trimmed) {
		return {unresolved: true, num: null, semester: null};
	}

	const catMatch =
		/^\s*(?:SM)?(\d{5,8})(?:\s*[.,\-–/]\s*(?:20\d{2}|19\d{2}))?(?:\s*[.,\-–/]\s*(200|201|202))?\s*$/i.exec(
			trimmed
		);
	if (catMatch) {
		return {
			unresolved: true,
			num: catMatch[1],
			semester: normalizeSemesterToken(catMatch[2]),
		};
	}

	const semMatch = /(?:^|[\s\-–.,(/])(חורף|אביב|קיץ)(?=$|[\s\-–.,)/])/.exec(trimmed);
	const codeSemMatch = /(?:^|[\s\-–.,(/])(200|201|202)(?=$|[\s\-–.,)/])/.exec(trimmed);
	const semester = normalizeSemesterToken(semMatch?.[1] ?? codeSemMatch?.[1]);

	const numMatch = /(?:^|[\s\-–.,(/])(?:SM)?(\d{5,8})(?=$|[\s\-–.,)/])/i.exec(trimmed);
	if (!numMatch) {
		return {unresolved: false, num: null, semester};
	}

	const remainder = trimmed
		.replace(/(?:^|[\s\-–.,(/])(?:חורף|אביב|קיץ)(?=$|[\s\-–.,)/])/g, " ")
		.replace(/(?:^|[\s\-–.,(/])(?:SM)?\d{5,8}(?=$|[\s\-–.,)/])/gi, " ")
		.replace(/(?:^|[\s\-–.,(/])(?:20\d{2}|19\d{2}|200|201|202)(?=$|[\s\-–.,)/])/g, " ")
		.replace(/[\s\-–.,()/]+/g, "")
		.trim();

	if (remainder.length === 0) {
		return {
			unresolved: true,
			num: numMatch[1],
			semester,
		};
	}

	return {
		unresolved: false,
		num: numMatch[1],
		semester,
	};
}

export function isNumericCourseName(raw: string | null | undefined): boolean {
	return parseUnresolvedCourseLabel(raw).unresolved;
}

export function parseMoodleCategory(rawCategoryLine: string): ParsedMoodleCategory {
	const rawText = unescapeIcalCategory(rawCategoryLine);
	const parts = rawText.split(".");

	let courseNum: string | null;
	let peryr: string | null = null;
	let perid: "200" | "201" | "202" | null = null;

	const firstDigits = /^\s*(?:SM)?(\d{5,8})(?:\D|$)/i.exec(parts[0] ?? "");
	if (firstDigits) {
		courseNum = firstDigits[1];
		for (let idx = 1; idx < parts.length; idx++) {
			const seg = parts[idx].replace(/[^0-9]/g, "").trim();
			if (!perid && (seg === "200" || seg === "201" || seg === "202")) {
				perid = seg;
			} else if (!peryr && /^20\d{2}$/.test(seg)) {
				peryr = seg;
			}
		}
	} else {
		courseNum = extractCourseDigits(rawText);
	}

	const parsedLabel = parseUnresolvedCourseLabel(rawText);
	const semester = perid ? MOODLE_SEMESTERS[perid] : parsedLabel.semester;
	if (!perid && semester) {
		if (semester === "חורף") perid = "200";
		else if (semester === "אביב") perid = "201";
		else if (semester === "קיץ") perid = "202";
	}

	return {
		courseNum,
		peryr,
		perid,
		semester,
		rawText,
	};
}

export function buildCourseNameLookup(
	...sources: Array<Record<string, string> | Map<string, string> | Array<{num?: string; name?: string}> | undefined>
): Map<string, string> {
	const lookup = new Map<string, string>();
	const addEntry = (num: string | undefined, name: string | undefined) => {
		const trimmedNum = String(num ?? "").trim();
		const trimmedName = String(name ?? "").trim();
		if (!trimmedNum || !trimmedName || isNumericCourseName(trimmedName)) return;

		for (const candidate of getCourseNumCandidates(trimmedNum)) {
			if (!lookup.has(candidate)) {
				lookup.set(candidate, trimmedName);
			}
		}
	};

	for (const source of sources) {
		if (!source) continue;
		if (source instanceof Map) {
			for (const [num, name] of source.entries()) addEntry(num, name);
		} else if (Array.isArray(source)) {
			for (const item of source) {
				if (item) addEntry(item.num, item.name);
			}
		} else {
			for (const [num, name] of Object.entries(source)) addEntry(num, name);
		}
	}

	return lookup;
}

export function lookupCourseName(
	courseNum: string | null | undefined,
	lookup: Map<string, string> | Record<string, string> | undefined
): string | null {
	if (!courseNum || !lookup) return null;
	const getVal = (key: string): string | undefined =>
		lookup instanceof Map
			? lookup.get(key)
			: Object.prototype.hasOwnProperty.call(lookup, key)
				? lookup[key]
				: undefined;

	for (const candidate of getCourseNumCandidates(courseNum)) {
		const val = getVal(candidate)?.trim();
		if (val && !isNumericCourseName(val)) return val;
	}
	return null;
}

export function formatResolvedCourseName(
	rawCourse: string | null | undefined,
	courseNum: string | null | undefined,
	lookup: Map<string, string> | Record<string, string> | undefined,
	explicitSemester?: string | null
): string | null {
	const parsed = parseUnresolvedCourseLabel(rawCourse);
	const cleanRaw = String(rawCourse ?? "").trim();
	if (!parsed.unresolved && cleanRaw) {
		return cleanRaw;
	}

	const targetNum = parsed.num ?? (courseNum ? String(courseNum).trim() : null);
	const semester = normalizeSemesterToken(explicitSemester) ?? parsed.semester;
	const semSuffix = semester ? ` - ${semester}` : "";

	if (targetNum) {
		const resolved = lookupCourseName(targetNum, lookup);
		if (resolved) {
			return semSuffix && !resolved.includes(semester!) ? `${resolved}${semSuffix}` : resolved;
		}
		return `${targetNum}${semSuffix}`;
	}

	return cleanRaw || null;
}

function parseSapEntityName(entity: unknown): {num: string; name: string} | null {
	if (!entity || typeof entity !== "object") return null;
	const obj = entity as {Otjid?: unknown; Name?: unknown};
	const otjid = typeof obj.Otjid === "string" ? obj.Otjid.trim().toUpperCase() : "";
	const rawName = typeof obj.Name === "string" ? obj.Name.trim() : "";
	if (!otjid || !rawName || isNumericCourseName(rawName)) return null;

	const num = otjid.startsWith("SM") ? otjid.slice(2).trim() : otjid;
	if (!/^\d{5,8}$/.test(num)) return null;
	return {num, name: rawName};
}

async function fetchJsonWithTimeout(url: string): Promise<unknown | null> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), SAP_FETCH_TIMEOUT_MS);
	try {
		const res = await fetch(url, {
			method: "GET",
			headers: {
				Accept: "application/json",
				"User-Agent": "TechnionPlusCloud/1.0",
			},
			signal: controller.signal,
		});
		if (!res.ok) return null;
		return await res.json();
	} catch {
		return null;
	} finally {
		clearTimeout(timeoutId);
	}
}

async function fetchSapFilterBatch(sapNums: string[]): Promise<Map<string, string>> {
	const resolved = new Map<string, string>();
	if (sapNums.length === 0) return resolved;

	const filter = sapNums.map((n) => `Otjid eq 'SM${n}'`).join(" or ");
	const url = `${SAP_ODATA_BASE}?$format=json&$select=Otjid,Name&$filter=${encodeURIComponent(filter)}&sap-language=HE`;
	const json = (await fetchJsonWithTimeout(url)) as {d?: {results?: unknown[]}} | null;
	const results = json?.d?.results;
	if (!Array.isArray(results)) return resolved;

	for (const entity of results) {
		const parsed = parseSapEntityName(entity);
		if (parsed && !resolved.has(parsed.num)) {
			resolved.set(parsed.num, parsed.name);
		}
	}
	return resolved;
}

async function fetchSapDirectPeriod(sapNum: string, peryr: string, perid: string): Promise<string | null> {
	const url =
		`${SAP_ODATA_BASE}(Otjid='SM${encodeURIComponent(sapNum)}',` +
		`Peryr='${encodeURIComponent(peryr)}',Perid='${encodeURIComponent(perid)}',` +
		`ZzCgOtjid='',ZzPoVersion='',ZzScOtjid='')?$format=json&$select=Otjid,Name&sap-language=HE`;
	const json = (await fetchJsonWithTimeout(url)) as {d?: unknown} | null;
	const parsed = parseSapEntityName(json?.d);
	return parsed ? parsed.name : null;
}

/**
 * Resolve missing Technion course numbers to human-readable Hebrew course names using
 * Technion's public read-only SAP OData catalog (`Z_CM_EV_CDIR_DATA_SRV/SmObjectSet`),
 * backed by an isolate-level TTL cache.
 */
export async function resolveCourseNamesFromSap(requests: CourseNameLookupInput[]): Promise<Record<string, string>> {
	const resolved: Record<string, string> = {};
	if (requests.length === 0) return resolved;

	const now = Date.now();
	const deduped = new Map<string, CourseNameLookupInput>();

	for (const req of requests) {
		const digits = extractCourseDigits(req.num);
		if (!digits) continue;

		let cachedHit: string | null = null;
		let hasFreshMiss = false;
		for (const candidate of getCourseNumCandidates(digits)) {
			const entry = sapIsolateCache.get(candidate);
			if (!entry) continue;
			if (entry.name && !isNumericCourseName(entry.name) && now - entry.at < SAP_HIT_TTL_MS) {
				cachedHit = entry.name;
				break;
			}
			if (entry.name === null && now - entry.at < SAP_MISS_TTL_MS) {
				hasFreshMiss = true;
			}
		}

		if (cachedHit) {
			resolved[digits] = cachedHit;
			continue;
		}
		if (hasFreshMiss) continue;

		if (!deduped.has(digits)) {
			deduped.set(digits, {num: digits, peryr: req.peryr ?? null, perid: req.perid ?? null});
		}
	}

	if (deduped.size === 0) return resolved;

	const toFetch: CourseNameLookupInput[] = [];
	const waitPromises: Array<Promise<void>> = [];
	for (const [digits, req] of deduped.entries()) {
		const existing = inFlightSapLookups.get(digits);
		if (existing) {
			waitPromises.push(
				existing.then((name) => {
					if (name) resolved[digits] = name;
				})
			);
		} else {
			toFetch.push(req);
		}
	}

	if (toFetch.length > 0) {
		const batchPromise = (async () => {
			const orderedSapNums: string[] = [];
			const seenSap = new Set<string>();
			for (const req of toFetch) {
				for (const sapNum of getSapCourseCandidates(req.num)) {
					if (!seenSap.has(sapNum)) {
						seenSap.add(sapNum);
						orderedSapNums.push(sapNum);
					}
				}
			}

			const fetchedBySap = new Map<string, string>();
			for (
				let i = 0, batchIdx = 0;
				i < orderedSapNums.length && batchIdx < SAP_MAX_BATCHES;
				i += SAP_MAX_CLAUSES_PER_BATCH, batchIdx++
			) {
				const slice = orderedSapNums.slice(i, i + SAP_MAX_CLAUSES_PER_BATCH);
				const batchMap = await fetchSapFilterBatch(slice);
				for (const [sapNum, name] of batchMap.entries()) {
					fetchedBySap.set(sapNum, name);
				}
			}

			const directLookups: Array<Promise<void>> = [];
			const foundByReq = new Map<string, string>();
			for (const req of toFetch) {
				let matchName: string | null = null;
				for (const sapNum of getSapCourseCandidates(req.num)) {
					const found = fetchedBySap.get(sapNum);
					if (found) {
						matchName = found;
						break;
					}
				}
				if (matchName) {
					foundByReq.set(req.num, matchName);
				} else if (req.peryr && req.perid && directLookups.length < 6) {
					const primarySap = getSapCourseCandidates(req.num)[0];
					if (primarySap) {
						directLookups.push(
							fetchSapDirectPeriod(primarySap, req.peryr, req.perid).then((directName) => {
								if (directName) foundByReq.set(req.num, directName);
							})
						);
					}
				}
			}

			if (directLookups.length > 0) {
				await Promise.all(directLookups);
			}

			for (const req of toFetch) {
				const name = foundByReq.get(req.num) ?? null;
				if (name) {
					resolved[req.num] = name;
					for (const candidate of getCourseNumCandidates(req.num)) {
						sapIsolateCache.set(candidate, {name, at: now});
					}
				} else {
					sapIsolateCache.set(req.num, {name: null, at: now});
				}
			}

			return foundByReq;
		})();

		for (const req of toFetch) {
			const perReqPromise = batchPromise
				.then((foundMap) => foundMap.get(req.num) ?? null)
				.catch(() => null)
				.finally(() => {
					inFlightSapLookups.delete(req.num);
				});
			inFlightSapLookups.set(req.num, perReqPromise);
		}

		await batchPromise.catch(() => null);
	}

	if (waitPromises.length > 0) {
		await Promise.all(waitPromises);
	}

	return resolved;
}
