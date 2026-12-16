import {generateKeyPairSync} from "node:crypto";
import {execFileSync} from "node:child_process";
import {join} from "node:path";
import {signEntry} from "../../github/channel.mjs";

const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
const entry=signEntry(privateKey,"android","0.2.0-preview.32",Buffer.from("abc"));
execFileSync(join(process.env.JAVA_HOME,"bin","java"),["-cp","tests","ReleaseCheckTest",
  publicKey.export({format:"der",type:"spki"}).toString("base64"),Buffer.from(entry.payload).toString("base64"),entry.signature],{stdio:"inherit"});
