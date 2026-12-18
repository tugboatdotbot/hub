import type {Wall} from "./wall.ts";
import type {Asker} from "./lock.ts";
import {observeFeedback} from "./feedback.ts";
import {turnObservation} from "./ask-outcome.ts";

// The HTTP wall, paired kitchen and standalone tablet use exactly the
// same classifier. An optional log must never change a household result.
export function turnFeedback(wall:Wall,from:Asker,action:string,params:Record<string,unknown>,result:unknown,error?:unknown){
  try{
    const turn=turnObservation(action,params,result,error);
    if(turn)return observeFeedback(wall,from,turn);
  }catch{/* Return the original answer even if the feedback store fails. */}
}
