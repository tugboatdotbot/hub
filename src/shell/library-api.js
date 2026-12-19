// The catalog is a settings screen. Use the existing Meadow PIN ceremony.
import { callWithPin } from "/shell/pinpad.js";
async function call(method, params = {}) {
  const unlock = method === "lock.unlock";
  const headers = { "Content-Type": "application/json" };
  if (!window.MEADOW_PHONE) headers["X-Meadow-Token"] = window.MEADOW_TOKEN;
  const res = await fetch(unlock ? "/api/call" : "/api/library", {
    method: "POST",
    headers,
    body: JSON.stringify(unlock ? { caller: "shell", method, params } : { action: method, params }),
    signal: AbortSignal.timeout(method === "publicSearch" ? 105000 : params.via === "chatgpt" ? 95000 : 55000),
  });
  const data = await res.json();
  if (!data.ok) throw Object.assign(new Error(data.error || "Meadow didn’t answer."), { code: data.code });
  return data.result;
}
export function request(action, params = {}) {
  return callWithPin(call, action, params);
}
