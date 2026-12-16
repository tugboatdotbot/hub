import {createInterface} from "node:readline";
import {moveMenu} from "./transfer.mjs";

const action=process.argv[2];
if(!["import","export"].includes(action))throw Error("Choose import or export.");
const prompt=createInterface({input:process.stdin});
const lines=prompt[Symbol.asyncIterator]();
try{
  await moveMenu(action==="export"?"5":"6",async question=>{
    process.stdout.write(question);
    return (await lines.next()).value;
  });
}catch(error){
  console.error("Transfer stopped. "+error.message);
  process.exitCode=1;
}finally{prompt.close();}
