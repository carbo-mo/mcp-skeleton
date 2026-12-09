// One walk through the simulation in a real browser. Uses no model and no API data.
// Run: npm i --no-save playwright-core, then
//   CHAT_URL=http://127.0.0.1:3001 [APP_PASSWORD=... if sign-in is on] CHROME=/path/to/chrome node apps/chat/smoke/smoke.mjs
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright-core");
const { CHAT_URL = "http://127.0.0.1:3001", APP_PASSWORD, CHROME } = process.env;
const browser = await chromium.launch({ executablePath: CHROME, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  if (APP_PASSWORD) {
    await page.goto(`${CHAT_URL}/login`);
    await page.fill("#password", APP_PASSWORD);
    await page.click("button[type=submit]");
  } else await page.goto(CHAT_URL);
  await page.waitForSelector(".welcome");
  assert.equal(await page.getAttribute(".sound", "aria-pressed"), "false", "sound starts off");
  await page.goto(`${CHAT_URL}/?demo=day`);
  await page.waitForSelector(".pill-demo");
  await page.waitForSelector(".msg-foot", { timeout: 60_000 });
  assert.match(await page.locator(".msg-assistant").innerText(), /Example Person/);
  assert.match(await page.locator(".msg-assistant").innerText(), /simulation/i);
  // The Trace World simulation: the "How I got this answer" line, marked as a simulation, with every station.
  await page.goto(`${CHAT_URL}/?demo=trace`);
  await page.waitForSelector(".pill-demo");
  await page.waitForSelector(".msg-foot", { timeout: 90_000 });
  const how = page.locator(".how-btn").last();
  assert.match(await how.innerText(), /Simulation · Searched the documents, made 3 .+? lookups/);
  await how.click();
  assert.match(await page.locator(".how-body").innerText(), /Made-up steps, data and timings/);
  // It opens at the Warehouse; then the Library.
  assert.match(await page.locator(".tr-panel").innerText(), /Bay 1:/);
  await page.locator(".tr-st", { hasText: "Library" }).click();
  assert.match(await page.locator(".tr-panel").innerText(), /Searched for/);
  await page.locator(".how-body").getByRole("button", { name: "Table", exact: true }).click();
  assert.ok((await page.locator(".tr-table tbody tr").count()) > 15, "every step is in the table");
  // In 3D (when this browser can draw it): the robot tours the steps, with a caption for each.
  await page.evaluate(() => localStorage.setItem("app-mode", "3d"));
  await page.goto(`${CHAT_URL}/?demo=trace`);
  if (await page.waitForSelector("canvas", { timeout: 10_000 }).catch(() => null)) {
    // The camera switch: with reduced motion (this browser), "Robot's eyes" is off and says why.
    const eyes = page.getByRole("button", { name: "Robot's eyes" });
    assert.equal(await eyes.isDisabled(), true);
    assert.match(await page.locator(".camera-switch").innerText(), /Off while reduced motion is on/);
    assert.equal(await page.getByRole("button", { name: "Map", exact: true }).getAttribute("aria-pressed"), "true");
    await page.waitForSelector(".tour-caption");
    assert.match(await page.locator(".tour-step").innerText(), /^Step 1 of \d+ · At the Chat Gate/);
    await page.locator(".tour-step", { hasText: "Warehouse" }).waitFor({ timeout: 60_000 });
    await page.locator(".tour-step", { hasText: "Answer Pier" }).waitFor({ timeout: 90_000 });
    await page.locator(".tour-caption").waitFor({ state: "detached", timeout: 15_000 });
  } else console.log("No 3D in this browser: tour step skipped");
  await page.evaluate(() => localStorage.removeItem("app-mode"));
  assert.deepEqual(errors, []);
  console.log("Smoke test passed");
} finally {
  await browser.close();
}
