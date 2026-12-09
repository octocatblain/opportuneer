/** First-login gate, profile pages and resume download access, against a real server. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { db } from "../src/lib/db";
import { resumeDir, saveResume } from "../src/lib/kyc";
import { assertTestDb, cleanup, get, makeUser, startServer, stopServer, type TestUser } from "./helpers";

let fresh: TestUser, done: TestUser, other: TestUser, admin: TestUser, owner: TestUser;
before(async () => {
  assertTestDb();
  [fresh, done, other, admin, owner] = [
    await makeUser("g-new", { onboarded: false }),
    await makeUser("g-done"),
    await makeUser("g-other"),
    await makeUser("g-admin", { role: "SUPERUSER" }),
    await makeUser("g-owner", { owner: true }),
  ];
  await saveResume(done.id, { name: "mycv.txt", type: "text/plain", bytes: Buffer.from("My private resume text. ".repeat(20)) });
  await startServer();
});
after(async () => {
  stopServer();
  await fs.rm(resumeDir(done.id), { recursive: true, force: true });
  await cleanup([fresh, done, other, admin, owner]);
  await db.$disconnect();
});

const loc = (r: Response) => r.headers.get("location") ?? "";

describe("first-login gate", () => {
  it("sends a new member to onboarding from every Public Workspace page", async () => {
    for (const p of ["/app", "/app/jobs", "/app/pipeline", "/app/settings", "/app/profile"]) {
      const r = await get(p, fresh);
      assert.equal(r.status, 307, p);
      assert.match(loc(r), /\/onboarding$/, p);
    }
  });

  it("onboarding asks for basics, resume and job targets only (never the pitch offer)", async () => {
    const html = await (await get("/onboarding", fresh)).text();
    assert.match(html, /Step 1 of 3/);
    assert.match(html, /name="fullName"/);
    assert.doesNotMatch(html, /agency and offer/i);
  });

  it("an account that has not finished onboarding has no menu; one that has, does", async () => {
    const locked = await (await get("/onboarding", fresh)).text();
    for (const href of ["/app/jobs", "/app/pipeline", "/app/settings", "/app/profile", "/app/add"]) assert.ok(!locked.includes(`href="${href}"`), `${href} must not be linked while onboarding`);
    assert.match(locked, /Finish setting up your profile/);
    const open = await (await get("/app", done)).text();
    for (const href of ["/app/jobs", "/app/pipeline", "/app/profile"]) assert.ok(open.includes(`href="${href}"`), `${href} is linked once onboarded`);
  });

  it("an onboarded member goes straight to the workspace and onboarding bounces back", async () => {
    assert.equal((await get("/app", done)).status, 200);
    const r = await get("/onboarding", done);
    assert.equal(r.status, 307);
    assert.match(loc(r), /\/app$/);
  });

  it("administrators are never forced through onboarding and land in the admin area", async () => {
    const r = await get("/app", admin);
    assert.equal(r.status, 307);
    assert.match(loc(r), /\/app\/admin$/);
    assert.equal((await get("/app/admin", admin)).status, 200);
  });

  it("signed-out visitors cannot open onboarding or profile", async () => {
    assert.match(loc(await get("/onboarding")), /\/login/);
    assert.match(loc(await get("/app/profile")), /\/login/);
  });
});

describe("profile page", () => {
  it("shows a member their sections with saved values, and no pitch offer", async () => {
    const html = await (await get("/app/profile", done)).text();
    for (const s of ["About you", "Resume", "Job search targets"]) assert.match(html, new RegExp(s));
    assert.doesNotMatch(html, /agency and offer/i);
    assert.match(html, /mycv\.txt/);
    assert.doesNotMatch(html, /Quick-Win Sprint/, "members never see the owner's offer");
  });

  it("the owner sees their own Red Star Standard offer prefilled in My Workspace", async () => {
    const html = await (await get("/me/profile", owner)).text();
    assert.match(html, /Red Star Standard/);
    assert.match(html, /AI Quick-Win Sprint/);
  });
});

describe("resume download", () => {
  it("owner of the file can download it; another user and signed-out visitors cannot; an administrator can", async () => {
    const mine = await get("/api/profile/resume", done);
    assert.equal(mine.status, 200);
    assert.match(await mine.text(), /My private resume text/);
    assert.equal((await get(`/api/profile/resume?user=${done.id}`, other)).status, 404);
    assert.equal((await get("/api/profile/resume", other)).status, 404, "other has no resume");
    assert.equal((await get("/api/profile/resume")).status, 401);
    assert.equal((await get(`/api/profile/resume?user=${done.id}`, admin)).status, 200);
  });
});
