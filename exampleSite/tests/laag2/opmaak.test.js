/**
 * Opmaak in een echte browser, voor wat een regex op de CSS niet ziet: hoe de
 * regels samen uitpakken bij vergrote tekst, in de afdruk en op een smal of
 * breed scherm.
 *
 * Bouw eerst de site (`npm run build`): `public` en `public-nieuw-venster`.
 */

import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer";
import { PUPPETEER_ARGS } from "./lib/puppeteer-args.js";
import { startServer } from "./lib/server.js";
import { builds } from "../lib/site.js";

const BUILDS = builds();

let browser;
const servers = [];
const baseUrls = [];

before(async () => {
  browser = await puppeteer.launch({ args: PUPPETEER_ARGS });
  for (const [i, build] of BUILDS.entries()) {
    assert.ok(existsSync(build.dir), `${build.dir} bestaat niet; draai eerst npm run build`);
    servers[i] = await startServer(build.dir);
    baseUrls[i] = `http://127.0.0.1:${servers[i].address().port}`;
  }
});

after(async () => {
  await browser?.close();
  for (const server of servers) server?.close();
});

/**
 * Opent een pagina in een nieuw tabblad. `wortel` is de lettergrootte-instelling
 * van de browser (niet `html { font-size }`): een mediaquery in rem rekent
 * ertegen en schaalt dus mee.
 */
