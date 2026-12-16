// Settings from a phone on the home Wi-Fi. The wall shows an address and a six-digit code; a phone that
// enters the code gets a long random key in a cookie and can change settings from then on. Being in
// the kitchen is the permission, as with pairing a TV. A paired browser may also show the wall.

import { createHash, randomBytes, randomInt } from "node:crypto";
import { createSocket } from "node:dgram";
import { hostname, networkInterfaces, platform } from "node:os";
import { getKV, setKV, type DB } from "./db.ts";

/** `person`: whose phone it is: a person's id, null for a shared one, missing until it has said. */
type Device = { identity?: string; id?: string; hash: string; pairedAt: number; person?: string | null; seenAt?: number };
/** A paired phone, as the rest of the brain sees it. `seenAt`: when it last asked for anything (to the nearest ten minutes). */
export type Paired = { id: string; pairedAt: number; person?: string | null; seenAt?: number };
export const MAX_DEVICES = 12;
const SEEN_EVERY_MS = 10 * 60_000; // "last seen" is written at most this often
const MAX_FAILURES = 5;
const LOCK_MS = 60_000; // the first lock; each lock after it is twice as long
const MAX_LOCK_MS = 60 * 60_000;
const FORGET_MS = 24 * 3600_000; // a day without wrong codes starts the doubling over

const hash = (key: string) => createHash("sha256").update(key).digest("hex");
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
const URLS_KEPT_MS = 10_000; // how long the network addresses are remembered (they change only when the box moves)

export class Pairing {
  db: DB;
  port: number;
  code = newCode();
  generation = 0; // lets a PIN-protected screen retire a used code without sending the digits
  /** The address this device uses for the home network's way out; phones on the same Wi-Fi can reach it. */
  primary = "";
  private failures = 0;
  private lockedUntil = 0;
  private locks = 0; // locks in a row, without a right code in between
  private lastFailure = 0;

  identity?: import("./private-link.ts").Identity;
  expires=0;
  invite(t=Date.now()){
    if(!this.identity)return {};
    this.renew();
    this.expires=t+90000;
    return {pin:this.identity.pin,local:this.identity.local,expires:this.expires};
  }

  constructor(db: DB, port: number, identity?: import("./private-link.ts").Identity) {
    this.identity=identity;
    this.db = db;
    this.port = port;
  }

  /**
   * Find the address the system would use to reach the internet. A UDP "connect" picks a route without
   * sending anything. This skips virtual adapters (VirtualBox, Hyper-V, WSL, VPNs) that a phone can't reach.
   */
  findPrimary(): Promise<string> {
    return new Promise((ok) => {
      const sock = createSocket("udp4");
      const done = (ip: string) => { try { sock.close(); } catch { /* already closed */ } this.primary = ip; ok(this.primary); };
      sock.once("error", () => done(""));
      try {
        sock.connect(53, "1.1.1.1", () => done(sock.address().address));
      } catch {
        done("");
      }
    });
  }

  /**
   * Where a phone can reach Meadow: its name on the network first (Linux box), then its addresses. Remembered for a
   * few seconds: asking the system for its adapters takes about 10 ms on a Windows PC, and every state the brain
   * sends asks twice, so every tap waited on it.
   */
  urls(t = Date.now()): string[] {
    if (this.known && t - this.known.at < URLS_KEPT_MS && this.known.primary === this.primary) return [...this.known.urls];
    const urls = this.findUrls();
    this.known = { at: t, primary: this.primary, urls };
    return [...urls];
  }
  private known: { at: number; primary: string; urls: string[] } | null = null;

  private findUrls(): string[] {
    const out: string[] = [];
    const label = hostname().split(".")[0].toLowerCase();
    const name = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ? `http://${label}.local:${this.port}` : "";
    if (name && platform() === "linux") out.push(name);
    const others: string[] = [];
    let interfaces: ReturnType<typeof networkInterfaces>;
    // Android can allow ordinary sockets while denying interface enumeration.
    try { interfaces = networkInterfaces(); } catch { interfaces = {}; }
    for (const list of Object.values(interfaces)) {
      for (const a of list ?? []) {
        if (a.family !== "IPv4" || a.internal || a.address === this.primary) continue;
        if (/^(169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a.address)) continue; // link-local, VPN (100.64/10)
        others.push(a.address);
      }
    }
    for (const ip of [this.primary, ...others].filter(Boolean)) out.push(`http://${ip}:${this.port}`);
    if (name && platform() === "win32" && out.length) out.push(name); // selectable fallback, never assume mDNS
    return this.identity?out.map(url=>url.replace("http:","https:")):out;
  }

