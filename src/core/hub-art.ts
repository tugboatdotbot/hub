// Both the packager and the linked screen serve this exact build of the
// small painting. Never expose an art directory or an older build by glob.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function paintingFiles(dir:string) {
  const html=readFileSync(join(dir,"meadow2.html"),"utf8");
  const js=html.match(/src="\.\/(assets\/meadow2-[\w-]+\.js)"/)?.[1];
  if(!js)throw Error("Run node tools/prepare-tablet.mjs first.");
  const files=["meadow2.html",js,"jacaranda_tree/jacaranda_tree_2k.gltf","jacaranda_tree/jacaranda_tree.bin"];
  for(const map of ["diff","nor_gl","arm"]){
    files.push("leafy_grass/textures/leafy_grass_"+map+"_2k.jpg");
    for(const part of ["branches","trunk","leaves"]){
      files.push("jacaranda_tree/textures/jacaranda_tree_"+part+"_"+map+"_2k.jpg");
    }
  }
  return files;
}
