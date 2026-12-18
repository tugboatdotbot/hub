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
  // Some ordinary plurals are missing even when the noun is in the pack.
  // Use the final sound, not the last letter, to say the ending. Always
  // prefer an exact entry (e.g. irregular forms) over a derived one.
  function regularEnding(word:string){
    if(word.length<4||!word.endsWith("s"))return;
    const base=word.endsWith("'s")?word.slice(0,-2):word.slice(0,-1);
    const stem=lexicon.get(base)
      ??(word.endsWith("ies")?lexicon.get(word.slice(0,-3)+"y"):undefined)
      ??(/(?:s|x|z|ch|sh|o)es$/.test(word)?lexicon.get(word.slice(0,-2)):undefined);
    if(!stem)return;
    if(/(?:^| )[szʃʒʧʤ]$/.test(stem))return stem+" ᵻ z";
    return stem+(/(?:^| )[ptkfθ]$/.test(stem)?" s":" z");
  }
  function wordPhones(word:string,next?:string){
    // Use the unstressed forms in running speech. Leave initials and
    // times such as "a m" alone. Vowel sounds keep the full "the".
    if(next&&next.length>1&&ids.has("ə")){
      if(word==="a")return [id("ə")];
      if(word==="the"||word==="to"){
        const after=lexicon.get(next)??regularEnding(next);
        if(after&&/^[pbtdkfvszhwljmnɡɹʧʤʃʒθð](?: |$)/.test(after))return [id(word==="the"?"ð":"t"),id("ə")];
      }
    }
    const entry=lexicon.get(word)??regularEnding(word);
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
    for(const [index,word] of words.entries()){
      if(/^[.!?,;:]$/.test(word)){
        if(chunk.length&&spoken){chunk.push(id(word));spoken=false;}
        continue;
      }
      const phones=wordPhones(word,words[index+1]);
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
