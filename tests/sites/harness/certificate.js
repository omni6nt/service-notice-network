// Makes a short-lived self-signed certificate, so the tests can use real HTTPS origins
// without openssl and without a private key in the repository. The key exists only in memory.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const size = [];
  for (let n = body.length; n > 0; n >>= 8) size.unshift(n & 0xff);
  const length = body.length < 128 ? [body.length] : [0x80 | size.length, ...size];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
const seq = (...parts) => der(0x30, ...parts);
const utc = (date) => der(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));

export function makeCertificate() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ecdsaSha256 = seq(der(0x06, Buffer.from("2a8648ce3d040302", "hex")));
  const commonName = der(0x06, Buffer.from("550403", "hex"));
  const name = seq(der(0x31, seq(commonName, der(0x0c, Buffer.from("service-notice tests")))));
  const day = 86_400_000;
  const spki = publicKey.export({ type: "spki", format: "der" });
  const body = seq(
    der(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    ecdsaSha256,
    name,
    seq(utc(new Date(Date.now() - day)), utc(new Date(Date.now() + day))),
    name,
    spki,
  );
  const signature = sign("sha256", body, privateKey);
  const certificate = seq(body, ecdsaSha256, der(0x03, Buffer.from([0]), signature));
  const base64 = certificate.toString("base64").replace(/.{64}/g, "$&\n");
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${base64}\n-----END CERTIFICATE-----\n`,
    // Lets Chrome accept this one key without turning its other checks off.
    fingerprint: createHash("sha256").update(spki).digest("base64"),
    key: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}
