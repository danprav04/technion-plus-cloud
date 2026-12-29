import {defineConfig} from "vite";
import {resolve, dirname, basename} from "node:path";
import {viteStaticCopy} from "vite-plugin-static-copy";
import fs from "node:fs";
import {minify as minifyHTMLSVG} from "html-minifier-next";
import {transform as minifyCSS} from "lightningcss";
import {ZipArchive} from "archiver";

function cleanPlugin(outDir: string) {
	return {
		name: "clean",
		buildStart() {
			const projectRoot = resolve(import.meta.dirname);
			const fullOut = resolve(projectRoot, outDir);
			const zipOut = `${fullOut}.zip`;
			const sourceZipOut = resolve(projectRoot, "source.zip");
			if (fs.existsSync(fullOut)) {
				fs.rmSync(fullOut, {recursive: true, force: true});
			}
			if (fs.existsSync(zipOut)) {
				fs.rmSync(zipOut, {force: true});
			}
			if (fs.existsSync(sourceZipOut)) {
				fs.rmSync(sourceZipOut, {force: true});
			}
		},
	};
}

function copyPlugin(isProd: boolean) {
	return viteStaticCopy({
		targets: [
			{
				src: "src/html/offscreen.html",
				dest: "html",
				rename: {stripBase: 2},
				async transform(contents) {
					if (!isProd) return contents;
					return minifyHTMLSVG(contents.toString(), {
						collapseWhitespace: true,
						conservativeCollapse: true,
						removeComments: true,
						minifyCSS: true,
						minifyJS: true,
					});
				},
			},
			{
				src: "src/css/*.css",
				dest: "css",
				rename: {stripBase: 2},
				async transform(contents, fullPath) {
					if (!isProd) return contents;
					const {code} = minifyCSS({
						filename: fullPath,
						code: Buffer.from(contents.toString()),
						minify: true,
					});
					return code.toString();
				},
			},
			{
				src: "src/icons/**/*.svg",
				dest: "icons",
				rename: {stripBase: 2},
				async transform(contents) {
					if (!isProd) return contents;
					return minifyHTMLSVG(contents.toString(), {
						collapseWhitespace: true,
						conservativeCollapse: true,
						removeComments: true,
						minifyCSS: true,
						minifyJS: true,
					});
				},
			},
			{
				src: "src/icons/**/*.png",
				dest: "icons",
				rename: {stripBase: 2},
			},
			{
				src: "src/resources/**/*",
				dest: "resources",
				rename: {stripBase: 2},
			},
			{
				src: "src/manifest.json",
				dest: ".",
				rename: {stripBase: 1},
			},
			{
				src: "node_modules/pdfjs-dist/build/pdf.min.mjs",
				dest: "lib/pdfjs",
				rename: {stripBase: true},
			},
			{
				src: "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
				dest: "lib/pdfjs",
				rename: {stripBase: true},
			},
			{
				src: "node_modules/pdfjs-dist/standard_fonts/*",
				dest: "lib/pdfjs/standard_fonts",
				rename: {stripBase: true},
			},
			{
				src: "node_modules/pdfjs-dist/cmaps/*",
				dest: "lib/pdfjs/cmaps",
				rename: {stripBase: true},
			},
			{
				src: "node_modules/pdfjs-dist/iccs/*",
				dest: "lib/pdfjs/iccs",
				rename: {stripBase: true},
			},
		],
	});
}

function downloadPlugin(url: string, destRelative: string) {
	return {
		name: "download",
		async writeBundle(options: {dir: string}) {
			const outDir = options.dir;
			const fullDestPath = resolve(outDir, destRelative);
			fs.mkdirSync(dirname(fullDestPath), {recursive: true});

			try {
				const response = await fetch(url);
				if (!response.ok) {
					throw new Error(`Download failed: ${response.status} ${response.statusText}`);
				}
				fs.writeFileSync(fullDestPath, await response.text(), "utf8");
				console.log(`Downloaded ${basename(destRelative)}`);
			} catch (err) {
				console.error(`Failed to download ${basename(destRelative)}:`, err);
			}
		},
	};
}

function zipPlugin(outDir: string, isProd: boolean) {
	if (!isProd) return;

	return {
		name: "zip-bundle",
		async closeBundle() {
			const projectRoot = resolve(import.meta.dirname);
			const distOutput = fs.createWriteStream(resolve(projectRoot, `${outDir}.zip`));
			const sourceOutput = fs.createWriteStream(resolve(projectRoot, "source.zip"));
			const distArchiver = new ZipArchive({zlib: {level: 9}});
			const sourceArchiver = new ZipArchive({zlib: {level: 9}});

			await Promise.all([
				new Promise<void>((res, rej) => {
					distOutput.on("close", () => {
						console.log(`📦 dist.zip ready (${distArchiver.pointer()} bytes)`);
						res();
					});
					distArchiver.on("error", rej);
					distArchiver.pipe(distOutput);
					distArchiver.directory(resolve(projectRoot, outDir), false);
					void distArchiver.finalize();
				}),
				new Promise<void>((res, rej) => {
					sourceOutput.on("close", () => {
						console.log(`📦 source.zip ready (${sourceArchiver.pointer()} bytes)`);
						res();
					});
					sourceArchiver.on("error", rej);
					sourceArchiver.pipe(sourceOutput);
					sourceArchiver.glob("**/*", {
						cwd: projectRoot,
						ignore: ["node_modules/**", `${outDir}/**`, `${outDir}.zip`, "source.zip"],
					});
					void sourceArchiver.finalize();
				}),
			]);
		},
	};
}

