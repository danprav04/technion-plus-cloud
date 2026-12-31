export const MS_LOGIN_ORIGIN = "https://login.microsoftonline.com/*";
export const CURLBUS_ORIGIN = "https://curlbus.app/*";
export const MS_LOGIN_SCRIPT_ID = "t1-microsoft-login";

export async function hasOptionalOrigin(origin: string): Promise<boolean> {
	try {
		return await chrome.permissions.contains({origins: [origin]});
	} catch {
		return false;
	}
}

export async function requestOptionalOrigin(origin: string): Promise<boolean> {
	try {
		return await chrome.permissions.request({origins: [origin]});
	} catch {
		return false;
	}
}

export async function removeOptionalOrigin(origin: string): Promise<boolean> {
	try {
		return await chrome.permissions.remove({origins: [origin]});
	} catch {
		return false;
	}
}

/**
 * Register or unregister the Microsoft SSO auto-login content script based on
 * both the user's auto-login settings and the granted optional host permission.
 */
export async function syncMicrosoftLoginScript(): Promise<void> {
	try {
		const [hasPerm, st, existing] = await Promise.all([
			hasOptionalOrigin(MS_LOGIN_ORIGIN),
			chrome.storage.local.get({
				quick_login: true,
				enable_login: false,
				external_enable: false,
			}) as Promise<{quick_login?: boolean; enable_login?: boolean; external_enable?: boolean}>,
			chrome.scripting.getRegisteredContentScripts({ids: [MS_LOGIN_SCRIPT_ID]}).catch(() => []),
		]);

		const shouldRegister = Boolean(hasPerm && st.quick_login && st.enable_login && !st.external_enable);
		const isRegistered = existing.some((script) => script.id === MS_LOGIN_SCRIPT_ID);

		if (shouldRegister) {
			const scriptDef: chrome.scripting.RegisteredContentScript = {
				id: MS_LOGIN_SCRIPT_ID,
				js: ["js/login_script.js"],
				matches: [MS_LOGIN_ORIGIN],
				runAt: "document_end",
				persistAcrossSessions: true,
			};
			if (isRegistered) {
				await chrome.scripting.updateContentScripts([scriptDef]);
			} else {
				await chrome.scripting.registerContentScripts([scriptDef]);
			}
		} else if (isRegistered) {
			await chrome.scripting.unregisterContentScripts({ids: [MS_LOGIN_SCRIPT_ID]});
		}
	} catch (err) {
		console.warn("TechniOne: failed syncing Microsoft login script registration", err);
	}
}
