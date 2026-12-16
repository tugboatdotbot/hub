// Run separately from a wall. No HTTP endpoint can approve a contribution.
import { Community, communityServer } from "../src/core/community.ts";
import { resolve } from "node:path";

const [job = "pending", id] = process.argv.slice(2);
const file = process.env.MEADOW_REVIEW_DB;
if (!file) throw Error("Set MEADOW_REVIEW_DB to a separate file for the community service.");
const c = new Community(resolve(file));
if (job === "serve") {
  const port = Number(process.env.MEADOW_REVIEW_PORT || 8787);
  const server = communityServer(c, process.env.MEADOW_SUBMISSION_KEY || "");
  server.listen(port, "127.0.0.1", () => console.log("Review service on http://127.0.0.1:" + server.address().port));
  const close = () => server.close(() => c.close());
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
} else {
  try {
    if (job === "pending") console.log(JSON.stringify(c.pending(), null, 2));
    else if (job === "show") console.log(JSON.stringify(c.detail(id), null, 2));
    else if (job === "revise") console.log(JSON.stringify(c.revise(id, process.argv.slice(4))));
    else if (["approve", "reject"].includes(job)) console.log(c.review(id, job === "approve" ? "approved" : "rejected"));
    else throw Error("Use serve, pending, show ID, revise ID STEP..., approve ID or reject ID.");
  } finally {
    c.close();
  }
}
