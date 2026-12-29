import {
	decodeGradesHtmlBuffer,
	generateCalculatorCourseId,
	mergePulledGrades,
	parseGradesCourseHtml,
	parseGradesIndexHtml,
	type GradesPortalCourse,
} from "./grades_parser.js";
import {isNumericCourseName, resolveMissingCourseNamesViaSap} from "./course_names.js";

const GRADES_INDEX_URL = "https://grades.technion.ac.il/index.aspx";
const GRADES_CONTENT_URL = "https://grades.technion.ac.il/content.aspx";
const SAP_ODATA_BASE = "https://portalex.technion.ac.il/sap/opu/odata/sap/Z_CM_EV_CDIR_DATA_SRV/SmObjectSet";
const FETCH_TIMEOUT_MS = 15_000;
const LOGIN_TAB_TIMEOUT_MS = 15_000;
const LOGIN_POLL_INTERVAL_MS = 500;
const CONCURRENCY_LIMIT = 4;

export type SapCourseLookupInput = {
	num: string;
	peryr: string;
	perid: "200" | "201" | "202";
};

type GradedCourseItem = {
	course: GradesPortalCourse;
	grade: number | string;
	binary: boolean;
};

let activeGradesSyncPromise: Promise<GradesSyncResult> | null = null;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function classifyFetchError(err: unknown): string {
	if (err instanceof DOMException && err.name === "AbortError") return "timeout";
	if (err instanceof Error && err.name === "AbortError") return "timeout";
	if (err instanceof Error && err.message.startsWith("http_")) return err.message;
	return "network";
}

function normalizeCourseKey(courseNum: string): string {
	const trimmed = String(courseNum ?? "").trim();
	const stripped = trimmed.replace(/^0+/, "");
	return stripped || (trimmed.length > 0 ? "0" : "");
}

function buildPointsCacheKey(courseNum8: string, peryr: string, perid: string): string {
	return `${courseNum8}|${peryr}|${perid}`;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, {...init, method: "GET", signal: controller.signal});
	} finally {
		clearTimeout(timeoutId);
	}
}

async function mapWithConcurrency<T, R>(
	items: T[],
	limit: number,
	worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
	if (items.length === 0) return [];
	const results = new Array<R>(items.length);
	let nextIndex = 0;
	const workerCount = Math.min(limit, items.length);
	const workers = Array.from({length: workerCount}, async () => {
		while (true) {
			const idx = nextIndex++;
			if (idx >= items.length) break;
			results[idx] = await worker(items[idx], idx);
		}
	});
	await Promise.all(workers);
	return results;
}

async function saveSyncStatusSafe(status: GradesSyncStatus): Promise<void> {
	try {
		await chrome.storage.local.set({grades_sync_last: status});
	} catch (err) {
		console.error("TechniOne: failed saving grades_sync_last —", err);
	}
}

async function decodeHtmlResponse(res: Response): Promise<string> {
	const buf = await res.arrayBuffer();
	return decodeGradesHtmlBuffer(buf, res.headers.get("content-type"));
}

async function fetchGradesIndex() {
	const res = await fetchWithTimeout(GRADES_INDEX_URL, {credentials: "include"}, FETCH_TIMEOUT_MS);
	if (res.url && /login\.aspx/i.test(res.url)) {
		return {loggedIn: false, courses: [] as GradesPortalCourse[], recentPointsByCid: {} as Record<string, number>};
	}
	if (!res.ok) {
		throw new Error(`http_${res.status}`);
	}
	const html = await decodeHtmlResponse(res);
	return parseGradesIndexHtml(html);
}

