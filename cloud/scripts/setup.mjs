import {execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import {fileURLToPath} from "node:url";
import {generateVapidKeyPair} from "./gen-vapid.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cloudDir = path.resolve(__dirname, "..");
const wranglerExamplePath = path.join(cloudDir, "wrangler.example.jsonc");
const wranglerConfigPath = path.join(cloudDir, "wrangler.jsonc");
const wranglerBin = path.join(cloudDir, "node_modules", "wrangler", "bin", "wrangler.js");

const DB_NAME = "technion-plus-db";
const DB_BINDING = "DB";
const PLACEHOLDER_DB_ID = "REPLACE_WITH_D1_ID";
const PLACEHOLDER_EMAIL = "mailto:you@example.com";
const ROTATE_SECRETS = process.argv.includes("--rotate-secrets");

function assertNodeVersion() {
	const major = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
	if (major < 22) {
		console.error(`Error: Node.js 22+ is required (detected ${process.versions.node}).`);
		process.exit(1);
	}
}

function assertWranglerInstalled() {
	if (!fs.existsSync(wranglerBin)) {
		console.error("Error: Wrangler is not installed yet. Run `npm install` inside cloud/ first.");
		process.exit(1);
	}
}

function runWrangler(args, options = {}) {
	const {inherit = false, input, allowFail = false} = options;
	try {
		return execFileSync(process.execPath, [wranglerBin, ...args], {
			cwd: cloudDir,
			encoding: "utf8",
			input,
			stdio: inherit ? "inherit" : ["pipe", "pipe", "pipe"],
		});
	} catch (err) {
		if (allowFail) return null;
		const stderr = typeof err?.stderr === "string" ? err.stderr.trim() : "";
		const stdout = typeof err?.stdout === "string" ? err.stdout.trim() : "";
		const msg = stderr || stdout || (err instanceof Error ? err.message : String(err));
		throw new Error(`wrangler ${args.join(" ")} failed:\n${msg}`);
	}
}

function ensureWranglerConfig() {
	if (!fs.existsSync(wranglerConfigPath)) {
		fs.copyFileSync(wranglerExamplePath, wranglerConfigPath);
		console.log("Created cloud/wrangler.jsonc from wrangler.example.jsonc.");
	}
	return fs.readFileSync(wranglerConfigPath, "utf8");
}

function isLoggedIn() {
	const out = runWrangler(["whoami"], {allowFail: true});
	return Boolean(out && !/not authenticated|please run.*login/i.test(out));
}

function extractDatabaseIdFromText(text) {
	const match = /"database_id"\s*:\s*"([0-9a-f-]{36})"/i.exec(text) ?? /database_id\s*=\s*"([0-9a-f-]{36})"/i.exec(text);
	if (match) return match[1];
	const generic = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(text);
	return generic ? generic[1] : null;
}

function findExistingDatabaseId() {
	const raw = runWrangler(["d1", "list", "--json"], {allowFail: true});
	if (!raw) return null;
	try {
		const startIdx = raw.indexOf("[");
		if (startIdx === -1) return null;
		const list = JSON.parse(raw.slice(startIdx));
		if (!Array.isArray(list)) return null;
		const found = list.find((db) => db && db.name === DB_NAME && typeof db.uuid === "string");
		return found ? found.uuid : null;
	} catch {
		return null;
	}
}

function ensureD1Database(configText) {
	if (!configText.includes(PLACEHOLDER_DB_ID)) {
		console.log("Using existing database_id in cloud/wrangler.jsonc.");
		return configText;
	}

	let dbId = findExistingDatabaseId();
	if (dbId) {
		console.log(`Found existing D1 database "${DB_NAME}" (${dbId}).`);
	} else {
		console.log(`Creating free D1 database "${DB_NAME}"...`);
		const output = runWrangler(["d1", "create", DB_NAME]);
		dbId = extractDatabaseIdFromText(output) ?? findExistingDatabaseId();
		if (!dbId) {
			throw new Error(
				`Created D1 database "${DB_NAME}", but could not read its database_id. Run \`npx wrangler d1 list\` and paste it into cloud/wrangler.jsonc.`
			);
		}
		console.log(`Created D1 database "${DB_NAME}" (${dbId}).`);
	}

	const updated = configText.replace(PLACEHOLDER_DB_ID, dbId);
	fs.writeFileSync(wranglerConfigPath, updated, "utf8");
	return updated;
}

async function maybePromptVapidSubject(configText) {
	if (!configText.includes(PLACEHOLDER_EMAIL) || !process.stdin.isTTY) {
		return configText;
	}
	const rl = readline.createInterface({input: process.stdin, output: process.stdout});
	try {
		const answer = (
			await rl.question("Optional email for Web Push VAPID contact (press Enter to skip): ")
		).trim();
		if (!answer) return configText;
		const formatted = answer.startsWith("mailto:") ? answer : `mailto:${answer}`;
		const updated = configText.replace(PLACEHOLDER_EMAIL, formatted);
		fs.writeFileSync(wranglerConfigPath, updated, "utf8");
		return updated;
	} finally {
		rl.close();
	}
}

function getExistingSecretNames() {
	const raw = runWrangler(["secret", "list", "--format", "json"], {allowFail: true});
	if (!raw) return new Set();
	try {
		const startIdx = raw.indexOf("[");
		if (startIdx === -1) return new Set();
		const list = JSON.parse(raw.slice(startIdx));
		if (!Array.isArray(list)) return new Set();
		return new Set(list.map((entry) => entry?.name).filter((name) => typeof name === "string"));
	} catch {
		return new Set();
	}
}

async function ensureSecrets() {
	const existing = ROTATE_SECRETS ? new Set() : getExistingSecretNames();
	const secretsToUpload = {};
	let generatedSyncToken = null;

	if (!existing.has("SYNC_TOKEN")) {
		generatedSyncToken = `tpp_${randomBytes(24).toString("base64url")}`;
		secretsToUpload.SYNC_TOKEN = generatedSyncToken;
	}
	if (!existing.has("VAPID_PUBLIC_KEY") || !existing.has("VAPID_PRIVATE_KEY")) {
		const vapid = await generateVapidKeyPair();
		secretsToUpload.VAPID_PUBLIC_KEY = vapid.publicKey;
		secretsToUpload.VAPID_PRIVATE_KEY = vapid.privateKey;
	}
	if (!existing.has("FEED_ENCRYPTION_KEY")) {
		secretsToUpload.FEED_ENCRYPTION_KEY = randomBytes(32).toString("base64url");
	}

	const keys = Object.keys(secretsToUpload);
	if (keys.length === 0) {
		console.log("All Worker secrets already exist on Cloudflare (kept unchanged).");
		return null;
	}

	console.log(`Uploading encrypted Worker secrets (${keys.join(", ")})...`);
	runWrangler(["secret", "bulk"], {input: JSON.stringify(secretsToUpload)});
	return generatedSyncToken;
}

function extractWorkerUrl(deployOutput) {
	const match = /https:\/\/[a-z0-9.-]+\.workers\.dev/i.exec(deployOutput);
	return match ? match[0] : null;
}

async function main() {
	assertNodeVersion();
	assertWranglerInstalled();

	console.log("\n=== TechniOne Cloud — Free Cloudflare Setup ===\n");
	let configText = ensureWranglerConfig();

	if (!isLoggedIn()) {
		console.log("Opening browser to sign in to Cloudflare...");
		runWrangler(["login"], {inherit: true});
	} else {
		console.log("Cloudflare login verified.");
	}

	configText = ensureD1Database(configText);
	await maybePromptVapidSubject(configText);

	console.log("Applying D1 database migrations (0001-0006)...");
	runWrangler(["d1", "migrations", "apply", DB_BINDING, "--remote", "-y"], {inherit: true});

	console.log("Deploying Worker & PWA so secrets can be attached...");
	const initialDeploy = runWrangler(["deploy"]);
	const generatedSyncToken = await ensureSecrets();

	const finalDeployOutput = generatedSyncToken ? runWrangler(["deploy"]) : initialDeploy;
	const workerUrl = extractWorkerUrl(finalDeployOutput) ?? extractWorkerUrl(initialDeploy);

	console.log("\n=== Setup Complete! ===\n");
	if (workerUrl) {
		console.log(`Worker URL:  ${workerUrl}`);
	} else {
		console.log("Worker URL:  Check Cloudflare Dashboard -> Workers & Pages -> technion-plus-cloud");
	}
	if (generatedSyncToken) {
		console.log(`SYNC_TOKEN:  ${generatedSyncToken}`);
		console.log("\n(Save this token — it is only printed once and stored encrypted in Cloudflare.)");
	} else {
		console.log("SYNC_TOKEN:  (unchanged existing secret on Cloudflare)");
	}
	console.log("\nNext steps:");
	console.log("  1. Open TechniOne in Chrome -> Settings -> TechniOne Cloud");
	console.log("  2. Turn on 'הפעל סנכרון עם TechniOne Cloud'");
	console.log("  3. Paste the Worker URL and SYNC_TOKEN above");
	console.log("  4. Click Save -> Test Connection -> Sync Now");
	console.log("  5. Click 'קוד QR לנייד' to pair your phone PWA\n");
}

main().catch((err) => {
	console.error(`\nSetup failed: ${err instanceof Error ? err.message : String(err)}`);
	process.exit(1);
});