async function open(route, { build = 0, breedte = 1280, hoogte = 900, wortel, afdruk = false, voorkeur } = {}) {
  const page = await browser.newPage();
  if (wortel) {
    const cdp = await page.createCDPSession();
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: wortel, fixed: wortel } });
  }
  await page.setViewport({ width: breedte, height: hoogte });
  if (afdruk || voorkeur) {
    // Via CDP in één keer: emulateMediaType en emulateMediaFeatures van puppeteer heffen elkaar op.
    const cdp = await page.createCDPSession();
    await cdp.send("Emulation.setEmulatedMedia", {
      media: afdruk ? "print" : "",
      features: voorkeur ? [{ name: "prefers-color-scheme", value: voorkeur }] : [],
    });
  }
  await page.goto(baseUrls[build] + route, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

/**
 * Contrastverhouding (WCAG) van twee CSS-kleuren. De browser zet ze zelf om
 * naar sRGB, dus ook oklch en light-dark() uit de tokens.
 */
function contrast(page, voor, achter) {
  return page.evaluate(
    (a, b) => {
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const luminantie = (kleur) => {
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = kleur;
        canvas.fillRect(0, 0, 1, 1);
        const [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3), (n) => {
          const c = n / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const [licht, donker] = [luminantie(a), luminantie(b)].sort((x, y) => y - x);
      return (licht + 0.05) / (donker + 0.05);
    },
    voor,
    achter,
  );
}

describe("zoekvenster bij vergrote tekst (1.4.4)", () => {
  for (const breedte of [320, 360, 412]) {
    test(`veld en sluitknop blijven in beeld bij ${breedte}px breed met 16 tot 32px basistekst`, async () => {
      const bevindingen = [];
      for (const wortel of [16, 20, 24, 32]) {
        const page = await open("/", { breedte, wortel });
        try {
          const knop = await page.evaluateHandle(() =>
            [...document.querySelectorAll(".search-trigger")].find((el) => el.getClientRects().length > 0),
          );
          await knop.asElement().click();
          await page.waitForSelector("dialog.search-modal[open]");
          const uitslag = await page.evaluate(() => {
            const vak = (selector) => document.querySelector(selector).getBoundingClientRect();
            const venster = { breedte: document.documentElement.clientWidth, hoogte: window.innerHeight };
            const inhoud = vak(".search-modal-content");
            const buiten = [];
            // 0,5px marge voor subpixelafronding.
            if (inhoud.left < -0.5 || inhoud.right > venster.breedte + 0.5) buiten.push("het zoekvenster");
            for (const [naam, selector] of [
              ["het icoon", ".search-modal-header .search-icon"],
              ["het veld", ".search-modal .search-input"],
              ["de sluitknop", "#search-close"],
            ]) {
              const el = vak(selector);
              if (el.left < inhoud.left - 0.5 || el.right > inhoud.right + 0.5) buiten.push(`${naam} (buiten het zoekvenster)`);
              if (el.left < -0.5 || el.right > venster.breedte + 0.5 || el.top < -0.5 || el.bottom > venster.hoogte + 0.5) {
                buiten.push(`${naam} (buiten beeld)`);
              }
            }
            const overloop = document.documentElement.scrollWidth - venster.breedte;
            if (overloop > 1) buiten.push(`horizontale overloop van ${overloop}px`);
            return buiten;
          });
          for (const regel of uitslag) bevindingen.push(`${wortel}px basistekst: ${regel}`);
        } finally {
          await page.close();
        }
      }
      assert.deepEqual(bevindingen, []);
    });
  }
});

describe("zoekfilters (1.4.11)", () => {
  for (const schema of ["light", "dark"]) {
    test(`de rand van een filterknop haalt 3:1 tegen het zoekvenster (${schema})`, async () => {
      const page = await open(`/?scheme=${schema}`);
      try {
        const kleuren = await page.evaluate(() => {
          const filter = document.querySelector(".search-filter:not(.active)");
          const stijl = getComputedStyle(filter);
          return {
            rand: stijl.borderTopColor,
            randBreedte: stijl.borderTopWidth,
            venster: getComputedStyle(document.querySelector(".search-modal-content")).backgroundColor,
          };
        });
        assert.notEqual(kleuren.randBreedte, "0px", "de filterknop heeft geen rand");
        const verhouding = await contrast(page, kleuren.rand, kleuren.venster);
        assert.ok(verhouding >= 3, `rand ${kleuren.rand} tegen ${kleuren.venster}: ${verhouding.toFixed(2)}:1`);
      } finally {
        await page.close();
      }
    });
  }
});

describe("zoekmarkering (1.3.1, 4.1.2)", () => {
  test("gegenereerde tekst komt niet in de naam van een kop of link", async () => {
    const page = await open("/onderdelen/links/?q=pagina");
    try {
      await page.waitForSelector("mark[data-search-highlight]");
      const cdp = await page.createCDPSession();
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      const namen = nodes
        .filter((node) => !node.ignored && ["heading", "link"].includes(node.role?.value))
        .map((node) => node.name?.value ?? "");
      assert.ok(
        namen.some((naam) => /pagina/i.test(naam)),
        "geen kop of link met de zoekterm: de controle ziet de markering niet",
      );
      assert.deepEqual(namen.filter((naam) => /gemarkeerd/i.test(naam)), []);
    } finally {
      await page.close();
    }
  });
});

// pa11y en axe zien de melding niet: ze toetsen pagina's zonder ?q=.
describe("melding over de zoekmarkering (1.4.3)", () => {
  for (const schema of ["light", "dark"]) {
    test(`de tekst haalt 4,5:1, ook bij hover en focus (${schema})`, async () => {
      const page = await open(`/onderdelen/links/?q=pagina&scheme=${schema}`);
      try {
        await page.waitForSelector("#highlight-bar:not([hidden])");
        // Een overgang maakt de meting afhankelijk van het moment van kijken.
        await page.addStyleTag({ content: "#highlight-bar { transition: none !important }" });
        const bevindingen = [];
        const meet = async (toestand) => {
          const [voor, achter] = await page.$eval("#highlight-bar", (el) => {
            const s = getComputedStyle(el);
            return [s.color, s.backgroundColor];
          });
          const verhouding = await contrast(page, voor, achter);
          if (verhouding < 4.5) bevindingen.push(`${toestand}: ${verhouding.toFixed(2)}:1`);
        };
        await meet("rust");
        await page.hover("#highlight-bar");
        await meet("hover");
        await page.mouse.move(0, 0);
        // Na een toets matcht :focus-visible ook bij focus vanuit een script.
        await page.keyboard.press("Tab");
        await page.$eval("#highlight-bar", (el) => el.focus());
        assert.ok(await page.$eval("#highlight-bar", (el) => el.matches(":focus-visible")), "de melding heeft geen zichtbare focus");
        await meet("focus");
        assert.deepEqual(bevindingen, []);
      } finally {
        await page.close();
      }
    });
  }
});

describe("zoekvenster", () => {
  for (const filters of [true, false]) {
    test(`evenveel ruimte boven als onder het zoekveld, ${filters ? "met" : "zonder"} filters`, async () => {
      const page = await open("/");
      try {
        const knop = await page.evaluateHandle(() =>
          [...document.querySelectorAll(".search-trigger")].find((el) => el.getClientRects().length > 0),
        );
        await knop.asElement().click();
        await page.waitForSelector("dialog.search-modal[open]");
        // Een site zonder params.search.filters heeft de filterrij niet.
        const maat = await page.evaluate((filters) => {
          const rij = document.querySelector(".search-filters");
          if (!filters) rij?.remove();
          const kop = document.querySelector(".search-modal-header").getBoundingClientRect();
          const veld = document.querySelector("#search-input").getBoundingClientRect();
          const eerste = filters ? rij?.querySelector(".search-filter") : null;
          const onder = (eerste ? eerste.getBoundingClientRect().top : kop.bottom) - veld.bottom;
          return { rij: Boolean(rij), boven: veld.top - kop.top, onder };
        }, filters);
        assert.ok(maat.rij, "de voorbeeldsite heeft geen filterrij in het zoekvenster");
        assert.ok(Math.abs(maat.boven - maat.onder) < 1, `boven het zoekveld ${maat.boven}px, eronder ${maat.onder}px`);
      } finally {
        await page.close();
      }
    });
  }
});

describe("zoekresultaten (1.3.1)", () => {
  test("de titel van elk resultaat is een kop van niveau 2", async () => {
    const page = await open("/");
    try {
      const knop = await page.evaluateHandle(() =>
        [...document.querySelectorAll(".search-trigger")].find((el) => el.getClientRects().length > 0),
      );
      await knop.asElement().click();
      await page.waitForSelector("dialog.search-modal[open]");
      await page.type("#search-input", "pagina");
      await page.waitForSelector('#search-results a[href*="q=pagina"]');
      // De titel per resultaat zoals de index die geeft, in de volgorde van de lijst.
      const titels = await page.evaluate(async () => {
        const sleutel = (url) => {
          const { pathname, hash } = new URL(url, location.href);
          return pathname + hash;
        };
        const index = await (await fetch(document.querySelector("#search-modal").dataset.searchIndex)).json();
        const perUrl = new Map(index.map((item) => [sleutel(item.url), item.title]));
        return [...document.querySelectorAll("#search-results li")].map((li) => perUrl.get(sleutel(li.querySelector("a")?.href ?? "")));
      });
      const items = await page.$$("#search-results li");
      assert.ok(items.length > 1, `${items.length} resultaten voor "pagina"; de controle heeft er meer dan één nodig`);
      const alle = (node) => [node, ...(node.children ?? []).flatMap(alle)];
      const bevindingen = [];
      for (const [i, li] of items.entries()) {
        const koppen = alle(await page.accessibility.snapshot({ root: li, interestingOnly: false })).filter((node) => node.role === "heading");
        if (koppen.length !== 1) {
          bevindingen.push(`resultaat ${i + 1} (${titels[i]}): ${koppen.length} koppen`);
          continue;
        }
        if (koppen[0].level !== 2) bevindingen.push(`resultaat ${i + 1} (${titels[i]}): kop van niveau ${koppen[0].level}`);
        if (koppen[0].name !== titels[i]) bevindingen.push(`resultaat ${i + 1}: de kop heet "${koppen[0].name}", de titel is "${titels[i]}"`);
      }
      assert.deepEqual(bevindingen, []);
    } finally {
      await page.close();
    }
  });
});

describe("knoppen en de volgorde van de bestanden", () => {
  test("een klasse met toestand wint van de hover van een kale button, ook als zijn regel eerder in de bundel staat", async () => {
    const page = await open("/");
    try {
      await page.evaluate(() => {
        // Voor de bundel: bij gelijke specificiteit zou de basisregel in button.css winnen.
        const stijl = document.createElement("style");
        stijl.textContent =
          ".proef:hover { background-color: rgb(1, 2, 3); } .proef.actief { background-color: rgb(4, 5, 6); }";
        document.head.insertBefore(stijl, document.head.querySelector('link[rel="stylesheet"]'));
        for (const klasse of ["proef", "proef actief"]) {
          const knop = document.createElement("button");
          knop.type = "button";
          knop.className = klasse;
          knop.textContent = klasse;
          document.querySelector("main").append(knop);
        }
      });
      const bij = async (selector, verwacht) => {
        await page.hover(selector);
        // De basis heeft een overgang van 0,15s; wacht tot de kleur is aangekomen.
        await page
          .waitForFunction((s, kleur) => getComputedStyle(document.querySelector(s)).backgroundColor === kleur, { timeout: 800 }, selector, verwacht)
          .catch(() => {});
        return page.evaluate((s) => getComputedStyle(document.querySelector(s)).backgroundColor, selector);
      };
      assert.equal(await bij("button.proef:not(.actief)", "rgb(1, 2, 3)"), "rgb(1, 2, 3)", "de hover van de klasse verliest van de basis");
      assert.equal(await bij("button.proef.actief", "rgb(4, 5, 6)"), "rgb(4, 5, 6)", "de klasse met toestand verliest van de hover van de basis");
    } finally {
      await page.close();
    }
  });
});

describe("zwevende vlakken (1.4.11)", () => {
  for (const schema of ["light", "dark"]) {
    test(`tooltip en themapaneel hebben dezelfde rand van minstens 3:1 (${schema})`, async () => {
      // Het diagram heeft een knop met data-tooltip; zonder zo'n element maakt tooltip.js geen ballon.
      const page = await open(`/onderdelen/diagram/?scheme=${schema}`);
      try {
        const vlakken = await page.evaluate(() => {
          const stijl = (selector) => {
            const element = document.querySelector(selector);
            if (!element) return null;
            const s = getComputedStyle(element);
            return { rand: s.borderTopColor, breedte: s.borderTopWidth, vlak: s.backgroundColor };
          };
          return {
            tooltip: stijl(".tooltip"),
            themapaneel: stijl(".theme-options"),
            pagina: getComputedStyle(document.body).backgroundColor,
          };
        });
        const bevindingen = [];
        for (const naam of ["tooltip", "themapaneel"]) {
          const vlak = vlakken[naam];
          if (!vlak) {
            bevindingen.push(`${naam}: niet in de pagina`);
            continue;
          }
          if (vlak.breedte === "0px") bevindingen.push(`${naam}: geen rand`);
          if (vlak.rand !== vlakken.tooltip?.rand) bevindingen.push(`${naam}: rand ${vlak.rand} wijkt af van de tooltip`);
          for (const [tegen, kleur] of [["het vlak", vlak.vlak], ["de pagina", vlakken.pagina]]) {
            const verhouding = await contrast(page, vlak.rand, kleur);
            if (verhouding < 3) bevindingen.push(`${naam}: rand tegen ${tegen} ${verhouding.toFixed(2)}:1`);
          }
        }
        assert.deepEqual(bevindingen, []);
      } finally {
        await page.close();
      }
    });
  }
});

describe("iconen van links bij geforceerde kleuren (1.4.1)", () => {
  test("het slot en het externe-linkicoon blijven zichtbaar in forced-colors", async () => {
    const nieuwVenster = BUILDS.findIndex((build) => build.nieuwVenster);
    assert.notEqual(nieuwVenster, -1, "geen build met new_window: true");
    const page = await open("/onderdelen/links/", { build: nieuwVenster });
    try {
      await page.emulateMediaFeatures([{ name: "forced-colors", value: "active" }]);
      const uitslag = await page.evaluate(() => {
        const achtergrond = (selector) => {
          const link = document.querySelector(selector);
          return link ? getComputedStyle(link, "::after").backgroundColor : null;
        };
        const tekst = getComputedStyle(document.body);
        return {
          pagina: tekst.backgroundColor,
          tekst: tekst.color,
          slot: achtergrond('main a[data-link="private"]'),
          extern: achtergrond('main a[target="_blank"][rel~="external"]:not([data-link="private"])'),
        };
      });
      assert.ok(uitslag.slot && uitslag.extern, "geen besloten of externe link op de pagina");
      for (const icoon of ["slot", "extern"]) {
        assert.notEqual(uitslag[icoon], uitslag.pagina, `het ${icoon}icoon heeft de kleur van de pagina (${uitslag.pagina})`);
        assert.equal(uitslag[icoon], uitslag.tekst, `het ${icoon}icoon heeft niet de tekstkleur van het systeem`);
      }
    } finally {
      await page.close();
    }
  });
});

describe("rechterkolom naast de tekst", () => {
  // Het breekpunt zelf staat hier niet vast: staat de kolom onder de tekst, dan is er niets te meten.
  for (const breedte of [960, 1024, 1100, 1280, 1440]) {
    test(`is minstens 14rem breed, eindigt rechts gelijk met Zoeken en laat de tekstkolom intact bij ${breedte}px`, async () => {
      const page = await open("/onderdelen/lange-pagina/", { breedte });
      try {
        const m = await page.evaluate(() => {
          const wortel = document.documentElement;
          const rem = parseFloat(getComputedStyle(wortel).fontSize);
          const aside = document.querySelector("main > article > .page-aside").getBoundingClientRect();
          const tekst = document.querySelector("main > article > .article-text").getBoundingClientRect();
          const zoeken = document.querySelector("header .search-trigger-text").getBoundingClientRect();
          return {
            rem,
            aside: aside.width,
            vanZoeken: aside.right - zoeken.right,
            tekst: tekst.width,
            maxTekst: parseFloat(getComputedStyle(wortel).getPropertyValue("--article-max-width")),
            naast: aside.left >= tekst.right - 1,
            overloop: wortel.scrollWidth - wortel.clientWidth,
          };
        });
        assert.ok(m.overloop <= 1, `horizontale overloop van ${m.overloop}px`);
        if (breedte >= 1100) assert.ok(m.naast, "de kolom staat niet naast de tekst");
        if (m.naast) assert.ok(m.aside >= 14 * m.rem - 0.5, `de kolom is ${m.aside}px (${(m.aside / m.rem).toFixed(1)}rem)`);
        if (m.naast) assert.ok(Math.abs(m.vanZoeken) <= 1, `de kolom eindigt ${m.vanZoeken.toFixed(1)}px naast Zoeken in de kop`);
        if (breedte >= 1280) assert.equal(m.tekst, m.maxTekst, "de tekstkolom is niet meer zo breed als --article-max-width");
      } finally {
        await page.close();
      }
    });
  }
});

describe("knop naar boven bij de rechterkolom (2.4.11)", () => {
  // De lange pagina, aangepast tot elke vorm van de rechterkolom.
  const VARIANTEN = {
    "lange inhoudsopgave": () => {},
    "korte inhoudsopgave": () => [...document.querySelectorAll("#toc > ul > li")].slice(2).forEach((li) => li.remove()),
    "alleen relevante links": () => document.getElementById("toc").remove(),
    "brede pagina": () => document.querySelector("main > article").classList.add("wide"),
    "zonder rechterkolom": () => document.querySelector("main > article > .page-aside").remove(),
  };
  const STANDEN = [
    { breedte: 800, hoogte: 600 },
    { breedte: 960, hoogte: 600 },
    { breedte: 1024, hoogte: 600 },
    { breedte: 1024, hoogte: 900 },
    { breedte: 1280, hoogte: 600 },
    { breedte: 1280, hoogte: 900 },
    { breedte: 1440, hoogte: 600 },
    { breedte: 1440, hoogte: 900 },
    { breedte: 1440, hoogte: 900, wortel: 32 },
    { breedte: 1920, hoogte: 1080, wortel: 32 },
  ];

  for (const { breedte, hoogte, wortel } of STANDEN) {
    const stand = `${breedte}x${hoogte}${wortel ? `, ${wortel}px basistekst` : ""}`;
    test(`staat in de kolom, rechts gelijk met Zoeken en onder de inhoudsopgave, anders rechtsonder (${stand})`, async () => {
      const bevindingen = [];
      for (const [variant, pasAan] of Object.entries(VARIANTEN)) {
        const page = await open("/onderdelen/lange-pagina/", { breedte, hoogte, wortel });
        try {
          await page.evaluate(pasAan);
          // Van net na het verschijnen van de knop tot onderaan, waar de voet in beeld komt.
          const metingen = await page.evaluate(async () => {
            const knop = document.querySelector("a.back-to-top");
            const kolom = document.querySelector("main > article > .page-aside");
            const tekst = document.querySelector("main > article > .article-text");
            const zoeken = document.querySelector("header .search-trigger-text");
            const max = document.documentElement.scrollHeight - innerHeight;
            const uit = [];
            for (const y of [innerHeight + 50, max / 2, max - 200, max]) {
              window.scrollTo({ top: y, behavior: "instant" });
              await new Promise((klaar) => requestAnimationFrame(() => requestAnimationFrame(klaar)));
              const k = knop.getBoundingClientRect();
              const a = kolom?.getBoundingClientRect();
              uit.push({
                y: Math.round(y),
                getoond: !knop.hidden,
                naast: !!a && a.left >= tekst.getBoundingClientRect().right - 1,
                vanZoeken: a ? k.right - zoeken.getBoundingClientRect().right : null,
                inKolom: !!a && k.left >= a.left - 1 && k.right <= a.right + 1,
                rechts: document.documentElement.clientWidth - k.right,
                marge: 1.5 * parseFloat(getComputedStyle(document.documentElement).fontSize),
                eronder: a ? k.top - a.bottom : null,
              });
            }
            return uit;
          });
          for (const m of metingen) {
            const waar = `${variant}, ${m.y}px gescrold`;
            if (!m.getoond) {
              bevindingen.push(`${waar}: de knop is verborgen`);
            } else if (m.naast) {
              if (Math.abs(m.vanZoeken) > 1) bevindingen.push(`${waar}: de rechterrand van de knop ligt ${m.vanZoeken.toFixed(1)}px naast die van Zoeken in de kop`);
              if (!m.inKolom) bevindingen.push(`${waar}: de knop steekt buiten de kolom`);
              // De focusring: 2px offset, 2px dik, plus de strook in paginakleur.
              if (m.eronder < 6) bevindingen.push(`${waar}: de knop staat ${m.eronder.toFixed(1)}px onder de kolom, verwacht minstens 6`);
            } else if (Math.abs(m.rechts - m.marge) > 1) {
              bevindingen.push(`${waar}: de knop staat ${m.rechts.toFixed(1)}px van de rechterrand, verwacht ${m.marge}`);
            }
          }
        } finally {
          await page.close();
        }
      }
      assert.deepEqual(bevindingen, []);
    });
  }
});

describe("knop naar boven bij focus (1.4.11)", () => {
  // In donker is --color-primary licht, standaard en bij een site die het
  // token overschrijft. Wisselde de vulling bij focus naar --color-text, dan
  // was dat 1,3:1 tegen de rusttoestand. De ring is de aanduiding; de
  // vulling blijft.
  const PRIMARY = { "theme-standaard": null, "lichte primary in donker": "light-dark(#007bc7, #80d5fc)" };

  for (const voorkeur of ["light", "dark"]) {
    for (const [naam, primary] of Object.entries(PRIMARY)) {
      test(`de vulling wisselt niet en de ring haalt 3:1 tegen de pagina (${voorkeur}, ${naam})`, async () => {
        const page = await open("/onderdelen/lange-pagina/", { voorkeur });
        try {
          const m = await page.evaluate(async (primary) => {
            if (primary) document.documentElement.style.setProperty("--color-primary", primary);
            window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
            const knop = document.querySelector("a.back-to-top");
            const tot = performance.now() + 2000;
            await new Promise((klaar, faal) => {
              const kijk = () => {
                if (!knop.hidden) klaar();
                else if (performance.now() > tot) faal(new Error("a.back-to-top verschijnt niet na onderaan scrollen"));
                else requestAnimationFrame(kijk);
              };
              kijk();
            });
            const rust = getComputedStyle(knop).backgroundColor;
            knop.focus();
            // .button heeft een transitie op alles; meet de eindtoestand.
            for (const animatie of knop.getAnimations()) animatie.finish();
            const stijl = getComputedStyle(knop);
            return {
              rust,
              focus: stijl.backgroundColor,
              tekst: stijl.color,
              zichtbaar: knop.matches(":focus-visible"),
              ring: stijl.outlineColor,
              ringDik: parseFloat(stijl.outlineWidth),
              // Via een element, zodat light-dark() uit de tokens is opgelost.
              pagina: (() => {
                const proef = document.body.appendChild(document.createElement("div"));
                proef.style.backgroundColor = "var(--color-bg-page)";
                const kleur = getComputedStyle(proef).backgroundColor;
                proef.remove();
                return kleur;
              })(),
            };
          }, primary);
          assert.ok(m.zichtbaar, "de knop krijgt geen :focus-visible");
          assert.equal(m.focus, m.rust, "de vulling wisselt bij focus");
          assert.ok(m.ringDik >= 2, `de ring is ${m.ringDik}px`);
          const c = await contrast(page, m.ring, m.pagina);
          assert.ok(c >= 3, `de ring haalt ${c.toFixed(2)}:1 tegen de pagina`);
          const t = await contrast(page, m.tekst, m.focus);
          assert.ok(t >= 4.5, `de tekst haalt bij focus ${t.toFixed(2)}:1 tegen de vulling`);
        } finally {
          await page.close();
        }
      });
    }
  }
});

describe("brede pagina (wide)", () => {
  // Het artikel loopt over de volle breedte, de lopende tekst niet: die is zo
  // breed als twee van de drie kaartkolommen (card-grid.css), en nooit breder
  // dan de tekstkolom.
  for (const breedte of [800, 1024, 1280, 1440]) {
    test(`lopende tekst blijft op leesbreedte bij ${breedte}px`, async () => {
      const page = await open("/onderdelen/zonder-inhoudsopgave/", { breedte });
      try {
        const m = await page.evaluate(() => {
          const wortel = document.documentElement;
          const rem = parseFloat(getComputedStyle(wortel).fontSize);
          const tekst = document.querySelector("main > article.wide > .article-text");
          const alinea = tekst.querySelector(":scope > p");
          const kop = tekst.querySelector(":scope > h2");
          return {
            rem,
            artikel: tekst.getBoundingClientRect().width,
            alinea: alinea.getBoundingClientRect().width,
            kop: kop.getBoundingClientRect().width,
            maxTekst: parseFloat(getComputedStyle(wortel).getPropertyValue("--article-max-width")),
          };
        });
        const tweeKolommen = (m.artikel - 2 * m.rem) * (2 / 3) + m.rem;
        const verwacht = Math.min(m.maxTekst, m.artikel, breedte >= 1024 ? tweeKolommen : Infinity);
        assert.ok(Math.abs(m.alinea - verwacht) < 1, `alinea ${m.alinea}px, verwacht ${verwacht.toFixed(1)}px`);
        assert.ok(Math.abs(m.kop - verwacht) < 1, `kop ${m.kop}px, verwacht ${verwacht.toFixed(1)}px`);
        if (breedte >= 1024) assert.ok(m.artikel > m.maxTekst, `het artikel is maar ${m.artikel}px breed`);
      } finally {
        await page.close();
      }
    });
  }
});

describe("kaarten (1.4.3)", () => {
  for (const schema of ["light", "dark"]) {
    test(`de titel van een kaart heeft de linkkleur en minstens 4,5:1 tegen de achtergrond (${schema})`, async () => {
      const page = await open(`/?scheme=${schema}`);
      try {
        const kleuren = await page.evaluate(() => {
          const titel = document.querySelector(".card header a");
          if (!titel) return null;
          // Een gewone link in de tekst is de maat voor "de linkkleur".
          const proef = document.createElement("a");
          proef.href = "#";
          document.querySelector("main").append(proef);
          const link = getComputedStyle(proef).color;
          proef.remove();
          let achtergrond = "";
          for (let el = titel; el; el = el.parentElement) {
            const kleur = getComputedStyle(el).backgroundColor;
            if (kleur !== "rgba(0, 0, 0, 0)") {
              achtergrond = kleur;
              break;
            }
          }
          return { titel: getComputedStyle(titel).color, link, achtergrond };
        });
        assert.ok(kleuren, "geen kaart op de homepage");
        assert.equal(kleuren.titel, kleuren.link, "de kaarttitel heeft niet de kleur van een gewone link");
        const verhouding = await contrast(page, kleuren.titel, kleuren.achtergrond);
        assert.ok(verhouding >= 4.5, `${verhouding.toFixed(2)}:1`);
      } finally {
        await page.close();
      }
    });
  }
});

describe("skip-link", () => {
  for (const wortel of [16, 32]) {
    test(`staat buiten beeld tot de focus erop komt, ook bij ${wortel}px basistekst`, async () => {
      const page = await open("/", { wortel });
      try {
        // De hoogte is geen heel getal: staat de onderrand precies op 0, dan toont de afronding een streep.
        const verborgen = await page.evaluate(() => document.querySelector(".skip-link").getBoundingClientRect().bottom);
        assert.ok(verborgen <= -1, `de onderrand staat op ${verborgen}px; verwacht minstens 1px boven het beeld`);
        await page.keyboard.press("Tab");
        const staat = await page.evaluate(() => {
          const link = document.activeElement;
          const vak = link.getBoundingClientRect();
          const bovenaan = (x, y) => document.elementFromPoint(x, y) === link;
          return {
            skipLink: link.classList.contains("skip-link"),
            links: vak.left,
            boven: vak.top,
            onbedekt: [[vak.left + 1, vak.top + 1], [vak.right - 1, vak.bottom - 1], [(vak.left + vak.right) / 2, (vak.top + vak.bottom) / 2]].every(([x, y]) => bovenaan(x, y)),
          };
        });
        assert.ok(staat.skipLink, "de eerste Tab komt niet op de skip-link");
        assert.ok(staat.links >= 0 && staat.boven >= 0, `de skip-link staat bij focus op ${staat.links},${staat.boven}`);
        assert.ok(staat.onbedekt, "de skip-link wordt bij focus deels bedekt");
      } finally {
        await page.close();
      }
    });
  }
});

describe("kruimelpad in de voet", () => {
  for (const breedte of [1280, 375]) {
    test(`de eerste link staat op de linkerrand van de rest van de voet bij ${breedte}px`, async () => {
      const page = await open("/onderdelen/lange-pagina/", { breedte });
      try {
        const x = await page.evaluate(() => ({
          voet: document.querySelector("body > footer .page-meta").getBoundingClientRect().left,
          link: document.querySelector("body > footer .breadcrumb a").getBoundingClientRect().left,
        }));
        assert.ok(Math.abs(x.link - x.voet) < 0.5, `de link staat op ${x.link}px, de voet op ${x.voet}px`);
      } finally {
        await page.close();
      }
    });

    test(`1.5rem tussen het kruimelpad en de rest van de voet bij ${breedte}px`, async () => {
      const page = await open("/onderdelen/lange-pagina/", { breedte });
      try {
        const ruimte = await page.evaluate(() => {
          const meta = document.querySelector("body > footer .page-meta");
          return meta.nextElementSibling.getBoundingClientRect().top - meta.getBoundingClientRect().bottom;
        });
        assert.ok(Math.abs(ruimte - 24) < 0.5, `${ruimte}px onder het kruimelpad`);
      } finally {
        await page.close();
      }
    });
  }
});

describe("externe links in de afdruk", () => {
  const linksOp = (page) =>
    page.evaluate(() =>
      [...document.querySelectorAll("main a[href]")].map((a) => {
        const stijl = getComputedStyle(a, "::after");
        return {
          href: a.getAttribute("href"),
          rel: a.getAttribute("rel") ?? "",
          private: a.getAttribute("data-link"),
          content: stijl.content,
          mask: stijl.maskImage,
          display: stijl.display,
        };
      }),
    );
  const isExtern = (link) => /\bexternal\b/.test(link.rel);
  const isBesloten = (link) => link.private === "private";

  for (const [i, build] of BUILDS.entries()) {
    test(`een externe of besloten link toont zijn URL zonder icoon (${build.naam})`, async () => {
      const page = await open("/onderdelen/links/", { build: i, afdruk: true });
      try {
        const links = await linksOp(page);
        const extern = links.filter(isExtern);
        assert.ok(extern.some((link) => !isBesloten(link)), "geen gewone externe link op de pagina");
        assert.ok(extern.some(isBesloten), "geen besloten link op de pagina");
        const bevindingen = [];
        for (const link of extern) {
          if (link.content !== `" (${link.href})"`) bevindingen.push(`${link.href}: content ${link.content}`);
          if (link.mask !== "none") bevindingen.push(`${link.href}: icoon (mask-image) blijft staan`);
          if (link.display !== "inline") bevindingen.push(`${link.href}: display ${link.display}`);
        }
        assert.deepEqual(bevindingen, []);
      } finally {
        await page.close();
      }
    });

    test(`een interne link krijgt geen URL achter zich (${build.naam})`, async () => {
      const page = await open("/onderdelen/links/", { build: i, afdruk: true });
      try {
        const intern = (await linksOp(page)).filter((link) => !isExtern(link));
        assert.ok(intern.length > 0, "geen interne links op de pagina");
        assert.deepEqual(intern.filter((link) => link.content !== "none" && link.content !== "normal").map((link) => link.href), []);
      } finally {
        await page.close();
      }
    });
  }

  test("op het scherm houdt een externe link in een nieuw venster zijn icoon", async () => {
    const nieuwVenster = BUILDS.findIndex((build) => build.nieuwVenster);
    assert.notEqual(nieuwVenster, -1, "geen build met new_window: true");
    const page = await open("/onderdelen/links/", { build: nieuwVenster });
    try {
      const extern = (await linksOp(page)).filter((link) => isExtern(link) && !isBesloten(link));
      assert.ok(extern.length > 0, "geen gewone externe link op de pagina");
      assert.deepEqual(extern.filter((link) => link.mask === "none").map((link) => link.href), []);
    } finally {
      await page.close();
    }
  });
});

describe("tabellen in de afdruk", () => {
  test("een tabel met data-print-together krijgt break-inside: avoid in de afdruk, een andere tabel niet", async () => {
    const page = await open("/", { afdruk: true });
    try {
      const breekt = await page.evaluate(() => {
        // De exampleSite heeft geen tabel met dit attribuut; zo'n tabel zet render-table.html
        // of de shortcode table-without-header neer.
        const zetTabel = (id, bijeen) => {
          const wikkel = document.createElement("div");
          wikkel.className = "table-wrap";
          const tabel = document.createElement("table");
          tabel.id = id;
          if (bijeen) tabel.setAttribute("data-print-together", "");
          wikkel.append(tabel);
          document.querySelector("main").append(wikkel);
          return getComputedStyle(tabel).breakInside;
        };
        return { bijeen: zetTabel("bijeen", true), gewoon: zetTabel("gewoon", false) };
      });
      assert.deepEqual(breekt, { bijeen: "avoid", gewoon: "auto" });
    } finally {
      await page.close();
    }
  });
});

describe("diagram in de afdruk", () => {
  const welke = (page) =>
    page.evaluate(() => {
      const toon = (selector) => [...document.querySelectorAll(selector)].map((img) => getComputedStyle(img).display);
      return { licht: toon(".mermaid-img--light"), donker: toon(".mermaid-img--dark") };
    });

  for (const [naam, route, voorkeur] of [
    ["data-scheme dark", "/onderdelen/diagram/?scheme=dark", null],
    ["prefers-color-scheme dark", "/onderdelen/diagram/", "dark"],
  ]) {
    test(`toont altijd de lichte variant, ook bij ${naam}`, async () => {
      const page = await open(route, { afdruk: true, voorkeur });
      try {
        const { licht, donker } = await welke(page);
        assert.ok(licht.length > 0, "geen diagram op de pagina");
        assert.deepEqual([...new Set(licht)], ["block"], "de lichte variant is verborgen");
        assert.deepEqual([...new Set(donker)], ["none"], "de donkere variant staat zichtbaar");
      } finally {
        await page.close();
      }
    });
  }

  test("op het scherm volgt het diagram wel het donkere schema", async () => {
    const page = await open("/onderdelen/diagram/?scheme=dark");
    try {
      const { licht, donker } = await welke(page);
      assert.deepEqual([...new Set(licht)], ["none"]);
      assert.deepEqual([...new Set(donker)], ["block"]);
    } finally {
      await page.close();
    }
  });
});

describe("bodytekst in dark (1.4.3)", () => {
  test("is een tint zachter dan de koppen en haalt 4,5:1 op elke achtergrond waarop hij staat", async () => {
    const page = await open("/?scheme=dark");
    try {
      const uitslag = await page.evaluate(() => {
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        const lees = () => Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3));
        const lum = (kanalen) => {
          const [x, y, z] = kanalen.map((n) => {
            const c = n / 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * x + 0.7152 * y + 0.0722 * z;
        };
        const token = (naam) => {
          const el = document.createElement("div");
          el.style.color = `var(${naam})`;
          document.body.appendChild(el);
          const kleur = getComputedStyle(el).color;
          el.remove();
          return kleur;
        };
        const tekst = getComputedStyle(document.body).color;
        const koppen = token("--color-text-heading");
        const pagina = token("--color-bg-page");
        // Eerst de pagina, dan het vlak erover: de hero is half doorzichtig.
        const samengesteld = (vlak) => {
          canvas.clearRect(0, 0, 1, 1);
          canvas.fillStyle = pagina;
          canvas.fillRect(0, 0, 1, 1);
          canvas.fillStyle = vlak;
          canvas.fillRect(0, 0, 1, 1);
          return lees();
        };
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = tekst;
        canvas.fillRect(0, 0, 1, 1);
        const tekstLum = lum(lees());
        const verhoudingen = {};
        for (const naam of ["bg-page", "bg-muted", "bg-light", "bg-info", "bg-success", "bg-warning", "bg-danger", "bg-hero", "surface"]) {
          const [a, b] = [tekstLum, lum(samengesteld(token(`--color-${naam}`)))].sort((p, q) => q - p);
          verhoudingen[naam] = Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
        }
        return { tekst, koppen, verhoudingen };
      });
      assert.notEqual(uitslag.tekst, uitslag.koppen, "bodytekst en koppen hebben dezelfde kleur");
      const onder = Object.entries(uitslag.verhoudingen).filter(([, v]) => v < 4.5);
      assert.deepEqual(onder, [], JSON.stringify(uitslag.verhoudingen));
      console.log("contrast bodytekst dark:", JSON.stringify(uitslag.verhoudingen));
    } finally {
      await page.close();
    }
  });
});

describe("tooltip dicht bij zijn element", () => {
  test("de ballon staat hooguit 2px van het element en de brug dekt het gat", async () => {
    const page = await open("/onderdelen/diagram/");
    try {
      const knop = await page.$(".mermaid-download");
      assert.ok(knop, "geen .mermaid-download");
      await knop.hover();
      const maat = await page.evaluate(() => {
        const ballon = document.querySelector("body > .tooltip");
        const knop = document.querySelector(".mermaid-download").getBoundingClientRect();
        const b = ballon.getBoundingClientRect();
        const brug = getComputedStyle(ballon, "::before").height;
        return { hidden: ballon.hidden, onder: b.top - knop.bottom, boven: knop.top - b.bottom, brug };
      });
      assert.equal(maat.hidden, false);
      const gat = Math.min(Math.abs(maat.onder), Math.abs(maat.boven));
      assert.ok(gat <= 2.5, `gat van ${gat}px`);
      assert.ok(parseFloat(maat.brug) >= gat - 0.5, `brug ${maat.brug} dekt het gat van ${gat}px niet`);
    } finally {
      await page.close();
    }
  });
});

describe("hero op een smal scherm", () => {
  const meet = (page) =>
    page.evaluate(() => {
      const img = document.querySelector(".hero img");
      return {
        weergave: getComputedStyle(img).display,
        bron: img.currentSrc,
        hoogte: document.querySelector(".hero").getBoundingClientRect().height,
        inhoud: document.querySelector(".hero .content").getBoundingClientRect().height,
        overloop: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });

  test("onder 550px is de foto verborgen en laadt alleen de mini-versie", async () => {
    const page = await open("/", { breedte: 400 });
    try {
      const m = await meet(page);
      assert.equal(m.weergave, "none");
      const groot = await page.evaluate(() =>
        performance.getEntriesByType("resource").filter((e) => e.initiatorType === "img" && e.encodedBodySize > 20000).map((e) => e.name),
      );
      assert.deepEqual(groot, [], `groot beeld geladen: ${m.bron}`);
      assert.ok(m.overloop <= 1, `overloop ${m.overloop}px`);
      assert.ok(m.hoogte >= m.inhoud, "de hero is lager dan zijn tekst");
    } finally {
      await page.close();
    }
  });

  test("vanaf 550px staat de foto er en is de hero minstens 300px hoog", async () => {
    const page = await open("/", { breedte: 700 });
    try {
      const m = await meet(page);
      assert.equal(m.weergave, "block");
      assert.ok(m.hoogte >= 300, `hoogte ${m.hoogte}px`);
    } finally {
      await page.close();
    }
  });

  for (const breedte of [700, 1440]) {
    test(`het tekstblok staat verticaal in het midden van de hero (${breedte}px breed)`, async () => {
      const page = await open("/", { breedte });
      try {
        const { boven, onder } = await page.evaluate(() => {
          const h = document.querySelector(".hero").getBoundingClientRect();
          const c = document.querySelector(".hero .content").getBoundingClientRect();
          return { boven: c.top - h.top, onder: h.bottom - c.bottom };
        });
        assert.ok(Math.abs(boven - onder) <= 2, `${Math.round(boven)}px boven en ${Math.round(onder)}px onder het tekstblok`);
      } finally {
        await page.close();
      }
    });
  }
});

describe("opmaak uit moza", () => {
  test("een knop met een lang woord breekt af in plaats van buiten zijn vak te lopen", async () => {
    const page = await open("/", { breedte: 320 });
    try {
      const breedte = await page.evaluate(() => {
        const vak = document.createElement("div");
        vak.style.width = "200px";
        vak.innerHTML = '<a class="button" href="#">Toetsingskaderondersteuningsdocumentatie</a>';
        document.body.appendChild(vak);
        return vak.firstChild.getBoundingClientRect().width;
      });
      assert.ok(breedte <= 200.5, `knop ${breedte}px breed`);
    } finally {
      await page.close();
    }
  });

  for (const schema of ["light", "dark"]) {
    test(`een knop in een infoblok steekt af tegen het vlak, ook bij hover en focus (${schema})`, async () => {
      const page = await open(`/?scheme=${schema}`);
      try {
        await page.evaluate(() => {
          const blok = document.createElement("div");
          blok.className = "callout";
          blok.innerHTML = '<a class="button" id="proefknop" href="#">Lees verder</a>';
          document.querySelector("main").append(blok);
        });
        await page.addStyleTag({ content: "#proefknop { transition: none !important }" });
        const bevindingen = [];
        const meet = async (toestand) => {
          const { vlak, achter, rand, tekst } = await page.$eval("#proefknop", (knop) => {
            const s = getComputedStyle(knop);
            const vlak = getComputedStyle(knop.parentElement).backgroundColor;
            const doorzichtig = s.backgroundColor === "rgba(0, 0, 0, 0)";
            return { vlak, achter: doorzichtig ? vlak : s.backgroundColor, rand: s.borderTopColor, tekst: s.color };
          });
          const vorm = Math.max(await contrast(page, achter, vlak), await contrast(page, rand, vlak));
          const leesbaar = await contrast(page, tekst, achter);
          if (vorm < 3) bevindingen.push(`${toestand}: knop tegen het vlak ${vorm.toFixed(2)}:1`);
          if (leesbaar < 4.5) bevindingen.push(`${toestand}: tekst ${leesbaar.toFixed(2)}:1`);
        };
        await meet("rust");
        await page.hover("#proefknop");
        await meet("hover");
        await page.mouse.move(0, 0);
        await page.keyboard.press("Tab");
        await page.$eval("#proefknop", (el) => el.focus());
        await meet("focus");
        assert.deepEqual(bevindingen, []);
      } finally {
        await page.close();
      }
    });
  }

  test("opeenvolgende citaten wisselen van hoek", async () => {
    const page = await open("/", { breedte: 1280 });
    try {
      const hoeken = await page.evaluate(() => {
        const vak = document.createElement("div");
        vak.innerHTML = "<blockquote>a</blockquote><blockquote>b</blockquote><blockquote>c</blockquote>";
        document.body.appendChild(vak);
        return [...vak.children].map((el) => getComputedStyle(el).borderRadius);
      });
      assert.notEqual(hoeken[0], hoeken[1], hoeken.join(" | "));
      assert.notEqual(hoeken[1], hoeken[2], hoeken.join(" | "));
    } finally {
      await page.close();
    }
  });

  test("een kaartenraster in de artikelkolom heeft hooguit twee kolommen", async () => {
    const page = await open("/onderdelen/lange-woorden/", { breedte: 1280 });
    try {
      const kolommen = await page.evaluate(() => {
        const tekst = document.querySelector("article:not(.wide) .article-text");
        const raster = document.createElement("ul");
        raster.className = "card-grid";
        raster.innerHTML = "<li>a</li><li>b</li><li>c</li>";
        tekst.appendChild(raster);
        return getComputedStyle(raster).gridTemplateColumns.split(" ").length;
      });
      assert.equal(kolommen, 2);
    } finally {
      await page.close();
    }
  });
});

// Ook opmaak die een site zelf schrijft, zoals toetsingskader-archiefwet doet.
describe("links in eigen opmaak (1.4.1)", () => {
  test("een link in een figcaption of caption is onderstreept", async () => {
    const page = await open("/onderdelen/lange-pagina/");
    try {
      const lijnen = await page.evaluate(() => {
        const artikel = document.querySelector("main .article-text");
        artikel.insertAdjacentHTML(
          "beforeend",
          '<figure><img alt="" src="data:,"><figcaption>Bron: <a href="#a">een rapport</a></figcaption></figure>' +
            '<table><caption>Zie ook <a href="#b">de bijlage</a></caption><tr><td>1</td></tr></table>',
        );
        return [...artikel.querySelectorAll('a[href="#a"], a[href="#b"]')].map((a) => getComputedStyle(a).textDecorationLine);
      });
      assert.deepEqual(lijnen, ["underline", "underline"]);
    } finally {
      await page.close();
    }
  });

  test("een bronterm heeft de stippellijn, ook als eigen <a class=ref-term>", async () => {
    const page = await open("/onderdelen/lange-pagina/");
    try {
      const termen = await page.evaluate(() => {
        const artikel = document.querySelector("main .article-text");
        artikel.insertAdjacentHTML("beforeend", '<p><span class="ref-wrapper"><a href="#fn:1" class="ref-term">eigen term</a></span></p>');
        return [...artikel.querySelectorAll(".ref-wrapper .ref-term")].map((term) => {
          const s = getComputedStyle(term);
          return `${term.tagName.toLowerCase()} ${s.textDecorationLine} ${s.textDecorationStyle}`;
        });
      });
      assert.ok(termen.some((t) => t.startsWith("button ")), "geen bronterm van het theme op de pagina");
      assert.deepEqual(termen.filter((t) => !t.endsWith(" underline dotted")), []);
    } finally {
      await page.close();
    }
  });
});

describe("iconen in infoblokken (1.4.11)", () => {
  for (const schema of ["light", "dark"]) {
    test(`een waarschuwing heeft een eigen icoon met 3:1 tegen het vlak, net als info (${schema})`, async () => {
      const page = await open(`/onderdelen/lange-pagina/?scheme=${schema}`);
      try {
        const blokken = await page.$$eval(".callout", (els) =>
          els.map((el) => {
            const svg = el.querySelector(":scope > header > svg");
            return {
              variant: ["info", "warning", "success", "danger"].find((v) => el.classList.contains(v)) ?? "",
              icoon: svg ? svg.innerHTML.replace(/\s+/g, " ").trim() : null,
              kleur: svg ? getComputedStyle(svg).color : null,
              vlak: getComputedStyle(el).backgroundColor,
            };
          }),
        );
        const per = (variant) => blokken.filter((b) => b.variant === variant);
        assert.ok(per("warning").length >= 2 && per("info").length >= 2, JSON.stringify(blokken));
        const iconen = (variant) => [...new Set(per(variant).map((b) => b.icoon))];
        assert.equal(iconen("warning").length, 1, `waarschuwingen zonder of met verschillende iconen: ${JSON.stringify(iconen("warning"))}`);
        assert.ok(iconen("warning")[0], "een waarschuwing zonder icoon");
        assert.notEqual(iconen("warning")[0], iconen("info")[0], "de waarschuwing heeft het info-icoon");
        assert.deepEqual([...per("success"), ...per("danger")].filter((b) => b.icoon), [], "succes of gevaar met een icoon");
        for (const b of [...per("info"), ...per("warning")]) {
          const verhouding = await contrast(page, b.kleur, b.vlak);
          assert.ok(verhouding >= 3, `${b.variant}: icoon ${b.kleur} op ${b.vlak} haalt ${verhouding.toFixed(2)}:1`);
        }
      } finally {
        await page.close();
      }
    });
  }
});

describe("terugverwijzingen in de voetnoten (2.5.8)", () => {
  test("elke terugverwijzing is minstens 24 bij 24 px", async () => {
    const page = await open("/onderdelen/lange-pagina/");
    try {
      const maten = await page.$$eval("a.footnote-backref", (els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { tekst: el.textContent.trim(), breedte: r.width, hoogte: r.height };
        }),
      );
      assert.ok(maten.length >= 3, `verwacht een voetnoot met meer terugverwijzingen, gevonden: ${maten.length}`);
      const klein = maten.filter((m) => m.breedte < 24 || m.hoogte < 24);
      assert.deepEqual(klein, [], `terugverwijzingen onder 24x24 px: ${JSON.stringify(klein)}`);
    } finally {
      await page.close();
    }
  });
});

describe("knop in de rechterkolom (1.4.11)", () => {
  for (const voorkeur of ["light", "dark"]) {
    test(`de focusring ligt binnen de knop en contrasteert 3:1 met de vulling (${voorkeur})`, async () => {
      const page = await open("/onderdelen/lange-pagina/", { voorkeur });
      try {
        // Het voorbeeld heeft geen knop in de kolom; een site zet er een via toc-extra.
        await page.evaluate(() => {
          const knop = Object.assign(document.createElement("a"), { href: "#", className: "button", textContent: "Download" });
          document.querySelector("main > article > .page-aside").prepend(knop);
          const stijl = document.createElement("style");
          stijl.textContent = "*, *::before, *::after { transition: none !important }";
          document.head.append(stijl);
        });
        await page.focus("main > article > .page-aside > a.button");
        await page.keyboard.down("Shift");
        await page.keyboard.press("Tab");
        await page.keyboard.up("Shift");
        await page.keyboard.press("Tab");
        const m = await page.evaluate(() => {
          const el = document.activeElement;
          const s = getComputedStyle(el);
          return { knop: el.matches(".page-aside a.button:focus-visible"), breedte: parseFloat(s.outlineWidth), offset: parseFloat(s.outlineOffset), ring: s.outlineColor, vulling: s.backgroundColor };
        });
        assert.ok(m.knop, "de knop heeft geen :focus-visible");
        assert.ok(-m.offset >= m.breedte, `de ring (${m.breedte}px op ${m.offset}px) steekt buiten de knop, half op de pagina`);
        const verhouding = await contrast(page, m.ring, m.vulling);
        assert.ok(verhouding >= 3, `ring ${m.ring} op vulling ${m.vulling}: ${verhouding.toFixed(2)}:1`);
      } finally {
        await page.close();
      }
    });
  }
});

describe("inhoudsopgave: waar je bent (1.3.1)", () => {
  test("de gemarkeerde link heeft aria-current, en alleen die", async () => {
    const page = await open("/onderdelen/lange-pagina/");
    try {
      await page.evaluate(() => document.querySelectorAll("main h2[id]")[2].scrollIntoView());
      await page.waitForFunction(() => document.querySelector("#toc a.active"));
      const m = await page.evaluate(() => ({
        actief: [...document.querySelectorAll("#toc a.active")].map((a) => a.getAttribute("href")),
        current: [...document.querySelectorAll("#toc a[aria-current]")].map((a) => `${a.getAttribute("href")}=${a.getAttribute("aria-current")}`),
      }));
      assert.equal(m.actief.length, 1, `actief: ${m.actief}`);
      assert.deepEqual(m.current, [`${m.actief[0]}=location`]);
    } finally {
      await page.close();
    }
  });
});

describe("link in de inhoudsopgave naast de tekst (2.4.7)", () => {
  test("de focusring ligt binnen de scrollende kolom, dus geen zijde wordt afgekapt", async () => {
    const page = await open("/onderdelen/lange-pagina/");
    try {
      await page.evaluate(() => {
        const stijl = document.createElement("style");
        stijl.textContent = "*, *::before, *::after { transition: none !important }";
        document.head.append(stijl);
      });
      await page.focus("#toc li > a");
      await page.keyboard.down("Shift");
      await page.keyboard.press("Tab");
      await page.keyboard.up("Shift");
      await page.keyboard.press("Tab");
      const m = await page.evaluate(() => {
        const el = document.activeElement;
        const s = getComputedStyle(el);
        const kolom = getComputedStyle(el.closest(".page-aside"));
        return { toc: el.matches("#toc li > a:focus-visible"), scrollt: kolom.overflowY !== "visible", breedte: parseFloat(s.outlineWidth), offset: parseFloat(s.outlineOffset) };
      });
      assert.ok(m.toc, "de link in de inhoudsopgave heeft geen :focus-visible");
      assert.ok(m.scrollt, "de kolom scrolt niet; deze toets meet dan niets");
      assert.ok(-m.offset >= m.breedte, `de ring (${m.breedte}px op ${m.offset}px) valt buiten de link en wordt afgekapt`);
    } finally {
      await page.close();
    }
  });
});

describe("knop .button-primary (1.4.3)", () => {
  for (const voorkeur of ["light", "dark"]) {
    test(`tekst haalt 4,5:1 op de vulling, in rust en bij hover, en hover verandert de vulling (${voorkeur})`, async () => {
      const page = await open("/onderdelen/lange-pagina/", { voorkeur });
      try {
        await page.evaluate(() => {
          const knop = Object.assign(document.createElement("a"), { href: "#", className: "button button-primary", textContent: "Download" });
          document.querySelector("main .article-text").prepend(knop);
          const stijl = document.createElement("style");
          stijl.textContent = "*, *::before, *::after { transition: none !important }";
          document.head.append(stijl);
        });
        const lees = () => page.$eval("a.button-primary", (el) => ({ voor: getComputedStyle(el).color, achter: getComputedStyle(el).backgroundColor }));
        const token = (naam) =>
          page.evaluate((n) => {
            const proef = document.body.appendChild(document.createElement("div"));
            proef.style.backgroundColor = `var(${n})`;
            const kleur = getComputedStyle(proef).backgroundColor;
            proef.remove();
            return kleur;
          }, naam);
        const rust = await lees();
        assert.equal(rust.achter, await token("--color-primary"), "de knop is in rust niet gevuld met --color-primary");
        await page.hover("a.button-primary");
        const hover = await lees();
        assert.equal(hover.achter, await token("--color-primary-hover"), "de knop krijgt bij hover niet --color-primary-hover");
        for (const [toestand, k] of [["rust", rust], ["hover", hover]]) {
          const verhouding = await contrast(page, k.voor, k.achter);
          assert.ok(verhouding >= 4.5, `${toestand}: ${k.voor} op ${k.achter} is ${verhouding.toFixed(2)}:1`);
        }
        assert.notEqual(hover.achter, rust.achter, "de vulling verandert niet bij hover");
      } finally {
        await page.close();
      }
    });
  }
});

describe("genummerde lijst met type (1.3.1)", () => {
  test('{type="a"} nummert met letters en {type="i"} met Romeinse cijfers', async () => {
    const page = await open("/onderdelen/lange-pagina/");
    try {
      const m = await page.evaluate(() => {
        const tekst = document.querySelector("main .article-text");
        tekst.insertAdjacentHTML("afterbegin", '<ol type="a" id="proef-a"><li>een</li></ol><ol type="i" id="proef-i"><li>een</li></ol><ol id="proef-1"><li>een</li></ol>');
        const type = (id) => getComputedStyle(document.getElementById(id)).listStyleType;
        return { a: type("proef-a"), i: type("proef-i"), een: type("proef-1") };
      });
      assert.deepEqual(m, { a: "lower-alpha", i: "lower-roman", een: "decimal" });
    } finally {
      await page.close();
    }
  });
});