  /**
   * The code if it matches; a new key for the phone. Five wrong codes lock pairing for a minute and change the code;
   * the next five lock it for two minutes, then four, and so on up to an hour. Someone guessing non-stop then gets
   * about 120 tries a day at a one-in-a-million code: about 20 years on average, rather than a few months.
   */
  pair(code: unknown, t = Date.now()): { key: string; device: string } | { error: string } {
    if (t < this.lockedUntil) {
      const min = Math.ceil((this.lockedUntil - t) / 60_000);
      return { error: `Too many wrong codes. Wait ${min === 1 ? "a minute" : `${min} minutes`} and try again.` };
    }
    if(this.identity && t>=this.expires)return {error:"Invitation expired. Open Access → Link a screen on your home computer."};
    if (typeof code !== "string" || code.replace(/\s/g, "") !== this.code) {
      if (t - this.lastFailure > FORGET_MS) this.locks = 0;
      this.lastFailure = t;
      if (++this.failures >= MAX_FAILURES) {
        this.failures = 0;
        this.lockedUntil = t + Math.min(MAX_LOCK_MS, LOCK_MS * 2 ** this.locks);
        this.locks++;
        this.renew(); // the guesses so far tell nothing about the next code
      }
      return { error: "That code doesn't match the one on the wall." };
    }
    this.failures = 0;
    this.locks = 0;
    this.renew(); // each code works once
    const have = getKV<Device[]>(this.db, "phone.devices", []);
    // Full: say so and say where to make room. A paired phone is never dropped to let another in.
    if (have.length >= MAX_DEVICES && this.identity) return {error:"This home has reached its device limit. Open More → Access and remove an unused device."};
    if (have.length >= MAX_DEVICES) return { error: `${MAX_DEVICES} phones are connected already, the most Meadow keeps. Remove one first: open Settings on a connected phone, look under Phones, then scan the wall's code again.` };
    const key = randomBytes(24).toString("base64url");
    const device = randomBytes(6).toString("hex");
    setKV(this.db, "phone.devices", [{ id: device, identity:this.identity?.pin, hash: hash(key), pairedAt: t, seenAt: t }, ...have]);
    return { key, device };
  }

  /** A new code now: one seen on the wall before the grown-ups' PIN was set, changed or removed must not work after. */
  renew(): void {
    this.expires=0;
    this.code = newCode();
    this.generation++;
  }

  knows(key: string | undefined): boolean {
    if (!key) return false;
    const h = hash(key);
    return getKV<Device[]>(this.db, "phone.devices", []).some((d) => d.hash === h && d.identity===this.identity?.pin);
  }

  /**
   * The paired phone this key belongs to, with whose it is. (A phone paired before v0.1 has no id; part of its
   * scrambled key stands in.) Asking is being seen: Settings shows when each phone was last here.
   */
  device(key: string | undefined, t = Date.now()): Paired | null {
    if (!key) return null;
    const h = hash(key);
    const all = getKV<Device[]>(this.db, "phone.devices", []);
    const d = all.find((x) => x.hash === h && x.identity===this.identity?.pin);
    if (!d) return null;
    if (t - (d.seenAt ?? 0) > SEEN_EVERY_MS) { d.seenAt = t; setKV(this.db, "phone.devices", all); }
    return { id: d.id ?? d.hash.slice(0, 12), pairedAt: d.pairedAt, person: d.person, seenAt: d.seenAt };
  }

  /** Saved permissions may belong to the original phone link or a prior home
   * identity. Keep those records removable, but never grant them new access. */
  currentIds(): Set<string> {
    return new Set(getKV<Device[]>(this.db,"phone.devices",[])
      .filter(d=>d.identity===this.identity?.pin).map(d=>d.id??d.hash.slice(0,12)));
  }

  /** Every paired phone, newest first (never its key). */
  devices(): Paired[] {
    return getKV<Device[]>(this.db, "phone.devices", []).map((d) => ({ id: d.id ?? d.hash.slice(0, 12), pairedAt: d.pairedAt, person: d.person, seenAt: d.seenAt }));
  }

  /** Unpair a phone: its key opens nothing from now on. False if no such phone is paired. */
  remove(device: string): boolean {
    const all = getKV<Device[]>(this.db, "phone.devices", []);
    const rest = all.filter((x) => (x.id ?? x.hash.slice(0, 12)) !== device);
    if (rest.length === all.length) return false;
    setKV(this.db, "phone.devices", rest);
    return true;
  }

  /** A phone says whose it is: a person's id, or null for "It's shared". Kept with the pairing. */
  setPerson(device: string, person: string | null): Paired {
    const all = getKV<Device[]>(this.db, "phone.devices", []);
    const d = all.find((x) => (x.id ?? x.hash.slice(0, 12)) === device);
    if (!d) throw new Error("That phone isn't paired.");
    d.person = person;
    setKV(this.db, "phone.devices", all);
    return { id: device, pairedAt: d.pairedAt, person };
  }
}
