import {registerHooks} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath, pathToFileURL} from "node:url";
import {dirname, resolve} from "node:path";

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (
			specifier.endsWith(".js") &&
			(specifier.startsWith("./") || specifier.startsWith("../")) &&
			context.parentURL?.startsWith("file:")
		) {
			const parentDir = dirname(fileURLToPath(context.parentURL));
			const tsCandidate = resolve(parentDir, specifier.replace(/\.js$/, ".ts"));
			if (existsSync(tsCandidate)) {
				return nextResolve(pathToFileURL(tsCandidate).href, context);
			}
		}
		return nextResolve(specifier, context);
	},
});
