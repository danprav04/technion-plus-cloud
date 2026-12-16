import {webcrypto} from "node:crypto";

export async function generateVapidKeyPair() {
	const keyPair = await webcrypto.subtle.generateKey(
		{
			name: "ECDSA",
			namedCurve: "P-256",
		},
		true,
		["sign", "verify"]
	);

	const rawPublic = new Uint8Array(await webcrypto.subtle.exportKey("raw", keyPair.publicKey));
	const jwkPrivate = await webcrypto.subtle.exportKey("jwk", keyPair.privateKey);

	return {
		publicKey: Buffer.from(rawPublic).toString("base64url"),
		privateKey: jwkPrivate.d,
	};
}

const isCli = process.argv[1]?.endsWith("gen-vapid.mjs");
if (isCli) {
	const {publicKey, privateKey} = await generateVapidKeyPair();
	console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
	console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
}