function injectHtmlCssPlugin(isProd: boolean) {
	const pages = [
		{name: "popup", src: "src/html/popup.html", out: "html/popup.html"},
		{name: "hub", src: "src/html/hub.html", out: "html/hub.html"},
	];
	return {
		name: "inject-html-css",
		async generateBundle(
			this: {emitFile: (file: {type: "asset"; fileName: string; source: string}) => void},
			_opts: unknown,
			bundle: Record<string, unknown>
		) {
			type BundleChunk = {
				type: string;
				isEntry?: boolean;
				name?: string;
				fileName: string;
				imports?: string[];
				viteMetadata?: {importedCss?: Set<string>};
			};
			const collectCss = (fileName: string, seen = new Set<string>(), out = new Set<string>()) => {
				if (seen.has(fileName)) return out;
				seen.add(fileName);
				const chunk = bundle[fileName] as BundleChunk | undefined;
				if (!chunk || chunk.type !== "chunk") return out;
				for (const imp of chunk.imports ?? []) collectCss(imp, seen, out);
				for (const css of chunk.viteMetadata?.importedCss ?? []) out.add(css);
				return out;
			};

			for (const page of pages) {
				const entry = Object.values(bundle).find(
					(item): item is BundleChunk =>
						typeof item === "object" &&
						item !== null &&
						(item as BundleChunk).type === "chunk" &&
						Boolean((item as BundleChunk).isEntry) &&
						(item as BundleChunk).name === page.name
				);
				const cssFiles = entry ? Array.from(collectCss(entry.fileName)) : [];
				const links = cssFiles.map((file) => `<link rel="stylesheet" href="../${file}" />`).join("\n\t\t");
				let html = fs.readFileSync(resolve(import.meta.dirname, page.src), "utf8");
				if (links) html = html.replace("</head>", `\t\t${links}\n\t</head>`);
				if (isProd) {
					html = await minifyHTMLSVG(html, {
						collapseWhitespace: true,
						conservativeCollapse: true,
						removeComments: true,
						minifyCSS: true,
						minifyJS: true,
					});
				}
				this.emitFile({type: "asset", fileName: page.out, source: html});
			}
		},
	};
}

const r = (p: string) => resolve(import.meta.dirname, p);

const entryPoints = {
	popup: r("src/ui/popup/main.tsx"),
	hub: r("src/ui/hub/main.tsx"),
	service_worker: r("src/js/service_worker.ts"),
	offscreen: r("src/js/offscreen.ts"),
	login_script: r("src/js/content/login_script.ts"),
	moodle: r("src/js/content/moodle.ts"),
	panopto: r("src/js/content/panopto.ts"),
	grades: r("src/js/content/grades.ts"),
	cs: r("src/js/content/cs.ts"),
	webcourse: r("src/js/content/webcourse.ts"),
	webwork: r("src/js/content/webwork.ts"),
	sap: r("src/js/content/sap.ts"),
	t_manager: r("src/js/content/t_manager.ts"),
};

export default defineConfig(({mode}) => {
	const isProd = mode === "production";
	const outDir = "dist";

	return {
		base: "./",
		oxc: {
			jsx: {
				runtime: "automatic",
				importSource: "preact",
			},
		},
		build: {
			outDir,
			sourcemap: !isProd,
			minify: isProd,
			cssCodeSplit: true,
			rolldownOptions: {
				input: entryPoints,
				output: {
					entryFileNames: "js/[name].js",
					chunkFileNames: "js/chunks/[name]-[hash].js",
					assetFileNames: "assets/[name]-[hash][extname]",
				},
			},
		},
		plugins: [
			cleanPlugin(outDir),
			copyPlugin(isProd),
			injectHtmlCssPlugin(isProd),
			downloadPlugin(
				"https://raw.githubusercontent.com/michael-maltsev/cheese-fork/gh-pages/share-histograms.js",
				"lib/cheesefork/share-histograms.js"
			),
			zipPlugin(outDir, isProd),
		],
		resolve: {
			tsconfigPaths: true,
		},
		define: {
			"window.IS_PRODUCTION": JSON.stringify(isProd),
		},
	};
});
