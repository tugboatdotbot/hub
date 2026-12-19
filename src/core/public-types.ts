// The model proposes search terms. Only a catalog adapter constructs a URL
// or identifies a resource, and only a PC owner may save a subscription.
export type PublicJSON = (url:string) => Promise<unknown>;
export type PublicQuery = {
  topic:string; place:string; metric:string; direction:"high"|"low"|"next";
};
export type PublicSource = {
  family:string; id:string; title:string; publisher:string; url:string;
  params:Record<string,string>;
};
export type PublicReading = {
  lines:{name:string;value:string}[];
  // Source observation (or publication) time if supplied. Never the fetch time.
  observedAt?:number;
  // A prediction or other time-sensitive value must disappear at this time.
  expiresAt?:number;
};
export type PublicAdapter = {
  family:string;
  hosts:string[];
  find:(query:PublicQuery, get:PublicJSON, now:number)=>Promise<PublicSource[]>;
  valid:(source:PublicSource)=>boolean;
  read:(source:PublicSource, get:PublicJSON, now:number)=>Promise<PublicReading>;
};
