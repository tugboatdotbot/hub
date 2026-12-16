// Create metadata offline for an already signed Windows Setup. No upload.
import { createHash, createPublicKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { checkRelease, validateChannel } from "../../tools/update.mjs";

const [policy,installer,address,out]=process.argv.slice(2);
if(!out||!process.env.HUB_RELEASE_KEY_FILE)
  throw Error("Supply the channel file, signed installer, HTTPS package address, output and HUB_RELEASE_KEY_FILE.");
const config=validateChannel(JSON.parse(readFileSync(policy,"utf8")));
const {version}=JSON.parse(readFileSync(new URL("../../src/version.json",import.meta.url),"utf8"));
if(basename(installer)!=="Tugboat-Hub-"+version+"-Setup.exe")throw Error("Wrong installer version.");
const bytes=readFileSync(installer);
const payload=JSON.stringify({
  product:config.product,channel:config.channel,version,url:address,bytes:bytes.length,
  sha256:createHash("sha256").update(bytes).digest("hex"),expires:Date.now()+30*86400000,
});
const signature=sign(createPublicKey(config.publicKey).asymmetricKeyType==="ec"?"sha256":null,Buffer.from(payload),readFileSync(process.env.HUB_RELEASE_KEY_FILE)).toString("base64");
const envelope={payload,signature};
checkRelease(config,envelope,"0.0.0");
writeFileSync(out,JSON.stringify(envelope)+"\n",{flag:"wx"});