async function attemptBackgroundGradesLogin(): Promise<{ok: true} | {ok: false; error: string}> {
	const storage = (await chrome.storage.local.get({
		quick_login: true,
		enable_login: false,
		external_enable: false,
	})) as Pick<StorageData, "quick_login" | "enable_login" | "external_enable">;

	if (!storage.quick_login || !storage.enable_login || storage.external_enable) {
		return {ok: false, error: "login_required"};
	}

	let tabId: number | undefined;
	try {
		const windows = await chrome.windows.getAll({windowTypes: ["normal"]});
		const targetWindow = windows.find((w) => w.focused && w.id !== undefined) ?? windows[0];
		const windowId = targetWindow?.id;
		if (windowId === undefined) {
			return {ok: false, error: "login_required"};
		}

		const tab = await chrome.tabs.create({url: GRADES_INDEX_URL, active: false, windowId});
		tabId = tab.id;
		if (tabId === undefined) {
			return {ok: false, error: "login_timeout"};
		}

		const deadline = Date.now() + LOGIN_TAB_TIMEOUT_MS;
		while (Date.now() < deadline) {
			await delay(LOGIN_POLL_INTERVAL_MS);
			const currentTab = await chrome.tabs.get(tabId);
			const url = currentTab.url ?? "";
			if (
				currentTab.status === "complete" &&
				/^https:\/\/grades\.technion\.ac\.il\/(?:index(?:Eng)?\.aspx)?(?:\?|$|#)/i.test(url) &&
				!/login\.aspx/i.test(url)
			) {
				return {ok: true};
			}
		}

		return {ok: false, error: "login_timeout"};
	} catch (err) {
		console.error("TechniOne: background grades login tab failed —", err);
		return {ok: false, error: "login_timeout"};
	} finally {
		if (tabId !== undefined) {
			await chrome.tabs.remove(tabId).catch(() => {});
		}
	}
}

function isValidCatalogEntry(entry: unknown): entry is GradesCatalogCacheEntry {
	if (!entry || typeof entry !== "object") return false;
	const obj = entry as Partial<GradesCatalogCacheEntry>;
	return (
		Boolean(obj.overlaps) &&
		Array.isArray(obj.overlaps?.azec) &&
		Array.isArray(obj.overlaps?.contains) &&
		Array.isArray(obj.overlaps?.containedBy)
	);
}

function normalizeSapCourseNum(rawOtjid: string): string {
	const upper = rawOtjid.trim().toUpperCase();
	const stripped = upper.startsWith("SM") ? upper.slice(2).trim() : upper;
	if (!stripped) return "";
	return /^\d{5,8}$/.test(stripped) ? stripped.padStart(8, "0") : stripped;
}

function parseSapCatalogEntity(entity: unknown, selfNum8: string): GradesCatalogCacheEntry | null {
	if (!entity || typeof entity !== "object") return null;
	const obj = entity as {
		Otjid?: unknown;
		Points?: unknown;
		SmRelations?:
			| {results?: Array<{Otjid?: unknown; ZzRelationshipKey?: unknown}>}
			| Array<{Otjid?: unknown; ZzRelationshipKey?: unknown}>;
	};

	const otjid = typeof obj.Otjid === "string" ? obj.Otjid.trim() : "";
	if (!otjid) return null; // Empty SAP stub (e.g. retired pre-2024 courses)

	const pts = parseFloat(String(obj.Points ?? ""));
	const points = Number.isFinite(pts) && pts >= 0 ? pts : null;

	const azec = new Set<string>();
	const contains = new Set<string>();
	const containedBy = new Set<string>();
	const rawRelations = Array.isArray(obj.SmRelations) ? obj.SmRelations : obj.SmRelations?.results;
	if (Array.isArray(rawRelations)) {
		for (const rel of rawRelations) {
			if (!rel || typeof rel !== "object") continue;
			const relKey = typeof rel.ZzRelationshipKey === "string" ? rel.ZzRelationshipKey.trim().toUpperCase() : "";
			const targetNum = typeof rel.Otjid === "string" ? normalizeSapCourseNum(rel.Otjid) : "";
			if (!targetNum || targetNum === selfNum8) continue;

			if (relKey === "AZEC") azec.add(targetNum);
			else if (relKey === "BZCC") contains.add(targetNum);
			else if (relKey === "AZCC") containedBy.add(targetNum);
		}
	}

	return {
		points,
		overlaps: {
			azec: Array.from(azec),
			contains: Array.from(contains),
			containedBy: Array.from(containedBy),
		},
	};
}

async function fetchSingleCourseSapCatalog(
	courseNum8: string,
	peryr: string,
	perid: string
): Promise<GradesCatalogCacheEntry | null> {
	const specificUrl =
		`${SAP_ODATA_BASE}(Otjid='SM${encodeURIComponent(courseNum8)}',` +
		`Peryr='${encodeURIComponent(peryr)}',Perid='${encodeURIComponent(perid)}',` +
		`ZzCgOtjid='',ZzPoVersion='',ZzScOtjid='')?$format=json&$expand=SmRelations`;

	const res = await fetchWithTimeout(
		specificUrl,
		{
			credentials: "omit",
			headers: {Accept: "application/json"},
		},
		FETCH_TIMEOUT_MS
	);

	if (res.ok) {
		const json = (await res.json()) as {d?: unknown};
		const parsed = parseSapCatalogEntity(json?.d, courseNum8);
		if (parsed) return parsed;
	} else if (res.status !== 404) {
		return null;
	}

	const fallbackUrl =
		`${SAP_ODATA_BASE}?$format=json&$top=5&$expand=SmRelations&` +
		`$filter=Otjid%20eq%20'SM${encodeURIComponent(courseNum8)}'`;
	const fallbackRes = await fetchWithTimeout(
		fallbackUrl,
		{
			credentials: "omit",
			headers: {Accept: "application/json"},
		},
		FETCH_TIMEOUT_MS
	);
	if (!fallbackRes.ok) return null;

	const fallbackJson = (await fallbackRes.json()) as {d?: {results?: unknown[]}};
	const results = fallbackJson?.d?.results;
	if (!Array.isArray(results)) return null;
	for (const candidate of results) {
		const parsed = parseSapCatalogEntity(candidate, courseNum8);
		if (parsed) return parsed;
	}
	return null;
}

/**
 * Resolve course credit points (`נק"ז`) and `SmRelations` overlaps via Technion's public SAP OData API
 * (read-only GET, zero auth), backed by `chrome.storage.local.grades_catalog_cache`.
 */
export async function TE_fetchSapCatalogForCourses(
	courses: SapCourseLookupInput[]
): Promise<Record<string, GradesCatalogCacheEntry>> {
	const storage = (await chrome.storage.local.get({
		grades_catalog_cache: {},
		grades_points_cache: {},
	})) as Pick<StorageData, "grades_catalog_cache" | "grades_points_cache">;
	const catalogCache: Record<string, GradesCatalogCacheEntry> = {...(storage.grades_catalog_cache ?? {})};
	const pointsCache: Record<string, number> = {...(storage.grades_points_cache ?? {})};
	const resolved: Record<string, GradesCatalogCacheEntry> = {};
	const pendingByKey = new Map<string, {num8: string; peryr: string; perid: string}>();

	for (const course of courses) {
		const num8 = String(course.num ?? "")
			.trim()
			.padStart(8, "0");
		const key = buildPointsCacheKey(num8, course.peryr, course.perid);
		const cached = catalogCache[key];
		if (isValidCatalogEntry(cached)) {
			resolved[key] = cached;
		} else if (!pendingByKey.has(key)) {
			pendingByKey.set(key, {num8, peryr: course.peryr, perid: course.perid});
		}
	}

	if (pendingByKey.size === 0) return resolved;

	let catalogDirty = false;
	let pointsDirty = false;
	const pendingList = Array.from(pendingByKey.entries());
	await mapWithConcurrency(pendingList, CONCURRENCY_LIMIT, async ([key, item]) => {
		try {
			const entry = await fetchSingleCourseSapCatalog(item.num8, item.peryr, item.perid);
			if (entry) {
				catalogCache[key] = entry;
				resolved[key] = entry;
				catalogDirty = true;
				if (typeof entry.points === "number" && Number.isFinite(entry.points) && entry.points >= 0) {
					pointsCache[key] = entry.points;
					pointsDirty = true;
				}
			}
		} catch (err) {
			console.error(`TechniOne: SAP catalog lookup failed for ${key} —`, err);
		}
	});

	if (catalogDirty || pointsDirty) {
		const updates: Partial<StorageData> = {};
		if (catalogDirty) updates.grades_catalog_cache = catalogCache;
		if (pointsDirty) updates.grades_points_cache = pointsCache;
		try {
			await chrome.storage.local.set(updates);
		} catch (err) {
			console.error("TechniOne: failed saving SAP catalog cache —", err);
		}
	}

	return resolved;
}

/**
 * Resolve course credit points (`נק"ז`) via Technion's public SAP OData API (read-only GET, zero auth).
 */
export async function TE_fetchSapPointsForCourses(courses: SapCourseLookupInput[]): Promise<Record<string, number>> {
	const catalog = await TE_fetchSapCatalogForCourses(courses);
	const resolved: Record<string, number> = {};
	for (const [key, entry] of Object.entries(catalog)) {
		if (typeof entry.points === "number" && Number.isFinite(entry.points) && entry.points >= 0) {
			resolved[key] = entry.points;
		}
	}
	return resolved;
}

async function runGradesSync(options: {allowLoginTab?: boolean; reason?: string}): Promise<GradesSyncResult> {
	const makeFailure = async (
		error: string,
		counts: {totalCourses?: number; gradedCourses?: number; added?: number; updated?: number} = {}
	): Promise<GradesSyncResult> => {
		const status: GradesSyncStatus = {
			at: Date.now(),
			ok: false,
			error,
			totalCourses: counts.totalCourses ?? 0,
			gradedCourses: counts.gradedCourses ?? 0,
			added: counts.added ?? 0,
			updated: counts.updated ?? 0,
		};
		await saveSyncStatusSafe(status);
		return {...status, changed: false};
	};

	let indexData;
	try {
		indexData = await fetchGradesIndex();
	} catch (err) {
		console.error("TechniOne: failed fetching grades index —", err);
		return makeFailure(classifyFetchError(err));
	}

	if (!indexData.loggedIn) {
		if (!options.allowLoginTab) {
			return makeFailure("not_logged_in");
		}
		const loginResult = await attemptBackgroundGradesLogin();
		if (!loginResult.ok) {
			return makeFailure(loginResult.error);
		}
		try {
			indexData = await fetchGradesIndex();
		} catch (err) {
			console.error("TechniOne: failed re-fetching grades index after login —", err);
			return makeFailure(classifyFetchError(err));
		}
		if (!indexData.loggedIn) {
			return makeFailure("not_logged_in");
		}
	}

	const totalCourses = indexData.courses.length;
	let sessionExpired = false;
	let fetchFailures = 0;
	let firstFetchError: string | null = null;

	const courseGradeResults = await mapWithConcurrency(
		indexData.courses,
		CONCURRENCY_LIMIT,
		async (course): Promise<GradedCourseItem | null> => {
			if (sessionExpired) return null;
			try {
				const url = `${GRADES_CONTENT_URL}?cID=${encodeURIComponent(course.cID)}`;
				const res = await fetchWithTimeout(url, {credentials: "include"}, FETCH_TIMEOUT_MS);
				if (res.url && /login\.aspx/i.test(res.url)) {
					sessionExpired = true;
					return null;
				}
				if (!res.ok) {
					throw new Error(`http_${res.status}`);
				}
				const html = await decodeHtmlResponse(res);
				if (/\bUsertxt\b|\bPasswordtxt\b/i.test(html) && !/cBody_GV_StudentGrade/i.test(html)) {
					sessionExpired = true;
					return null;
				}
				const parsed = parseGradesCourseHtml(html);
				if (!parsed) return null;
				return {
					course,
					grade: parsed.grade,
					binary: parsed.binary,
				};
			} catch (err) {
				fetchFailures++;
				if (!firstFetchError) firstFetchError = classifyFetchError(err);
				console.error(`TechniOne: failed fetching grades content for cID=${course.cID} —`, err);
				return null;
			}
		}
	);

	if (sessionExpired) {
		return makeFailure("not_logged_in", {totalCourses});
	}
	if (totalCourses > 0 && fetchFailures === totalCourses && firstFetchError) {
		return makeFailure(firstFetchError, {totalCourses});
	}

	const gradedItems = courseGradeResults.filter((item): item is GradedCourseItem => item !== null);

	const storage = (await chrome.storage.local.get({
		grades: [],
		grades_points_cache: {},
		grades_catalog_cache: {},
	})) as Pick<StorageData, "grades" | "grades_points_cache" | "grades_catalog_cache">;

	const existingGrades: CalculatorCourse[] = Array.isArray(storage.grades) ? storage.grades : [];
	const pointsCache: Record<string, number> = {...(storage.grades_points_cache ?? {})};
	const catalogCache: Record<string, GradesCatalogCacheEntry> = {...(storage.grades_catalog_cache ?? {})};
	let pointsCacheDirty = false;

	const resolvedPointsByCid = new Map<string, number>();
	const coursesNeedingSap: SapCourseLookupInput[] = [];

	for (const {course} of gradedItems) {
		const cacheKey = buildPointsCacheKey(course.num, course.peryr, course.perid);
		const catalogEntry = catalogCache[cacheKey];
		const hasCatalogEntry = isValidCatalogEntry(catalogEntry);
		if (!hasCatalogEntry) {
			coursesNeedingSap.push({num: course.num, peryr: course.peryr, perid: course.perid});
		}

		// Priority 1: Recent course credits from index.aspx #cBody_GV_PublishGrades
		if (Object.hasOwn(indexData.recentPointsByCid, course.cID)) {
			const recentPts = indexData.recentPointsByCid[course.cID];
			if (Number.isFinite(recentPts) && recentPts >= 0) {
				resolvedPointsByCid.set(course.cID, recentPts);
				if (pointsCache[cacheKey] !== recentPts) {
					pointsCache[cacheKey] = recentPts;
					pointsCacheDirty = true;
				}
				continue;
			}
		}

		// Priority 2a: Existing stored CalculatorCourse.points > 0
		const expectedId = generateCalculatorCourseId(course.num, course.year, course.semester);
		const courseKey = normalizeCourseKey(course.num);
		const existingCourse = existingGrades.find(
			(item) =>
				item.id === expectedId ||
				(normalizeCourseKey(item.num) === courseKey &&
					item.year === course.year &&
					item.semester === course.semester)
		);
		if (existingCourse && typeof existingCourse.points === "number" && existingCourse.points > 0) {
			resolvedPointsByCid.set(course.cID, existingCourse.points);
			continue;
		}

		// Priority 2b: Cached points from grades_catalog_cache or grades_points_cache
		const catalogPts = hasCatalogEntry ? catalogEntry.points : null;
		if (typeof catalogPts === "number" && Number.isFinite(catalogPts) && catalogPts >= 0) {
			resolvedPointsByCid.set(course.cID, catalogPts);
			continue;
		}
		const cachedPts = pointsCache[cacheKey];
		if (
			typeof cachedPts === "number" &&
			Number.isFinite(cachedPts) &&
			(hasCatalogEntry ? cachedPts >= 0 : cachedPts > 0)
		) {
			resolvedPointsByCid.set(course.cID, cachedPts);
		}
	}

	if (pointsCacheDirty) {
		try {
			await chrome.storage.local.set({grades_points_cache: pointsCache});
		} catch (err) {
			console.error("TechniOne: failed updating grades_points_cache from recent points —", err);
		}
	}

	let sapCatalogMap: Record<string, GradesCatalogCacheEntry> = {};
	if (coursesNeedingSap.length > 0) {
		sapCatalogMap = await TE_fetchSapCatalogForCourses(coursesNeedingSap);
	}

	const mergedCatalog = {...catalogCache, ...sapCatalogMap};
	const overlapMap: Record<string, CourseOverlapInfo> = {};
	for (const [key, entry] of Object.entries(mergedCatalog)) {
		if (!isValidCatalogEntry(entry)) continue;
		const courseNum = key.split("|")[0];
		if (!courseNum) continue;
		const prev = overlapMap[courseNum];
		if (!prev) {
			overlapMap[courseNum] = {
				azec: [...entry.overlaps.azec],
				contains: [...entry.overlaps.contains],
				containedBy: [...entry.overlaps.containedBy],
			};
		} else {
			overlapMap[courseNum] = {
				azec: Array.from(new Set([...prev.azec, ...entry.overlaps.azec])),
				contains: Array.from(new Set([...prev.contains, ...entry.overlaps.contains])),
				containedBy: Array.from(new Set([...prev.containedBy, ...entry.overlaps.containedBy])),
			};
		}
	}

	const missingNameRequests = gradedItems
		.filter(({course}) => isNumericCourseName(course.name))
		.map(({course}) => ({num: course.num, peryr: course.peryr, perid: course.perid}));
	const sapResolvedNames =
		missingNameRequests.length > 0 ? await resolveMissingCourseNamesViaSap(missingNameRequests) : {};

	const pulledCourses: CalculatorCourse[] = gradedItems.map(({course, grade, binary}) => {
		const cacheKey = buildPointsCacheKey(course.num, course.peryr, course.perid);
		const sapPts = sapCatalogMap[cacheKey]?.points;
		const points =
			resolvedPointsByCid.get(course.cID) ??
			(typeof sapPts === "number" && Number.isFinite(sapPts) && sapPts >= 0 ? sapPts : 0);
		const resolvedName = isNumericCourseName(course.name)
			? (sapResolvedNames[course.num] ?? course.name)
			: course.name;
		return {
			id: generateCalculatorCourseId(course.num, course.year, course.semester),
			num: course.num,
			name: resolvedName,
			points,
			binary,
			grade,
			year: course.year,
			semester: course.semester,
			perm_ignored: false,
			selected: false,
		};
	});

	const mergeResult = mergePulledGrades(existingGrades, pulledCourses, overlapMap);
	if (mergeResult.changed) {
		await chrome.storage.local.set({grades: mergeResult.merged});
	}

	const finalStatus: GradesSyncStatus = {
		at: Date.now(),
		ok: true,
		error: null,
		totalCourses,
		gradedCourses: pulledCourses.length,
		added: mergeResult.added,
		updated: mergeResult.updated,
	};
	await saveSyncStatusSafe(finalStatus);
	return {...finalStatus, changed: mergeResult.changed};
}

/**
 * Pull grades from `https://grades.technion.ac.il` (strictly read-only GET requests),
 * resolve missing credit points from Technion's public SAP OData catalog, and
 * non-destructively merge into `chrome.storage.local.grades`.
 */
export function TE_syncGrades(options: {allowLoginTab?: boolean; reason?: string} = {}): Promise<GradesSyncResult> {
	if (activeGradesSyncPromise) return activeGradesSyncPromise;
	activeGradesSyncPromise = runGradesSync(options).finally(() => {
		activeGradesSyncPromise = null;
	});
	return activeGradesSyncPromise;
}
