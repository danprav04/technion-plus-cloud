export function BrandMark({size = 24}: {size?: number}) {
	return (
		<span class="brand-mark">
			<img src="../icons/technione/icon.svg" alt="" width={size} height={size} />
			<span class="brand-wordmark">
				Techni<span class="brand-one">One</span>
			</span>
		</span>
	);
}
