(async function () {
	const reverse = (s: string) => s.split("").reverse().join("");
	const xor = (a: string, b: string) =>
		a
			.split("")
			.map((_, i) => String.fromCharCode(a.charCodeAt(i) ^ b.charCodeAt(i)))
			.join("");

	function appendHidden(form: HTMLFormElement, name: string, value: string): void {
		form.append(Object.assign(document.createElement("input"), {name, value, type: "hidden"}));
	}

	function handleStudents(): void {
		document.querySelector<HTMLAnchorElement>(".btn.btn-secondary.btn-block")?.click();
	}

	function handleMicrosoft(data: ExtendedStorageData): void {
		const trySubmit = () => {
			const form = document.forms.namedItem("f1");
			const nextBtn = document.getElementById("idSIButton9");
			if (
				form &&
				!document.getElementById("passwordError") &&
				(location.pathname.includes("/oauth2/authorize") ||
					location.pathname.includes("/saml2") ||
					location.pathname.includes("/oauth2/v2.0/authorize")) &&
				document.getElementById("displayName")?.textContent?.includes("technion.ac.il")
			) {
				const selectAccount = location.href.includes("select_account");
				const hasLoginHint = location.href.includes("login_hint");
				if (!form["passwd"] && !selectAccount && !hasLoginHint && document.getElementById("tilesHolder")) {
					return;
				}
				if (!selectAccount && hasLoginHint) {
					if (!form["passwd"]) return;
					document.title = "TechniOne — חיבור אוטומטי";
					form["passwd"].value = data.password;
					form.submit();
				} else {
					document.title = "TechniOne — חיבור אוטומטי";
					const [base, query = ""] = location.href.split("?");
					const params = new URLSearchParams(query);
					params.delete("prompt");
					params.set("login_hint", `${data.username}@${data.email_server ? "campus." : ""}technion.ac.il`);
					location.href = `${base}?${params.toString()}`;
				}
			} else if (
				document.forms[0] &&
				nextBtn &&
				(location.href === "https://login.microsoftonline.com/f1502c4c-ee2e-411c-9715-c855f6753b84/login" ||
					location.pathname === "/kmsi")
			) {
				nextBtn.click();
			}
		};

		if (document.querySelector(".banner-logo")) {
			trySubmit();
		} else {
			new MutationObserver(trySubmit).observe(document.forms[0] ?? document.body, {
				childList: true,
				subtree: true,
			});
		}
	}

	function handleTechwww(data: ExtendedStorageData): void {
		const form = document.createElement("form");
		appendHidden(form, "username", data.username_ext);
		appendHidden(form, "password", data.password);
		appendHidden(form, "Current_language", "HEBREW");
		Object.assign(form, {
			action: "https://moodle.technion.ac.il/login/index.php",
			target: "_self",
			method: "post",
		});
		document.body.append(form);
		form.submit();
	}

	function handleMoodle(data: StorageData, host: string): void {
		if (!document.querySelector(".navbar") || !document.querySelector(".usermenu > .login")) return;
		if (data.external_enable) {
			location.href = "https://techwww.technion.ac.il/tech_ident/";
			return;
		}
		const num = host.match(/moodle(\d+)\.technion\.ac\.il/)?.[1] || "26";
		location.href = `https://moodle${num}.technion.ac.il/auth/oidc/`;
	}

	function handleCs(data: ExtendedStorageData): void {
		if (document.referrer.includes("grades.cs.technion.ac.il")) return;
		const form = document.querySelector("form");
		if (!form || form.querySelector(".red-text")) return;
		const user = document.getElementById("Username") as HTMLInputElement | null;
		const pass = document.getElementById("password") as HTMLInputElement | null;
		if (!user || !pass) return;
		user.value = data.username;
		pass.value = data.password;
		if (form.querySelectorAll(".white-button").length > 0) form.submit();
		else form.querySelector<HTMLButtonElement>(".submit-button")?.click();
	}

	function handleSap(data: ExtendedStorageData): void {
		if (
			document.getElementById("divChangeContent") ||
			(document.getElementById("certLogonForm") && !document.referrer.includes("portalex"))
		) {
			return;
		}
		const form = document.createElement("form");
		appendHidden(form, "j_username", data.username);
		appendHidden(form, "j_password", data.password);
		appendHidden(form, "_eventId_proceed", "המשך");
		Object.assign(form, {action: location.href, method: "post"});
		document.body.append(form);
		form.submit();
	}

	function handlePanopto(): void {
		if (document.getElementById("loginButton") && location.href.includes("Pages/Home.aspx")) {
			location.href = `${location.href.includes("?") ? "&" : "?"}instance=TechnionAuthentication`;
		}
		const btn = document.getElementById("PageContentPlaceholder_loginControl_externalLoginButton");
		if (btn) {
			const provider = document.getElementById("providerDropdown") as HTMLInputElement | null;
			if (provider) provider.value = "TechnionAuthentication";
			btn.click();
		}
	}

	function handleGrades(data: ExtendedStorageData): void {
		const alertText = document.getElementById("lblAlert")?.textContent?.trim();
		if (alertText) return;
		const user = document.getElementById("Usertxt") as HTMLInputElement | null;
		const pass = document.getElementById("Passwordtxt") as HTMLInputElement | null;
		const form = document.forms.namedItem("FormLogin") ?? document.forms[0];
		if (!user || !pass || !form) return;
		user.value = data.username;
		pass.value = data.password;
		const eventTarget = document.getElementById("__EVENTTARGET") as HTMLInputElement | null;
		const eventArgument = document.getElementById("__EVENTARGUMENT") as HTMLInputElement | null;
		if (eventTarget && document.getElementById("btnSubmit")) {
			eventTarget.value = "btnSubmit";
			if (eventArgument) eventArgument.value = "";
		}
		form.submit();
	}

	if (chrome.extension.inIncognitoContext || location.protocol !== "https:") return;

	const raw = (await chrome.storage.local.get({
		username: "",
		email_server: true,
		phrase: "",
		term: "",
		maor_p: "",
		uidn_arr: ["", ""],
		quick_login: true,
		enable_login: false,
		external_enable: false,
	})) as StorageData;

	if (!raw.quick_login) return;

	const data: ExtendedStorageData = {
		...raw,
		password: reverse(xor(`${raw.term}${raw.phrase}`, raw.maor_p)),
		username_ext: reverse(xor(String(raw.uidn_arr?.[0] ?? ""), String(raw.uidn_arr?.[1] ?? ""))),
	};

	const host = location.hostname;
	if (data.enable_login && !data.external_enable) {
		if (/^moodle\d+\.technion\.ac\.il$/i.test(host)) handleMoodle(data, host);
		else if (host === "panoptotech.cloud.panopto.eu") handlePanopto();
		else if (host === "portalex.technion.ac.il") handleSap(data);
		else if (host === "grades.cs.technion.ac.il" || host === "webcourse.cs.technion.ac.il") handleCs(data);
		else if (host === "students.technion.ac.il") handleStudents();
		else if (host === "login.microsoftonline.com") handleMicrosoft(data);
		else if (host === "grades.technion.ac.il") handleGrades(data);
	} else if (data.external_enable) {
		if (/^moodle\d+\.technion\.ac\.il$/i.test(host)) handleMoodle(data, host);
		else if (host === "techwww.technion.ac.il") handleTechwww(data);
	}
})();
