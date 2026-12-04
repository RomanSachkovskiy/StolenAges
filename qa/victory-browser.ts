import { expect, chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { newGame, scoreTarget } from "../src/world";
import { newReplay, parseReplay } from "../src/replay";
import { score } from "../src/victory";

// These saved positions are deliberately one order away from the boundary under test.
// The finishing action, persistence and exported replay all use the real browser UI.
function position(reason: "conquest" | "scoreTarget" | "playerEliminated") {
  const match = newGame(42, reason === "conquest" ? 1 : 2);
  if (reason === "scoreTarget") {
    match.factions[0].stock = { food: 60, ore: 60, wood: 60, energy: 60 };
    match.layers[1][0].city = 4;
    match.layers[2][0].city = 4;
    for (const region of match.layers.flat()) {
      if (score(match, 0).total >= scoreTarget(match.opponents) - 3) break;
      if (region.owner === -1) region.owner = 0;
    }
    const gap = scoreTarget(match.opponents) - score(match, 0).total;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThanOrEqual(3);
  } else {
    const loser = reason === "conquest" ? 1 : 0;
    for (const region of match.layers.flat()) {
      if (region.owner === loser) region.owner = -1;
      region.army = null;
    }
    const layer = match.layers[0];
    if (reason === "playerEliminated") {
      // Keep other factions alive in other eras, without offering a competing attack here.
      for (const region of layer) if (region.owner === 2) region.owner = -1;
      match.playerTurnStartLand = 1;
    }
    layer[1].owner = loser;
    const attacker = reason === "conquest" ? 0 : 1;
    const origin = reason === "conquest" ? 0 : 2;
    layer[origin].owner = attacker;
    layer[origin].army = { owner: attacker, kind: "infantry", level: 4, hp: 10, moves: 1 };
    for (const faction of match.factions)
      faction.stock = { wood: 0, food: 0, energy: 0, ore: 0 };
  }
  return match;
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--no-sandbox"],
});
const url = "https://victory.test/StolenAges/";
try {
  for (const reason of ["conquest", "scoreTarget", "playerEliminated"] as const) {
    const match = position(reason);
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.route(url + "**", async route => {
      const file = route.request().url().slice(url.length) || "index.html";
      const contentType = file.endsWith(".js") ? "application/javascript"
        : file.endsWith(".css") ? "text/css" : "text/html";
      await route.fulfill({ contentType, body: await readFile(resolve("dist", file)) });
    });
    await page.goto(url);
    await button("Сохранённые партии").click();
    await expect(button("Назад")).toBeVisible();
    const summary = { id: reason, savedAt: 1, opponents: match.opponents, round: match.round, winner: null, reason: "" };
    const data = { ...summary, replay: newReplay(match), era: 0,
      selected: reason === "scoreTarget" ? 0 : 1, crashes: 0, playedMs: 0, aiMs: 0 };
    await page.evaluate(({ summary, data }) => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("stolen-ages.library", 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(["matches", "matches-data"], "readwrite");
        tx.objectStore("matches").put(summary);
        tx.objectStore("matches-data").put(data);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }), { summary, data });
    await page.reload();
    await button("Сохранённые партии").click();
    await button("Продолжить").click();
    if (reason === "playerEliminated") {
      await button("Завершить ход").click();
      await button("Подтвердить").click();
      const skip = button("Пропустить показ");
      if (await skip.isVisible()) await skip.click();
    } else {
      await button("Действия").click();
      if (reason === "conquest") {
        await button("Войска").click();
        await button("Отправить отряд").click();
        await page.getByLabel("Отряд", { exact: true }).selectOption("0");
        await button("Подтвердить приказ · Ясенев бор").click();
      } else {
        await button("Улучшить город").click();
      }
    }
    await expect(button("Посмотреть реплей")).toBeVisible();
    await page.reload();
    await button("Сохранённые партии").click();
    await button("Посмотреть итоги").click();
    await button("Посмотреть реплей").click();
    await button("Сохранить в архив").click();
    await expect(page.getByText("Реплей добавлен в архив", { exact: true })).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      button("Скачать реплей").click(),
    ]);
    const replay = parseReplay(await readFile((await download.path())!, "utf8"));
    const final = replay.frames.at(-1)!;
    expect(final.state.reason).toBe(reason);
    expect(final.state.winner).toBe(reason === "playerEliminated" ? null : 0);
    expect(final.order).not.toBeNull();
    expect(replay.frames.filter(frame => frame.state.reason)).toHaveLength(1);
    expect(errors).toEqual([]);
    await context.close();
    console.log("Browser outcome and replay passed:", reason);
  }
} finally {
  await browser.close();
}
