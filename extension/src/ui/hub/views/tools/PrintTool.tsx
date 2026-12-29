import {useState} from "preact/hooks";
import {buildMailComposeUrl, PRINT_OPTIONS} from "../../../../js/core/links.js";
import {decodeLegacyId, useStorage} from "../../../../js/core/storage.js";
import {Icon} from "../../../components/Icons";

export function PrintTool() {
	const [st] = useStorage(["uidn_arr", "email_preference", "username", "email_server"]);
	const [slides, setSlides] = useState<1 | 2 | 4>(1);
	const userId = decodeLegacyId(st.uidn_arr);
	const options = PRINT_OPTIONS.filter((o) => o.slides === slides);

	return (
		<div class="settings-stack">
			{!userId && (
				<div class="banner banner-warn">
					<span>טרם הוזן מספר זהות בהגדרות — יש להזין אותו בנושא המייל לפני השליחה.</span>
				</div>
			)}
			<div class="tabs" role="tablist">
				{([1, 2, 4] as const).map((n) => (
					<button
						key={n}
						type="button"
						class={`tab-btn${slides === n ? " active" : ""}`}
						onClick={() => setSlides(n)}
					>
						{n === 1 ? "שקופית אחת" : n === 2 ? "2 שקופיות" : "4 שקופיות"}
					</button>
				))}
			</div>
			<div class="cards-grid">
				{options.map((opt) => {
					const url = buildMailComposeUrl(
						st.email_preference,
						`print.${opt.id}@campus.technion.ac.il`,
						userId || "הקלד מספר זהות כאן",
						st.username,
						st.email_server
					);
					return (
						<a key={opt.id} class="link-card" href={url} target="_blank" rel="noopener noreferrer">
							<span class="link-card-icon">
								<Icon name="printer" size={16} />
							</span>
							<div>
								<div class="link-card-title">{opt.label}</div>
								<div class="link-card-desc">{opt.description}</div>
							</div>
						</a>
					);
				})}
			</div>
		</div>
	);
}
