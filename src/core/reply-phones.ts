// The English lexicon uses space-delimited Kokoro phonemes. Keep entry
// boundaries so a long reply never indexes beyond the model's style table.
export function pronunciation(tokens:string, dictionary:string) {
  const ids=new Map<string,number>();
  for(const line of tokens.trimEnd().split(/\r?\n/)){
    const at=line.lastIndexOf(" "); // a space itself is a token
    ids.set(line.slice(0,at),Number(line.slice(at+1)));
  }
  const lexicon=new Map<string,string>();
  for(const entry of dictionary.matchAll(/^(\S+) +(.+)$/gm))lexicon.set(entry[1],entry[2].trim());
  function id(phone:string){
    const n=ids.get(phone);
    if(!Number.isSafeInteger(n)||!n)throw Error("Unknown voice token.");
    return n;
  }
  function wordPhones(word:string){
    const entry=lexicon.get(word);
    if(entry)return entry.split(" ").filter(Boolean).map(id);
    // Spell unfamiliar items instead of omitting them from a confirmation.
    return [...word.replaceAll("'","")].flatMap(letter=>{
      const part=lexicon.get(letter);
      if(!part)throw Error("Unsupported pronunciation.");
      return part.split(" ").filter(Boolean).map(id);
    });
  }
  return (text:string)=>{
    const chunks:number[][]=[];
    let chunk:number[]=[],spoken=false;
    const words=text.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
      .replace(/&/g," and ").replace(/\+/g," plus ").replace(/[’‘]/g,"'")
      .match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*|[.!?,;:]/gu)??[];
    for(const word of words){
      if(/^[.!?,;:]$/.test(word)){
        if(chunk.length&&spoken){chunk.push(id(word));spoken=false;}
        continue;
      }
      const phones=wordPhones(word);
      if(phones.length>480)throw Error("Word too long for voice.");
      if(chunk.length+1+phones.length>480){chunks.push(chunk);chunk=[];}
      if(chunk.length)chunk.push(id(" "));
      chunk.push(...phones);
      spoken=true;
    }
    if(chunk.length)chunks.push(chunk);
    if(!chunks.length||chunks.length>3)throw Error("No usable voice phrase.");
    return chunks;
  };
}
