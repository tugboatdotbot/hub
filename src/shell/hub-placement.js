// Describe the compact card only. The home decides which installed edition
// is visible on each screen, and the pin action lives on that edition.
const conditions={
  rain:"At least a 50% chance of rain",
  sunset:"From 45 minutes before sunset to 15 minutes after",
  storm:"During a geomagnetic storm between 6 PM and 6 AM"
};
export const repeatDays=days=>days?.length&&days.length<7?
  days.map(d=>["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d]).join(", "):"Every day";
export function displayTime(time){
  const [hour,minute]=time.split(":");
  return (Number(hour)%12||12)+":"+minute+(Number(hour)<12?" AM":" PM");
}
export const pinHint="Choose “Pin on this screen” in Widgets to keep it on the painting.";
export function placement({tool,when,feeds=[]},config){
  if(!["check","count","brief"].includes(tool)||!feeds.every(f=>["weather","daylight","space"].includes(f)))return null;
  const {days,time}=config;
  if(when==="daily"){
    if(!time)return {label:"Choose a time",detail:"Set the reminder time before installing."};
    const until=tool==="check"?"when you finish or at midnight":"at midnight";
    return {
      label:repeatDays(days)+" at "+displayTime(time),
      detail:"Shows on the painting for up to an hour. Clears "+until+"."+(tool==="brief"?" Requires current readings.":"")
    };
  }
  if(when==="manual")return {label:"Open anytime",detail:pinHint};
  if(!Object.hasOwn(conditions,when))return null;
  return {label:conditions[when],detail:"Shows on the painting when the readings match."};
}
