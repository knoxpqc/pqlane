// Hide or show a hall-of-fame entry (offensive names, spam). Usage, on the server:
//   DATA_DIR=... node api/passengers-admin.mjs list | hide <number> | show <number>
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
const dir = process.env.DATA_DIR ?? new URL("../data", import.meta.url).pathname;
const db = new DatabaseSync(join(dir, "pqlane.db"));
const [cmd, arg] = process.argv.slice(2);
if (cmd === "list") for (const p of db.prepare("SELECT number, name, address, hidden, datetime(verified_at, 'unixepoch') v FROM passengers ORDER BY number").all())
  console.log(`#${p.number}\t${p.hidden ? "HIDDEN\t" : ""}${p.name || "-"}\t${p.address}\t${p.v} UTC`);
else if ((cmd === "hide" || cmd === "show") && /^\d+$/.test(arg ?? "")) {
  const r = db.prepare("UPDATE passengers SET hidden = ? WHERE number = ?").run(cmd === "hide" ? 1 : 0, Number(arg));
  console.log(r.changes ? `${cmd === "hide" ? "Hidden" : "Shown"}: #${arg}` : `No passenger #${arg}`);
} else { console.error("Usage: passengers-admin.mjs list | hide <number> | show <number>"); process.exit(1); }
