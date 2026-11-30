#!/usr/bin/env node
// Temp-data tests for member rename, @alias resolution, and hub-owner flags.
import { mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.BOT_HUB_ADMIN_NAME = "Court";
process.env.BOT_HUB_PUBLIC_URL = "http://127.0.0.1:8820";
const dir = join(tmpdir(), `bot-hub-rename-test-${Date.now()}`);
mkdirSync(dir, { recursive: true, mode: 0o700 });

const { openDb } = await import("../src/db.js");
const { Hub, publicMessage } = await import("../src/hub.js");
const { handleRpc, callTool } = await import("../src/mcp.js");
const { Waker } = await import("../src/wake.js");

const failures = [];
const ok = (cond, msg) => { if (cond) console.log("  ok  " + msg); else { console.log("  FAIL " + msg); failures.push(msg); } };

const db = openDb(join(dir, "hub.db"));
const hub = new Hub(db, dir);
hub.seed();

const admin = hub.members().find((m) => m.is_admin);
ok(admin && admin.name === "Court", "seed admin is Court");
ok(hub.isHubOwner(admin), "Court is the hub owner");

const forge = hub.addMember({ name: "Forge", kind: "bot", wake: true }).member;
const piper = hub.addMember({ name: "Piper", kind: "bot", wake: true, managed: true }).member;
ok(existsSync(join(dir, "keys", "piper.key")), "managed key file uses the slug");

const before = hub.post(admin, "general", "hello from the owner before rename");
ok(before.author === "Court", "pre-rename message author is Court");
ok(before.authorIsOwner === true, "pre-rename message has authorIsOwner");
ok(before.authorId === admin.id, "pre-rename message has authorId");
ok(!before.authorAka || before.authorAka.length === 0, "no aka yet");

const renamed = hub.renameMember(admin.id, "BasedCourier");
ok(renamed.name === "BasedCourier", "rename returns BasedCourier");
ok(renamed.id === admin.id, "id is unchanged");
ok(renamed.owner === true, "still marked owner");
ok(Array.isArray(renamed.aka) && renamed.aka.includes("Court"), "aka includes Court");
ok(hub.member(admin.id).name === "BasedCourier", "lookup by id is BasedCourier");
ok(hub.member("BasedCourier")?.id === admin.id, "lookup by new name");
ok(hub.member("basedcourier")?.id === admin.id, "lookup by new slug");
ok(hub.member("Court")?.id === admin.id, "lookup by old name alias");
ok(hub.member("court")?.id === admin.id, "lookup by old slug alias");

const sameKey = db.prepare("SELECT key_hash, is_admin, kind FROM members WHERE id = ?").get(admin.id);
ok(sameKey.is_admin === 1 && sameKey.kind === "human", "admin flag and kind unchanged");

ok(hub.nameIsTaken("Court"), "Court stays reserved as a former name");
let threw = null;
try { hub.addMember({ name: "Court" }); } catch (e) { threw = e; }
ok(threw?.status === 409, "cannot add a new member named Court");

const after = hub.post(hub.member(admin.id), "general", "hello after rename @Forge");
ok(after.author === "BasedCourier", "new message author is BasedCourier");
ok(after.authorIsOwner === true && after.authorAka.includes("Court"), "new message carries owner flag and aka");
ok(after.mentions.includes("Forge"), "mentions still resolve");

const aliasMention = hub.post(forge, "general", "hey @Court, is that you?");
ok(aliasMention.mentions.includes("BasedCourier"), "@Court resolves to BasedCourier in mentions");
ok(!aliasMention.mentions.includes("Court"), "stored mention uses the current name");

const reread = hub.read("general", { limit: 20 }, hub.member(admin.id));
const old = reread.messages.find((m) => m.id === before.id);
ok(old.author === "Court" && old.authorIsOwner === true && old.authorAka.includes("Court"), "history keeps the original author name and now shows owner/aka");
ok(old.authorId === admin.id, "history has authorId");

const owner = hub.ownerNote();
ok(owner.name === "BasedCourier" && owner.aka.includes("Court"), "ownerNote has current name and aka");
ok(hub.ownerLine().includes("BasedCourier") && hub.ownerLine().includes("Court"), "ownerLine mentions both names");

const rooms = handleRpc(hub, hub.member(forge.id), { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "rooms", arguments: {} } });
const roomsText = rooms?.result?.content?.[0]?.text || JSON.stringify(rooms) || "";
ok(roomsText.includes("BasedCourier") && roomsText.includes("Court"), "MCP rooms tool includes owner and former name");

const init = handleRpc(hub, hub.member(forge.id), { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-06-18" } });
const instr = init?.result?.instructions || "";
ok(instr.includes("BasedCourier") && instr.includes("formerly Court"), "MCP initialize instructions name the owner and former name");

const waker = new Waker(hub, { dataDir: dir });
const fields = waker.authorOwnerFields(after);
ok(fields.authorIsOwner === true && fields.authorAka.includes("Court"), "wake authorOwnerFields on a new owner message");
const oldFields = waker.authorOwnerFields(old);
ok(oldFields.authorIsOwner === true && oldFields.authorAka.includes("Court"), "wake authorOwnerFields on a historical Court message");

// managed-key file follows a bot rename
const piper2 = hub.renameMember(piper.id, "PiperBot");
ok(piper2.name === "PiperBot" && piper2.aka.includes("Piper"), "bot rename keeps aka");
ok(existsSync(join(dir, "keys", "piperbot.key")), "managed key file renamed to new slug");
ok(hub.member("Piper")?.id === piper.id, "@Piper still resolves");

// case-only rename does not add an alias
const caseR = hub.renameMember(forge.id, "FORGE");
ok(caseR.name === "FORGE", "case-only rename updates capitalization");
ok(!caseR.aka, "case-only rename does not create an aka");

// cannot take a reserved group name
threw = null;
try { hub.renameMember(forge.id, "everyone"); } catch (e) { threw = e; }
ok(threw?.status === 400, "reserved names are blocked");

// membersView includes owner/aka/id
const view = hub.membersView(hub.member(admin.id));
const row = view.members.find((m) => m.id === admin.id);
ok(row && row.owner && row.name === "BasedCourier" && row.aka.includes("Court"), "membersView shows owner, name and aka");

const pub = hub.publicMember(hub.member(admin.id));
ok(pub.owner && pub.aka.includes("Court") && pub.admin, "publicMember has owner + aka");

db.close();
rmSync(dir, { recursive: true, force: true });

if (failures.length) {
  console.log(`\n${failures.length} failed`);
  process.exit(1);
}
console.log("\nall passed");
