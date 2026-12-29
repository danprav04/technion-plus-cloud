import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {Resvg} from "@resvg/resvg-js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const cloudIconsDir = resolve(__dirname, "../public/icons");
const extIconsDir = resolve(__dirname, "../../extension/src/icons/technione");
const svgSource = readFileSync(resolve(cloudIconsDir, "icon.svg"), "utf8");

mkdirSync(extIconsDir, {recursive: true});

// Full-bleed square SVG with safe padding for Android adaptive maskable icons
const maskableSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#080C18"/>
      <stop offset="50%" stop-color="#19285E"/>
      <stop offset="100%" stop-color="#5E6AD2"/>
    </linearGradient>
    <radialGradient id="top-glow" cx="28%" cy="18%" r="68%">
      <stop offset="0%" stop-color="#A5B4FC" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="#5E6AD2" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#080C18" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="0" y="0" width="512" height="512" fill="url(#bg-grad)"/>
  <rect x="0" y="0" width="512" height="512" fill="url(#top-glow)"/>
  <g transform="translate(256 256) scale(0.76) translate(-256 -256)" fill="#FFFFFF">
    <rect x="104" y="146" width="166" height="46" rx="14"/>
    <rect x="164" y="146" width="46" height="220" rx="14"/>
    <path d="M350 146h22c7.732 0 14 6.268 14 14v206c0 7.732-6.268 14-14 14h-18c-7.732 0-14-6.268-14-14V206.5l-25.5 18.2c-6.3 4.5-15.05 3.04-19.55-3.26l-6.4-8.95c-4.5-6.3-3.04-15.05 3.26-19.55l53.8-38.42A24 24 0 0 1 350 146Z" transform="translate(-8 -14)"/>
  </g>
</svg>`;

// Active download indicator variant for the extension toolbar icon
const activeDownloadSvg = svgSource.replace(
	"</svg>",
	`  <circle cx="404" cy="404" r="78" fill="#080C18"/>
  <circle cx="404" cy="404" r="58" fill="#10B981"/>
</svg>`
);

function renderPng(svg, width, outPath) {
	const resvg = new Resvg(svg, {
		fitTo: {mode: "width", value: width},
	});
	const pngBuffer = resvg.render().asPng();
	writeFileSync(outPath, pngBuffer);
	console.log(`Generated ${outPath} (${width}x${width}, ${pngBuffer.byteLength} bytes)`);
}

// Cloud PWA icons
renderPng(svgSource, 192, resolve(cloudIconsDir, "icon-192.png"));
renderPng(svgSource, 512, resolve(cloudIconsDir, "icon-512.png"));
renderPng(maskableSvg, 512, resolve(cloudIconsDir, "icon-maskable-512.png"));
renderPng(svgSource, 180, resolve(cloudIconsDir, "apple-touch-icon.png"));
renderPng(svgSource, 32, resolve(cloudIconsDir, "favicon-32.png"));

// Extension toolbar & manifest icons
renderPng(svgSource, 16, resolve(extIconsDir, "icon-16.png"));
renderPng(svgSource, 32, resolve(extIconsDir, "icon-32.png"));
renderPng(svgSource, 48, resolve(extIconsDir, "icon-48.png"));
renderPng(svgSource, 128, resolve(extIconsDir, "icon-128.png"));
renderPng(activeDownloadSvg, 128, resolve(extIconsDir, "icon-green.png"));
