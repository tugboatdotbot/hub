// Ephemeral channel for a disposable emulator. No publisher keys or live URLs
// are contacted. Only the test instrumentation supplies the signed responses.
import {generateKeyPairSync} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {channelConfig,channelOf,signEntry,writeJson} from "../../github/channel.mjs";
const [keys,dir,apk]=process.argv.slice(2);
const {version}=JSON.parse(readFileSync(new URL("../../../src/version.json",import.meta.url),"utf8"));
if(!apk){
  const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  writeFileSync(join(keys,"fixture.key"),privateKey.export({type:"pkcs8",format:"pem"}),{flag:"wx",mode:0o600});
  writeJson(join(dir,"android.json"),channelConfig(publicKey.export({format:"pem",type:"spki"}).toString(),channelOf(version),"android"));
}else{
  const bytes=readFileSync(apk);
  writeJson(join(dir,"assets/channel.json"),signEntry(readFileSync(join(keys,"fixture.key")),"android",version,bytes));
  writeFileSync(join(dir,"assets/update.bin"),bytes,{flag:"wx"});
}
