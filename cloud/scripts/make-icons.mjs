import {readFileSync, writeFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {Resvg} from "@resvg/resvg-js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const iconsDir = resolve(__dirname, "../public/icons");
const svgSource = readFileSync(resolve(iconsDir, "icon.svg"), "utf8");

// Full-bleed square SVG with scaled-in safe padding for Android adaptive maskable icons
const maskableSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#07152B"/>
      <stop offset="52%" stop-color="#192B64"/>
      <stop offset="100%" stop-color="#5E6AD2"/>
    </linearGradient>
    <radialGradient id="top-glow" cx="30%" cy="18%" r="70%">
      <stop offset="0%" stop-color="#818CF8" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#07152B" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="0" y="0" width="512" height="512" fill="url(#bg-grad)"/>
  <rect x="0" y="0" width="512" height="512" fill="url(#top-glow)"/>
  <g transform="translate(256 256) scale(0.78) translate(-256 -256)" fill="#FFFFFF">
    <rect x="113" y="174" width="128" height="34" rx="10"/>
    <rect x="160" y="174" width="34" height="164" rx="10"/>
    <rect x="251" y="212" width="64" height="24" rx="7"/>
    <rect x="271" y="192" width="24" height="64" rx="7"/>
    <rect x="335" y="212" width="64" height="24" rx="7"/>
    <rect x="355" y="192" width="24" height="64" rx="7"/>
  </g>
</svg>`;

function renderPng(svg, width, outName) {
	const resvg = new Resvg(svg, {
		fitTo: {mode: "width", value: width},
	});
	const pngData = resvg.render();
	const pngBuffer = pngData.asPng();
	writeFileSync(resolve(iconsDir, outName), pngBuffer);
	console.log(`Generated ${outName} (${width}x${width}, ${pngBuffer.byteLength} bytes)`);
}

renderPng(svgSource, 192, "icon-192.png");
renderPng(svgSource, 512, "icon-512.png");
renderPng(maskableSvg, 512, "icon-maskable-512.png");
renderPng(svgSource, 180, "apple-touch-icon.png");
renderPng(svgSource, 32, "favicon-32.png");
