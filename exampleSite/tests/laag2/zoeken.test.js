/**
 * Zoeken in een echte browser, met de index van de voorbeeldsite. Een woord uit
 * synonyms in de front matter vindt de pagina, ook als het woord nergens op de
 * pagina staat. Staat het woord ook letterlijk op een andere pagina, dan blijft
 * de pagina met het synoniem bij de resultaten: search.js houdt alleen exacte
 * treffers over zodra er een is, en een synoniem telt daarbij mee.
 */

import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer";
import { PUPPETEER_ARGS } from "./lib/puppeteer-args.js";
import { startServer } from "./lib/server.js";
import { builds } from "../lib/site.js";

const SITE = builds()[0];
const BREED = { width: 1280, height: 900 };

let browser;
let server;
let baseUrl;

before(async () => {
  assert.ok(existsSync(SITE.dir), `${SITE.dir} bestaat niet; draai eerst npm run build`);
  server = await startServer(SITE.dir);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  browser = await puppeteer.launch({ args: PUPPETEER_ARGS });
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function zichtbaar(page, selector) {
  for (const handle of await page.$$(selector)) {
    const ja = await handle.evaluate((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
    if (ja) return handle;
  }
  return null;
}

/** Zoekt vanaf de startpagina en geeft de paden van de resultaten terug, in volgorde. */
async function zoek(woord) {
  const page = await browser.newPage();
  try {
    await page.setViewport(BREED);
    await page.goto(`${baseUrl}/`, { waitUntil: "load" });
    const knop = await zichtbaar(page, ".search-trigger");
    assert.ok(knop, "geen zichtbare .search-trigger");
    await knop.focus();
    await page.keyboard.press("Enter");
    await page.type("#search-input", woord);
    // Wacht op de resultaten van precies dit woord, niet van een deel ervan.
    await page.waitForFunction(
      (w) => {
        const lijst = document.getElementById("search-results");
        const link = lijst.querySelector("a.search-result-item");
        return link ? new URL(link.href).searchParams.get("q") === w : lijst.textContent.includes(`"${w}"`);
      },
      { timeout: 5000 },
      woord,
    );
    return await page.$$eval("#search-results a.search-result-item", (links) => links.map((a) => new URL(a.href).pathname));
  } finally {
    await page.close();
  }
}

describe("synoniemen (synonyms in de front matter)", () => {
  test("een woord dat alleen in synonyms staat, vindt de pagina", async () => {
    assert.deepEqual(await zoek("impressum"), ["/colofon/"]);
  });

  test("staat het woord ook op een andere pagina, dan blijft de pagina met het synoniem erbij", async () => {
    const paden = await zoek("hugo");
    assert.ok(paden.some((pad) => pad !== "/colofon/"), `het woord staat ook op een andere pagina, maar die is niet gevonden: ${paden.join(", ")}`);
    assert.ok(paden.includes("/colofon/"), `/colofon/ ontbreekt: ${paden.join(", ")}`);
  });
});

describe("een item per kop (index.json)", () => {
  // Per pagina blijft één resultaat over. Is het best scorende fragment van
  // een pagina een tikfouttreffer en staat het woord letterlijk in een ander
  // fragment, dan hoort de pagina erbij te blijven. Deze woorden raakten die
  // pagina kwijt toen search.js eerst per pagina koos en pas daarna de
  // tikfouttreffers wegfilterde.
  for (const woord of ["spatie", "problemen"]) {
    test(`elke pagina waar "${woord}" letterlijk staat, staat bij de resultaten`, async () => {
      const index = await (await fetch(`${baseUrl}/index.json`)).json();
      const letterlijk = new Set(
        index
          .filter((item) => [item.title, item.content, item.synonyms].join(" ").toLowerCase().includes(woord))
          .map((item) => item.url.split("#")[0]),
      );
      assert.ok(letterlijk.size > 1, `"${woord}" staat niet meer op meerdere pagina's; kies een ander woord`);
      const paden = await zoek(woord);
      for (const pad of letterlijk) {
        assert.ok(paden.includes(pad), `${pad} ontbreekt bij "${woord}": ${paden.join(", ")}`);
      }
    });
  }
});

describe("resultaten met het toetsenbord", () => {
  // Alleen het eerste resultaat in de Tab-volgorde en de rest achter de
  // pijltjestoetsen is een samengestelde widget zonder rol: hulpsoftware meldt
  // die bediening niet (WCAG 4.1.2). Elk resultaat hoort met Tab bereikbaar te
  // zijn; de pijltjestoetsen werken als extra.
  test("met Tab ga je van het ene resultaat naar het volgende", async () => {
    const woord = "hugo";
    const page = await browser.newPage();
    try {
      await page.setViewport(BREED);
      await page.goto(`${baseUrl}/`, { waitUntil: "load" });
      const knop = await zichtbaar(page, ".search-trigger");
      assert.ok(knop, "geen zichtbare .search-trigger");
      await knop.focus();
      await page.keyboard.press("Enter");
      await page.type("#search-input", woord);
      // Wacht op de resultaten van precies dit woord, niet van een deel ervan.
      await page.waitForFunction(
        (w) => {
          const links = document.querySelectorAll("#search-results a.search-result-item");
          return links.length > 1 && new URL(links[0].href).searchParams.get("q") === w;
        },
        { timeout: 5000 },
        woord,
      );

      const uitTabVolgorde = await page.$$eval("#search-results a.search-result-item", (links) => links.filter((a) => a.tabIndex < 0).length);
      assert.equal(uitTabVolgorde, 0, `${uitTabVolgorde} resultaten staan niet in de Tab-volgorde`);

      const positie = () =>
        page.evaluate(() => [...document.querySelectorAll("#search-results a.search-result-item")].indexOf(document.activeElement));

      await page.focus("#search-results a.search-result-item");
      await page.keyboard.press("Tab");
      assert.equal(await positie(), 1, "Tab vanaf het eerste resultaat gaat niet naar het tweede");

      await page.keyboard.press("ArrowUp");
      assert.equal(await positie(), 0, "de pijl omhoog vanaf het tweede resultaat gaat niet naar het eerste");

      await page.keyboard.press("ArrowDown");
      assert.equal(await positie(), 1, "de pijl omlaag vanaf het eerste resultaat gaat niet naar het tweede");
    } finally {
      await page.close();
    }
  });
});
