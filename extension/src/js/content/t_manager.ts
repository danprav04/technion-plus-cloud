if (
	(document.getElementById("Zehut") && !document.getElementById("Err_texT")) ||
	(window.location.hostname === "passwordreset.microsoftonline.com" &&
		window.location.href.endsWith("technion.ac.il"))
) {
	void chrome.runtime.sendMessage({
		mess_t: "loud_notification",
		message: "במקרה של שינוי סיסמה, יש לעדכן את פרטי ההתחברות בהגדרות TechniOne.",
	});
}
