// Classify server results, never the words in a translated reply. This
// metadata is not part of an Ask response, its history or a model prompt.
import {Refusal} from "./refusal.ts";
import {eligibleWords} from "./ask-intent.ts";

type Reason="clarify"|"declined"|"invalid"|"appointment"|"shopping"|"unknown"|"unavailable";
type Outcome={kind:string,reason?:Reason};
const outcomes=new WeakMap<object,Outcome>();
export function identified<T extends object>(result:T,kind:string,reason?:Reason):T{
  outcomes.set(result,{kind,reason});
  return result;
}

export function interpreted<T extends {kind:string}>(result:T,kind:string){
  if(result.kind==="review"&&"needsEdit" in result&&result.needsEdit===true){
    switch(kind){
      case "decline":return identified(result,kind,"declined");
      case "appointment":return identified(result,kind,"appointment");
      case "grocery":return identified(result,kind,"shopping");
      default:return identified(result,kind,"clarify");
    }
  }
  return identified(result,kind);
}

function classify(action:string,result:unknown,error?:unknown):Outcome|undefined{
  // Refused access, interrupted calls, storage errors and ignored follow-ups
  // have no reportable answer. Unknown typed commands do have one.
  if(error)return error instanceof Refusal&&error.code==="unrecognized"&&action==="command"?
    {kind:"",reason:"unknown"}:undefined;
  if(!result||typeof result!=="object"||!("kind" in result)||typeof result.kind!=="string"||
     result.kind==="ignored")return;
  if(action==="interpretAsk")return outcomes.get(result);
  if(result.kind==="review"){
    if("suggestion" in result&&result.suggestion)return {kind:"grocery",reason:"shopping"};
    if("needsEdit" in result&&result.needsEdit===true)return {kind:"",reason:"unknown"};
    // A named timer, task or note needs normal review, not an error row.
    if(!("draft" in result))return;
  }
  return {kind:result.kind};
}

export function turnObservation(action:string,p:Record<string,unknown>,result:unknown,error?:unknown){
  // No arbitrary form input, dictated notes, PINs, report text, draft
  // details or read-back. Commit uses the original interpretation's ID.
  const mode=action==="command"?"typed":action==="voiceShortcut"?"speech":
    action==="conversation"?"conversation":action==="followUp"?"follow":
    action==="interpretAsk"?p.mode??"typed":undefined;
  if(typeof mode!=="string"||!eligibleWords(p.text))return;
  const outcome=classify(action,result,error);
  if(!outcome)return;
  return {...outcome,mode,text:p.text,requestId:typeof p.requestId==="string"?p.requestId:undefined};
}
