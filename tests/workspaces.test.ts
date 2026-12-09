/**
 * The two workspaces: My Workspace (/me, the owner's Google session only, jobs + pitching) and the Public Workspace
 * (/app for members, /app/admin for administrators). Pure routing rules first, then the same rules against a real server,
 * then the pitch-deck services refusing anyone but the owner. Every "refused" check has an "allowed" control.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { sha256 } from "../src/lib/auth-crypto";
import { db } from "../src/lib/db";
import { createDeck, listDecks } from "../src/lib/pitch/decks";
import { homeFor, landingFor, mayOpen, ownerEmail, resumePath } from "../src/lib/workspaces";
import { assertTestDb, cleanup, get, makeUser, startServer, stopServer, type TestUser } from "./helpers";

const DAY = 86_400_000;
const ownerU = () => ({ role: "SUPERUSER" as const, email: ownerEmail() });
const adminU = { role: "SUPERUSER" as const, email: "admin@test.invalid" };
const memberU = { role: "USER" as const, email: "member@test.invalid" };

describe("routing rules", () => {
  it("home: the owner's Google session gets the chooser, other administrators the admin area, members the Public Workspace", () => {
    assert.equal(homeFor(ownerU(), "google"), "/choose");
    assert.equal(homeFor(ownerU(), "password"), "/app/admin", "the owner's password session never opens My Workspace");
    assert.equal(homeFor(adminU, "google"), "/app/admin");
    assert.equal(homeFor(memberU, "password"), "/app");
  });

  it("only the owner's Google session may open /me and /choose; members never open the admin area; administrators have no member pages", () => {
    for (const p of ["/me", "/me/decks", "/choose"]) {
      assert.ok(mayOpen(ownerU(), "google", p), p);
      assert.ok(!mayOpen(ownerU(), "password", p), p);
      assert.ok(!mayOpen(adminU, "google", p), p);
      assert.ok(!mayOpen(memberU, "password", p), p);
    }
    assert.ok(mayOpen(memberU, "password", "/app/jobs"));
    assert.ok(!mayOpen(memberU, "password", "/app/admin"));
    assert.ok(mayOpen(adminU, "password", "/app/admin/users/x"));
    assert.ok(!mayOpen(adminU, "password", "/app/jobs"));
    assert.ok(!mayOpen(memberU, "password", "/mean"), "a prefix that only looks like /me is not My Workspace");
  });

  it("resume: a recent page is offered; an old one, a missing one or resumeDays 0 is not", () => {
    const now = Date.now();
    assert.equal(resumePath({ lastPath: "/app/jobs", lastPathAt: new Date(now - 2 * DAY) }, 7, now), "/app/jobs");
    assert.equal(resumePath({ lastPath: "/app/jobs", lastPathAt: new Date(now - 8 * DAY) }, 7, now), null);
    assert.equal(resumePath({ lastPath: null, lastPathAt: null }, 7, now), null);
    assert.equal(resumePath({ lastPath: "/app/jobs", lastPathAt: new Date(now) }, 0, now), null);
  });

  it("landing: the asked-for page if allowed, else the resumed page if allowed, else home; the owner always sees the chooser first", () => {
    assert.equal(landingFor(memberU, "password", "/app/pipeline", "/app/jobs"), "/app/pipeline");
    assert.equal(landingFor(memberU, "password", "/me/decks", "/app/jobs"), "/app/jobs", "a member cannot be sent into My Workspace");
    assert.equal(landingFor(memberU, "password", "/", "/me/decks"), "/app", "a saved path the session may not open is ignored");
    assert.equal(landingFor(adminU, "password", "/", "/app/admin/waitlist"), "/app/admin/waitlist");
    assert.equal(landingFor(ownerU(), "google", "/", "/me/decks"), "/choose");
    assert.equal(landingFor(ownerU(), "google", "/me/decks"), "/me/decks", "an explicit next still wins for the owner");
  });
});

let member: TestUser, admin: TestUser, owner: TestUser, ownerPwd: TestUser, deckId: string;
const loc = (r: Response) => r.headers.get("location") ?? "";

before(async () => {
  assertTestDb();
  [member, admin, owner] = [await makeUser("ws-member"), await makeUser("ws-admin", { role: "SUPERUSER" }), await makeUser("ws-owner", { owner: true })];
  // The same owner account, signed in with a password instead of Google.
  const token = randomBytes(32).toString("base64url");
  await db.session.create({ data: { tokenHash: sha256(token), userId: owner.id, method: "password", expiresAt: new Date(Date.now() + 3600_000) } });
  ownerPwd = { ...owner, token, cookie: `opp_session=${token}` };
  deckId = (await createDeck(owner.id, { title: "DECK-MARKER Acme pitch" })).id;
  await startServer();
});
after(async () => {
  stopServer();
  await cleanup([member, admin, owner]);
  await db.$disconnect();
});

describe("My Workspace is invisible to everyone but the owner's Google session", () => {
  it("the owner opens the chooser, My Workspace, pitch decks and the admin area (control)", async () => {
    const choose = await (await get("/choose", owner)).text();
    assert.match(choose, /My Workspace/);
    assert.match(choose, /Public Workspace/);
    for (const p of ["/me", "/me/decks", "/me/companies", "/me/profile", "/app/admin"]) assert.equal((await get(p, owner)).status, 200, p);
    assert.match(await (await get(`/me/decks/${deckId}`, owner)).text(), /DECK-MARKER/);
  });

  for (const [who, u] of [["a member", () => member], ["another administrator", () => admin], ["the owner signed in with a password", () => ownerPwd]] as const) {
    it(`${who} gets a plain 404 for every My Workspace page and the chooser`, async () => {
      for (const p of ["/me", "/me/decks", `/me/decks/${deckId}`, `/me/decks/${deckId}/present`, "/me/companies", "/choose"]) {
        const r = await get(p, u());
        assert.equal(r.status, 404, p);
        assert.doesNotMatch(await r.text(), /DECK-MARKER|Pitch decks/, p);
      }
      assert.equal((await get(`/api/decks/${deckId}/pdf`, u())).status, 404);
    });
  }

  it("signed-out visitors are sent to sign in, and the deck PDF API says not signed in", async () => {
    assert.match(loc(await get("/me/decks")), /\/login/);
    assert.equal((await get(`/api/decks/${deckId}/pdf`)).status, 401);
  });
});

describe("landing and old URLs", () => {
  it("signing in lands the owner on the chooser, administrators on the admin area and members in the Public Workspace", async () => {
    assert.match(loc(await get("/", owner)), /\/choose$/);
    assert.match(loc(await get("/", ownerPwd)), /\/app\/admin$/);
    assert.match(loc(await get("/login", admin)), /\/app\/admin$/);
    assert.match(loc(await get("/", member)), /\/app$/);
  });

  it("administrators are sent from member pages to the admin area", async () => {
    assert.match(loc(await get("/app/jobs", owner)), /\/app\/admin$/);
    assert.match(loc(await get("/app", admin)), /\/app\/admin$/);
  });

  it("old URLs go to the right workspace", async () => {
    assert.match(loc(await get("/client/duo/jobs", member)), /\/app\/jobs$/);
    assert.match(loc(await get("/client/duo/jobs", owner)), /\/me\/jobs$/);
    assert.match(loc(await get("/admin/waitlist", admin)), /\/app\/admin\/waitlist$/);
    assert.match(loc(await get("/admin/login")), /\/login\?next=%2Fapp%2Fadmin$/);
  });
});

describe("resume where you left off", () => {
  const lastPath = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id }, select: { lastPath: true } })).lastPath;

  it("a member's last page is remembered and offered on the next visit, until it expires", async () => {
    assert.equal((await get("/app/pipeline", member)).status, 200);
    for (let i = 0; i < 30 && (await lastPath(member.id)) !== "/app/pipeline"; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await lastPath(member.id), "/app/pipeline");
    assert.match(loc(await get("/", member)), /\/app\/pipeline$/);
    await db.user.update({ where: { id: member.id }, data: { lastPathAt: new Date(Date.now() - 30 * DAY) } });
    assert.match(loc(await get("/", member)), /\/app$/, "an expired page is not resumed");
  });

  it("the owner still gets the chooser, which offers to continue", async () => {
    assert.equal((await get("/me/decks", owner)).status, 200);
    for (let i = 0; i < 30 && (await lastPath(owner.id)) !== "/me/decks"; i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(loc(await get("/", owner)), /\/choose$/);
    assert.match(await (await get("/choose", owner)).text(), /continue where you left off/);
  });
});

describe("pitch-deck services refuse anyone but the owner", () => {
  it("members and other administrators cannot create or list decks; the owner can (control)", async () => {
    for (const u of [member, admin]) {
      await assert.rejects(createDeck(u.id, { title: "x" }), /not part of this workspace/);
      await assert.rejects(listDecks(u.id), /not part of this workspace/);
    }
    assert.ok((await listDecks(owner.id)).some((d) => d.id === deckId));
  });
});
