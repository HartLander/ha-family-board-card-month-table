/* ------------------------------------------------------------------ */
/*  Layout checks in a real browser. Everything in here is something   */
/*  happy-dom cannot see, because it does not do layout.               */
/* ------------------------------------------------------------------ */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PORT = Number(process.env.PORT ?? 8931);
const EXEC = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
const UPSTREAM_BUNDLE = process.env.UPSTREAM_BUNDLE_PATH;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

const server = createServer(async (req, res) => {
  const path = normalize(decodeURI((req.url ?? "/").split("?")[0])).replace(/^(\.\.[/\\])+/, "");
  const file = path === "/__upstream__/ha-family-board-card.js" && UPSTREAM_BUNDLE
    ? UPSTREAM_BUNDLE
    : join(ROOT, path.endsWith("/") ? `${path}tools/preview/index.html` : path);
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});
await new Promise((ok) => server.listen(PORT, "127.0.0.1", ok));

const failures = [];
let checks = 0;
const check = (name, ok, detail = "") => {
  checks++;
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch({ executablePath: EXEC });

/** Open the harness with the clock pinned, so "now" is reproducible. */
async function open({
  view = "day",
  lang = "de",
  dark = false,
  width = 1400,
  height = 900,
  locale = "de-DE",
  slim = false,
  writable = false,
  swipe = false,
  night = false,
  timezoneId,
  time,
  compare,
  extra = "",
}) {
  const page = await browser.newPage({ viewport: { width, height }, locale, timezoneId });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const at = time ?? new Date();
  if (!time) at.setHours(10, 20, 0, 0);
  await page.clock.install({ time: at });
  const url = `http://127.0.0.1:${PORT}/tools/preview/index.html?view=${view}&lang=${lang}&alerts=1${dark ? "&dark=1" : ""}${slim ? "&slim=1" : ""}${writable ? "&writable=1" : ""}${swipe ? "&swipe=1" : ""}${night ? "&night=1" : ""}${compare ? `&compare=${compare}` : ""}${extra}`;
  await page.goto(url);
  await page.waitForTimeout(1500);
  return { page, errors };
}

async function finish() {
  await browser.close();
  server.close();
  console.log(failures.length ? `\n${failures.length} von ${checks} Prüfungen fehlgeschlagen` : `\nAlle ${checks} Prüfungen erfolgreich`);
  process.exit(failures.length ? 1 : 0);
}

/* --- fixed card height -------------------------------------------- */
if (!process.env.BROWSER_CHECK_GROUP || process.env.BROWSER_CHECK_GROUP === "fixed-card-height") {
  const { page, errors } = await open({
    view: "month_table", width: 1080, height: 900, slim: true, timezoneId: "Europe/Berlin",
    time: new Date("2026-02-04T10:20:00+01:00"),
  });
  const configure = async patch => {
    await page.evaluate(async patch => {
      const card = document.querySelector("family-board-card-month-table");
      card.setConfig({ ...card._config, ...patch });
      await card.updateComplete;
    }, patch);
    await page.waitForTimeout(200);
  };
  const measure = () => page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    const card = root.querySelector("ha-card");
    const table = root.querySelector(".month-table");
    const grid = root.querySelector(".weekgrid");
    const nav = root.querySelector(".bottom-nav");
    const title = root.querySelector(".top");
    const firstCell = root.querySelector(".wcell");
    const box = el => el.getBoundingClientRect();
    return {
      card: box(card).height,
      outerScroll: card.scrollHeight - card.clientHeight,
      tableScroll: table.scrollHeight - table.clientHeight,
      content: box(grid).height,
      blank: box(table).bottom - box(grid).bottom,
      navTop: box(nav).top - box(card).top,
      navGap: box(nav).top - box(table).bottom,
      footerGap: box(card).bottom - box(title).bottom,
      days: table.querySelectorAll(".wday").length,
      firstRow: box(firstCell).height,
    };
  });
  const same = (a, b) => Math.abs(a - b) <= 1;
  await page.evaluate(() => {
    const card = document.querySelector("family-board-card-month-table");
    Object.assign(card.renderRoot.querySelector("ha-card").style, {
      border: "1px solid var(--divider-color)",
      background: "var(--ha-card-background)",
      borderRadius: "var(--ha-card-border-radius)",
    });
  });
  await configure({
    card_height: 640, header_position: "bottom", navigation_position: "bottom",
    month_table_row_height: 32, month_table_row_padding: 0, month_table_inline_date: true,
    month_table_compact_header: true, month_table_full_height: true, month_table_fill_height: true,
    family_calendars: undefined, weather_entity: undefined,
  });
  const feb = await measure();
  check("Feste Kartenhöhe schließt Rahmen ein und begrenzt den Kalenderscroll",
    same(feb.card, 640) && feb.tableScroll > 0 && feb.outerScroll <= 1 &&
    same(feb.navGap, 0) && same(feb.footerGap, 1), JSON.stringify(feb));
  if (process.env.FIXED_CARD_HEIGHT_SCREENSHOT) {
    await page.locator("family-board-card-month-table").locator("ha-card")
      .screenshot({ path: process.env.FIXED_CARD_HEIGHT_SCREENSHOT });
  }
  await page.locator("family-board-card-month-table")
    .getByRole("button", { name: "Nächster Monat", exact: true }).click();
  await page.waitForTimeout(200);
  const mar = await measure();
  check("Navigation bleibt beim Wechsel von 28 auf 31 Tage an derselben Stelle",
    feb.days === 28 && mar.days === 31 && same(mar.navTop, feb.navTop) &&
    same(mar.card, 640) && same(mar.firstRow, feb.firstRow), JSON.stringify({ feb, mar }));
  const scrolled = await page.evaluate(() => {
    const table = document.querySelector("family-board-card-month-table").renderRoot.querySelector(".month-table");
    const header = table.querySelector(".wphead");
    const last = [...table.querySelectorAll(".wday")].at(-1);
    table.scrollTop = table.scrollHeight;
    return table.scrollTop > 0 &&
      Math.abs(header.getBoundingClientRect().top - table.getBoundingClientRect().top) <= 1 &&
      last.getBoundingClientRect().bottom <= table.getBoundingClientRect().bottom + 1;
  });
  check("Personenköpfe bleiben sichtbar, letzter Tag ist innen erreichbar", scrolled);

  await page.setViewportSize({ width: 1080, height: 740 });
  const resized = await measure();
  check("Die feste Höhe bleibt beim Ändern der Bildschirmhöhe erhalten",
    same(resized.card, 640) && same(resized.navTop, mar.navTop));
  await configure({ card_height: 1320 });
  const tall = await measure();
  check("Freier Platz bleibt unter den Zeilen, auch wenn Bildschirmfüllung aktiv ist",
    same(tall.card, 1320) && same(tall.content, mar.content) &&
    tall.blank > 20 && tall.tableScroll <= 1 && same(tall.firstRow, mar.firstRow), JSON.stringify(tall));

  await configure({ card_height: 640, month_table_row_height: 56 });
  const larger = await measure();
  check("Zeilenhöhe bleibt separat einstellbar",
    same(larger.card, 640) && same(larger.navTop, mar.navTop) && larger.firstRow >= mar.firstRow + 20);

  await configure({ card_height: undefined, month_table_fill_height: false });
  const automatic = await measure();
  check("Entfernen der festen Höhe stellt die natürliche Kartenhöhe wieder her",
    automatic.card > 640 && automatic.tableScroll <= 1);
  check("Keine Laufzeitfehler beim Wechsel der Höhe", errors.length === 0, errors.join(" | "));
  await page.close();

  const narrow = await open({ width: 400, height: 850, slim: true });
  for (const [view, selector] of [
    ["day", ".board"], ["timeline", ".tlwrap"], ["week", ".weekwrap"],
    ["month", ".monthwrap"], ["month_table", ".weekwrap"], ["agenda", ".agenda"], ["now", ".now"],
  ]) {
    const result = await narrow.page.evaluate(async ({ view, selector }) => {
      const card = document.querySelector("family-board-card-month-table");
      card.setConfig({ ...card._config, view, card_height: 500, full_height: true, fit_height: false,
        header_position: "bottom", navigation_position: "bottom", scroll_to_now: false });
      await card.updateComplete;
      const root = card.renderRoot;
      const frame = root.querySelector("ha-card");
      const panel = root.querySelector(selector);
      const footer = root.querySelector(".top");
      const horizontal = panel.scrollWidth - panel.clientWidth;
      panel.scrollLeft = horizontal;
      return {
        height: frame.offsetHeight, panelHeight: panel.clientHeight,
        overflow: frame.scrollHeight - frame.clientHeight,
        sideScroll: panel.scrollLeft,
        footerGap: frame.getBoundingClientRect().bottom - footer.getBoundingClientRect().bottom,
      };
    }, { view, selector });
    check(`Feste Höhe und Fußleiste bleiben beim Ansichtswechsel erhalten (${view})`,
      result.height === 500 && result.panelHeight > 0 && result.overflow <= 1 &&
      same(result.footerGap, 0), JSON.stringify(result));
    if (view === "month_table") {
      check("Schmale Monatstabelle bleibt horizontal scrollbar", result.sideScroll > 0);
    }
  }
  await narrow.page.close();

  const saver = await open({ view: "day", extra: "&saver=1" });
  await saver.page.evaluate(async () => {
    const card = document.querySelector("family-board-card-month-table");
    card.setConfig({ ...card._config, card_height: 420 });
    await card.updateComplete;
  });
  await saver.page.clock.fastForward(65000);
  await saver.page.waitForTimeout(300);
  const saverHeight = await saver.page.evaluate(() =>
    document.querySelector("family-board-card-month-table").renderRoot
      .querySelector("ha-card.saver")?.offsetHeight,
  );
  check("Der Bildschirmschoner übernimmt die exakte Kartenhöhe", saverHeight === 420);
  await saver.page.close();
}
if (process.env.BROWSER_CHECK_GROUP === "fixed-card-height") await finish();

/* --- weekend, calendar marker and today on the same row ------------- */
if (!process.env.BROWSER_CHECK_GROUP || process.env.BROWSER_CHECK_GROUP === "highlight-layers") {
  for (const [width, dark] of [[390, false], [768, true], [1440, false]]) {
    const { page, errors } = await open({
      view: "month_table", width, height: 900, slim: true, dark,
      timezoneId: "Europe/Berlin", time: new Date("2026-11-15T10:20:00+01:00"),
    });
    await page.evaluate(() => {
      const card = document.querySelector("family-board-card-month-table");
      const read = card.hass.callApi;
      card.hass = { ...card.hass, callApi: (method, path) =>
        path.startsWith("calendars/calendar.muell?")
          ? Promise.resolve([14, 15].map(day => ({
              uid: "holiday-" + day, summary: "Feiertag",
              start: { date: "2026-11-" + day }, end: { date: "2026-11-" + (day + 1) },
            })))
          : read(method, path) };
      const frame = card.renderRoot.querySelector("ha-card");
      frame.style.background = "var(--card-background-color)";
    });
    const configure = async patch => {
      await page.evaluate(async patch => {
        const card = document.querySelector("family-board-card-month-table");
        card.setConfig({ ...card._config, ...patch });
        await card.updateComplete;
      }, patch);
      await page.waitForTimeout(220);
    };
    const read = () => page.evaluate(() => {
      const card = document.querySelector("family-board-card-month-table");
      const dates = [...card.renderRoot.querySelectorAll(".wday")];
      const style = cell => {
        const css = getComputedStyle(cell);
        const outline = getComputedStyle(cell, "::after");
        return {
          fill: css.backgroundColor, accent: css.boxShadow,
          edges: outline.content === "none" ? [] : ["Top", "Right", "Bottom", "Left"].map(
            edge => parseFloat(outline["border" + edge + "Width"]),
          ),
          ink: outline.borderTopColor,
        };
      };
      const row = d => {
        const date = dates[d - 1];
        const cells = [date];
        for (let el = date.nextElementSibling; el?.classList.contains("wcell"); el = el.nextElementSibling)
          cells.push(el);
        return cells.map(style);
      };
      return {
        saturday: row(7), markedSaturday: row(14), sunday: row(8), today: row(15),
        current: dates[14].getAttribute("aria-current"),
        events: [...card.renderRoot.querySelectorAll(".wchip")].map(el => getComputedStyle(el).backgroundColor),
        heights: dates.map(el => el.offsetHeight),
      };
    });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const fills = row => row.map(cell => cell.fill);
    const label = `${width}px, ${dark ? "dunkel" : "hell"}`;
    await configure({
      family_calendars: undefined, weather_entity: undefined, card_height: 540,
      header_position: "bottom", navigation_position: "bottom",
      month_table_inline_date: true, month_table_compact_header: true,
      month_table_row_height: 30, month_table_row_padding: 2,
      month_table_saturday_color: "#5281d4", month_table_sunday_color: "#864c9e",
      month_table_weekend_full_row: true, month_table_weekend_style: "background",
      month_table_marker_calendars: ["calendar.muell"], month_table_marker_mode: "indicator",
      month_table_marker_color: "#ff8800", month_table_marker_full_row: true,
      month_table_today_style: "outline", month_table_today_color: "#008b7b",
      month_table_today_outline_width: 3,
    });
    const line = await read();
    check(`Nur Farbhinweis lässt Samstagsfarbe in der ganzen Zeile stehen (${label})`,
      same(fills(line.markedSaturday), fills(line.saturday)) &&
      line.markedSaturday[0].accent.includes("rgb(255, 136, 0)") &&
      line.markedSaturday.slice(1).every(cell => cell.accent === "none"));
    check(`Heute umrandet die ganze Zeile über der Sonntagsfarbe (${label})`,
      same(fills(line.today), fills(line.sunday)) && line.current === "date" &&
      line.today[0].accent.includes("rgb(255, 136, 0)") &&
      line.today.every((cell, index, row) => cell.ink === "rgb(0, 139, 123)" &&
        same(cell.edges, [3, index === row.length - 1 ? 3 : 0, 3, index === 0 ? 3 : 0])));

    if (process.env.HIGHLIGHT_LAYERS_SCREENSHOT_DIR) {
      await page.evaluate(() => {
        const root = document.querySelector("family-board-card-month-table").renderRoot;
        const wrap = root.querySelector(".weekwrap");
        wrap.scrollTop = root.querySelectorAll(".wday")[10].offsetTop - 42;
      });
      await page.locator("family-board-card-month-table").locator("ha-card").screenshot({
        path: join(process.env.HIGHLIGHT_LAYERS_SCREENSHOT_DIR, `highlights-${width}.png`),
      });
    }

    await configure({ month_table_today_style: "background", month_table_today_color: "#008b7b",
      month_table_marker_full_row: false, month_table_marker_style: "line" });
    const shade = await read();
    check(`Heute-Tönung bleibt über der Sonntagsfarbe, Termine und Zeilenhöhe bleiben gleich (${label})`,
      shade.today.every((cell, index) => cell.fill !== shade.sunday[index].fill && !cell.edges.length) &&
      same(fills(shade.markedSaturday), fills(shade.saturday)) &&
      same(shade.events, line.events) && same(shade.heights, line.heights));
    await configure({ month_table_weekend_style: "both", month_table_marker_style: "underline",
      month_table_today_style: "outline", month_table_today_outline_width: 0 });
    const underline = await read();
    check(`Kalenderunterstrich und Wochenendbalken können zusammen erscheinen (${label})`,
      same(fills(underline.markedSaturday), fills(underline.saturday)) &&
      underline.markedSaturday[0].accent.includes("rgb(255, 136, 0)") &&
      underline.markedSaturday[0].accent.includes("rgb(82, 129, 212)") &&
      same(underline.today[0].edges, [1, 0, 1, 1]));
    await configure({ persons: [], month_table_today_outline_width: 50 });
    const dateOnly = await read();
    check(`Umrandung schließt auch bei einer reinen Datumsspalte (${label})`,
      dateOnly.today.length === 1 && same(dateOnly.today[0].edges, [8, 8, 8, 8]) &&
      errors.length === 0, errors.join(" | "));
    await page.close();
  }
}
if (process.env.BROWSER_CHECK_GROUP === "highlight-layers") await finish();

/* --- source-specific line thickness and opacity -------------------- */
if (!process.env.BROWSER_CHECK_GROUP || process.env.BROWSER_CHECK_GROUP === "highlight-sliders") {
for (const [width,dark] of [[400,false],[1080,true]]) {
  const {page,errors}=await open({view:"month_table",width,height:1920,slim:true,dark,
    time:new Date("2026-12-24T10:00:00+01:00"),timezoneId:"Europe/Berlin"});
  await page.evaluate(async()=>{
    const card=document.querySelector("family-board-card-month-table"),read=card.hass.callApi;
    card.hass={...card.hass,callApi:async(method,path)=>path.startsWith("calendars/calendar.muell?")
      ? [2,26].map(day=>({uid:String(day),summary:"Feiertag",start:{date:`2026-12-${String(day).padStart(2,"0")}`},end:{date:`2026-12-${String(day+1).padStart(2,"0")}`}})):read(method,path)};
    card.setConfig({...card._config,family_calendars:undefined,month_table_marker_calendars:["calendar.muell"],
      month_table_marker_mode:"indicator",month_table_marker_color:"#ff8800",month_table_saturday_color:"#3366ff",
      month_table_weekend_style:"both",month_table_marker_style:"both",month_table_weekend_full_row:true,month_table_marker_full_row:true,
      month_table_full_height:true,month_table_inline_date:true,month_table_font_size:12,month_table_row_height:32,month_table_row_padding:1});
    await card.updateComplete;
  });
  const configure=async patch=>{await page.evaluate(async patch=>{const card=document.querySelector("family-board-card-month-table");
    card.setConfig({...card._config,...patch});await card.updateComplete;},patch);await page.waitForTimeout(100);};
  const measure=()=>page.evaluate(()=>{
    const card=document.querySelector("family-board-card-month-table"),root=card.renderRoot;
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");canvas.width=canvas.height=1;
    const rgba=css=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=css;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data];};
    const style=el=>{const s=getComputedStyle(el);return {rgba:rgba(s.backgroundColor),shadow:s.boxShadow==="none"?null:(s.boxShadow.match(/-?[\d.]+px/g)||[]).slice(0,2).map(parseFloat)};};
    const dates=[...root.querySelectorAll(".wday")],cells=[...root.querySelectorAll(".wcell")],n=root.querySelectorAll(".wphead").length;
    const row=day=>({date:style(dates[day-1]),cells:cells.slice((day-1)*n,day*n).map(style)});
    return {base:rgba(getComputedStyle(card).getPropertyValue("--card-background-color").trim()),weekend:row(5),marker:row(2),overlap:row(26),
      heights:dates.map(date=>date.getBoundingClientRect().height),width:dates[0].getBoundingClientRect().width,
      events:[...root.querySelectorAll(".wchip")].map(style),outerOverflow:card.scrollWidth-card.clientWidth};
  });
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const mix=(color,base,opacity)=>color.map((part,index)=>index===3?255:Math.round(part*opacity/100+base[index]*(100-opacity)/100));
  const close=(a,b)=>a.length===b.length&&a.every((value,index)=>Math.abs(value-b[index])<=1);
  const orange=[255,136,0,255],blue=[51,102,255,255];
  const valid=(row,color,base,line,opacity,underline=false,full=true)=>{
    const background=opacity>0&&!underline;
    const expected=background?mix(color,base,opacity):base;
    const shadow=line>0?(underline?[0,-line]:[line,0]):null;
    return close(row.date.rgba,expected)&&same(row.date.shadow,shadow)&&row.cells.every(cell=>
      (full&&background?close(cell.rgba,expected):cell.rgba[3]===0)&&same(cell.shadow,full&&underline&&line>0?[0,-line]:null));
  };
  await configure({});
  const baseline=await measure();
  const label=`${width}px, ${dark?"dunkel":"hell"}`;
  check(`Bisherige Linien- und Deckkraftwerte bleiben Standard (${label})`,valid(baseline.weekend,blue,baseline.base,4,24)&&valid(baseline.marker,orange,baseline.base,4,24));
  await configure({month_table_weekend_line_width:1,month_table_weekend_background_opacity:15,month_table_marker_line_width:9,month_table_marker_background_opacity:65});
  const custom=await measure();
  check(`Eigene Linienstärken und Deckkräfte bleiben getrennt (${label})`,valid(custom.weekend,blue,custom.base,1,15)&&valid(custom.marker,orange,custom.base,9,65),JSON.stringify(custom.marker.date));
  check(`Kalenderwerte haben bei Überschneidungen Vorrang (${label})`,valid(custom.overlap,orange,custom.base,9,65));
  await configure({month_table_weekend_full_row:false,month_table_marker_full_row:false});
  const datesOnly=await measure();
  check(`Regler wirken auch ohne Zeilenmarkierung (${label})`,valid(datesOnly.weekend,blue,datesOnly.base,1,15,false,false)&&valid(datesOnly.marker,orange,datesOnly.base,9,65,false,false));
  await configure({month_table_weekend_full_row:true,month_table_marker_full_row:true,month_table_weekend_style:"underline",month_table_marker_style:"underline"});
  const underlined=await measure();
  check(`Untere Linien verwenden dieselbe Stärke in allen Zellen (${label})`,valid(underlined.weekend,blue,underlined.base,1,0,true)&&valid(underlined.marker,orange,underlined.base,9,0,true));
  await configure({month_table_weekend_style:"both",month_table_marker_style:"both",month_table_weekend_line_width:0,month_table_marker_line_width:0,month_table_weekend_background_opacity:0,month_table_marker_background_opacity:0});
  const zero=await measure();
  check(`Null blendet Linien und Hintergründe vollständig aus (${label})`,valid(zero.weekend,blue,zero.base,0,0)&&valid(zero.marker,orange,zero.base,0,0));
  await configure({month_table_weekend_line_width:12,month_table_weekend_background_opacity:100});
  const maximum=await measure();
  check(`Maximale Stärke und volle Deckkraft bei getrennten Kalenderwerten (${label})`,valid(maximum.weekend,blue,maximum.base,12,100)&&valid(maximum.marker,orange,maximum.base,0,0));
  await configure({month_table_weekend_line_width:-99,month_table_weekend_background_opacity:999,month_table_marker_line_width:999,month_table_marker_background_opacity:-99});
  const bounded=await measure();
  check(`YAML-Werte werden auch beim Rendern begrenzt (${label})`,valid(bounded.weekend,blue,bounded.base,0,100)&&valid(bounded.marker,orange,bounded.base,12,0));
  await configure({month_table_weekend_line_width:null,month_table_marker_line_width:null,month_table_weekend_background_opacity:"invalid",month_table_marker_background_opacity:null});
  const defaults=await measure();
  check(`Ungültige Werte stellen die bisherigen Standardwerte her (${label})`,valid(defaults.weekend,blue,defaults.base,4,24)&&valid(defaults.marker,orange,defaults.base,4,24));
  await configure({month_table_weekend_style:"underline",month_table_marker_style:"underline",month_table_weekend_line_width:undefined,month_table_marker_line_width:undefined});
  const defaultLines=await measure();
  check(`Untere Linien bleiben ohne Reglerwert drei Pixel stark (${label})`,valid(defaultLines.weekend,blue,defaultLines.base,3,0,true)&&valid(defaultLines.marker,orange,defaultLines.base,3,0,true));
  check(`Regler ändern weder Breite noch Zeilenhöhen oder Terminfarben (${label})`,same(defaultLines.heights,baseline.heights)&&same(defaultLines.events,baseline.events)&&defaultLines.width===baseline.width&&defaultLines.outerOverflow===0&&errors.length===0,errors.join(" | "));
  await page.close();
}
}
if(process.env.BROWSER_CHECK_GROUP==="highlight-sliders")await finish();

/* --- calendars must not widen dates; styles stay independent -------- */
if (!process.env.BROWSER_CHECK_GROUP || process.env.BROWSER_CHECK_GROUP === "styles-width") {
for (const width of [400, 1080]) {
  const {page, errors} = await open({view:"month_table", width, height:1920, slim:true, dark:true,
    time:new Date("2026-12-24T10:00:00+01:00"), timezoneId:"Europe/Berlin"});
  await page.evaluate(async () => {
    const card=document.querySelector("family-board-card-month-table"), read=card.hass.callApi;
    card.hass={...card.hass,callApi:async(method,path)=>{
      const cal=path.split("?")[0];
      if(cal==="calendars/calendar.muell" || cal==="calendars/calendar.ferien") return [2,26].map(day=>({uid:`${cal}-${day}`,
        summary:"Ein sehr langer Kalendername mit vielen Wörtern ".repeat(5),
        start:{date:`2026-12-${String(day).padStart(2,"0")}`},end:{date:`2026-12-${String(day+1).padStart(2,"0")}`}}));
      return read(method,path);
    }};
    card.setConfig({...card._config,family_calendars:undefined,month_table_marker_calendars:undefined,
      month_table_inline_date:true,month_table_font_size:12,month_table_full_height:true,
      month_table_row_height:32,month_table_row_padding:1,month_table_marker_color:"#ff8800",
      month_table_saturday_color:"#3366ff",month_table_sunday_color:"#cc3344"});
    await card.updateComplete;
  });
  const configure=async patch=>{await page.evaluate(async patch=>{const card=document.querySelector("family-board-card-month-table");
    card.setConfig({...card._config,...patch});await card.updateComplete;},patch);await page.waitForTimeout(100);};
  const measure=()=>page.evaluate(()=>{
    const card=document.querySelector("family-board-card-month-table"),root=card.renderRoot;
    const dates=[...root.querySelectorAll(".wday")],cells=[...root.querySelectorAll(".wcell")],n=root.querySelectorAll(".wphead").length;
    const style=el=>({background:getComputedStyle(el).backgroundColor,shadow:getComputedStyle(el).boxShadow});
    const row=day=>({date:style(dates[day-1]),cells:cells.slice((day-1)*n,day*n).map(style)});
    const rect=el=>el.getBoundingClientRect();
    return {width:rect(dates[0]).width,personLeft:rect(cells[0]).left,
      dateFits:dates.every(date=>[...date.querySelectorAll(".month-date > *")].every(el=>rect(el).right<=rect(date).right+0.5)),
      plain:row(3),weekend:row(5),marker:row(2),
      heights:dates.map(el=>rect(el).height),events:[...root.querySelectorAll(".wchip")].map(style),
      families:root.querySelectorAll(".famchip").length,outerOverflow:card.scrollWidth-card.clientWidth};
  });
  await configure({});
  const baseline=await measure();
  const widths=[];
  for(const [mode,grow] of [["indicator",false],["text",false],["chip",false],["text",true],["chip",true]]) {
    await configure({month_table_marker_calendars:["calendar.muell"],month_table_marker_mode:mode,month_table_marker_grow:grow});
    const result=await measure();widths.push({mode,grow,width:result.width,left:result.personLeft});
  }
  check(`Kalendertext und Farbhinweise verbreitern die Datumsspalte nicht (${width}px)`,
    widths.every(result=>result.width===baseline.width&&result.left===baseline.personLeft),JSON.stringify({baseline:baseline.width,widths}));
  await configure({month_table_marker_mode:"indicator",family_calendars:["calendar.ferien"]});
  const family=await measure();
  check(`Lange Familienkalender-Titel verbreitern das Datum nicht (${width}px)`,family.families>0&&family.width===baseline.width);
  await configure({month_table_date_width:180});
  const explicit=await measure();
  await configure({family_calendars:undefined,month_table_marker_calendars:undefined});
  check(`Manuelle Datumsspaltenbreite bleibt unabhängig von Kalendern (${width}px)`,explicit.width===180&&(await measure()).width===180);
  await configure({month_table_date_width:undefined,month_table_font_size:22});
  const large=await measure();
  await configure({month_table_marker_calendars:["calendar.muell"],family_calendars:["calendar.ferien"]});
  const largeWithCalendar=await measure();
  check(`Große Datumsschrift bleibt lesbar und gleich breit (${width}px)`,large.width>baseline.width&&largeWithCalendar.width===large.width&&largeWithCalendar.dateFits);
  await configure({family_calendars:undefined,month_table_font_size:12,month_table_marker_grow:false,
    month_table_weekend_full_row:true,month_table_marker_full_row:true});
  const original=await measure();
  check(`Bisherige Standardstile bleiben erhalten (${width}px)`,original.weekend.date.shadow==="none"&&original.marker.date.shadow.includes("4px"));
  for(const chosen of ["line","background","both","underline"]) {
    await configure({month_table_weekend_style:chosen,month_table_marker_style:chosen});
    const result=await measure();
    const valid=[result.weekend,result.marker].every(row=>{
      const background=chosen==="background"||chosen==="both";
      const line=chosen==="line"||chosen==="both";
      const underline=chosen==="underline";
      return (row.date.background!==result.plain.date.background)===background &&
        (row.date.shadow!=="none")===(line||underline) && (!line||row.date.shadow.includes("4px")) &&
        (!underline||row.date.shadow.includes("-3px")) && row.cells.every(cell=>
          (cell.background!==result.plain.cells[0].background)===background &&
          (cell.shadow!=="none")===underline && (!underline||cell.shadow.includes("-3px")));
    });
    check(`Markierungsstil ${chosen} auf Datumsfeld und Tageszeile (${width}px)`,valid,valid?"":JSON.stringify(result));
  }
  await configure({month_table_weekend_style:"underline",month_table_marker_style:"background"});
  const independent=await measure();
  check(`Kalender- und Wochenendstile sind unabhängig (${width}px)`,independent.weekend.date.shadow.includes("-3px")&&independent.marker.date.shadow==="none"&&independent.marker.date.background!==independent.plain.date.background);
  if(width===1080&&process.env.HIGHLIGHT_STYLE_SCREENSHOT)await page.screenshot({path:process.env.HIGHLIGHT_STYLE_SCREENSHOT,fullPage:true});
  check(`Stilwechsel erhält Zeilenhöhen und Terminfarben (${width}px)`,JSON.stringify(independent.heights)===JSON.stringify(original.heights)&&JSON.stringify(independent.events)===JSON.stringify(original.events)&&independent.outerOverflow===0&&errors.length===0,errors.join(" | "));
  await page.close();
}
}
if(process.env.BROWSER_CHECK_GROUP==="styles-width")await finish();

/* --- independent full-row tints for weekends and calendar markings -- */
if (process.env.BROWSER_CHECK_GROUP !== "indicator") {
for (const width of [400, 1080]) {
  const {page, errors} = await open({view: "month_table", width, height: 1920, slim: true, dark: true,
    time: new Date("2026-12-23T10:00:00+01:00"), timezoneId: "Europe/Berlin"});
  await page.evaluate(async () => {
    const card = document.querySelector("family-board-card-month-table"), read = card.hass.callApi;
    card.hass = {...card.hass, callApi: async (method, path) => path.startsWith("calendars/calendar.muell?")
      ? ["2026-12-24", "2026-12-26"].map(day => ({uid: day, summary: "Feiertag", start: {date: day},
          end: {date: day === "2026-12-24" ? "2026-12-25" : "2026-12-27"}})) : read(method, path)};
    card.setConfig({...card._config, family_calendars: undefined, month_table_marker_calendars: ["calendar.muell"],
      month_table_marker_mode: "indicator", month_table_marker_style: "both", month_table_marker_color: "#ff8800",
      month_table_saturday_color: "#3366ff", month_table_sunday_color: "#cc3344",
      month_table_full_height: true, month_table_inline_date: true,
      month_table_font_size: 12, month_table_row_height: 32, month_table_row_padding: 1});
    await card.updateComplete;
  });
  await page.waitForTimeout(150);
  const measure = () => page.evaluate(() => {
    const card = document.querySelector("family-board-card-month-table"), root=card.renderRoot;
    const days=[...root.querySelectorAll(".wday")], cells=[...root.querySelectorAll(".wcell")], n=root.querySelectorAll(".wphead").length;
    const dates = [1, 5, 6, 24, 26];
    return {rows: dates.map(day => ({day,
      color: days[day-1].style.getPropertyValue("--fb-date-highlight"),
      background: getComputedStyle(days[day-1]).backgroundColor,
      cells: cells.slice((day-1)*n,day*n).map(cell => ({color: cell.style.getPropertyValue("--fb-row-highlight"), background: getComputedStyle(cell).backgroundColor})),
    })), heights: days.map(day => day.getBoundingClientRect().height),
      events: [...root.querySelectorAll(".wchip")].map(chip => getComputedStyle(chip).backgroundColor),
      outerOverflow: card.scrollWidth-card.clientWidth};
  });
  const baseline=await measure();
  check(`Zeilenfarben standardmäßig nur im Datumsfeld (${width}px)`, baseline.rows.every(row => row.cells.every(cell => !cell.color)));
  for (const [weekend, marker] of [[false,false],[true,false],[false,true],[true,true]]) {
    await page.evaluate(async ({weekend,marker}) => {
      const card=document.querySelector("family-board-card-month-table");
      card.setConfig({...card._config,month_table_weekend_full_row: weekend,month_table_marker_full_row: marker});
      await card.updateComplete;
    }, {weekend,marker});
    const result=await measure();
    const references={"#3366ff": result.rows.find(row=>row.day===5).background,
      "#cc3344": result.rows.find(row=>row.day===6).background,
      "#ff8800": result.rows.find(row=>row.day===24).background};
    const valid = result.rows.every(row => {
      const expected=marker && (row.day===24 || row.day===26) ? "#ff8800" : weekend && (row.day===5 || row.day===26) ? "#3366ff" : weekend && row.day===6 ? "#cc3344" : "";
      return row.cells.length > 0 && row.cells.every(cell => cell.color===expected && (!expected || cell.background===references[expected]));
    });
    check(`Wochenend- und Kalenderzeilen unabhängig (${width}px, Wochenende=${weekend}, Kalender=${marker})`,valid,valid ? "" : JSON.stringify(result.rows));
  }
  const colored=await measure();
  check(`Zeilenfarbe erhält Terminfarben, Höhen und Kartenbreite (${width}px)`,
    JSON.stringify(colored.events)===JSON.stringify(baseline.events) && colored.events.length>0 &&
    JSON.stringify(colored.heights)===JSON.stringify(baseline.heights) && colored.outerOverflow===0);
  if(width===1080 && process.env.ROW_COLOR_SCREENSHOT) await page.screenshot({path:process.env.ROW_COLOR_SCREENSHOT,fullPage:true});
  await page.evaluate(async () => {const card=document.querySelector("family-board-card-month-table");card.setConfig({...card._config,view:"week"});await card.updateComplete;});
  const noWeekTint=await page.evaluate(()=>[...document.querySelector("family-board-card-month-table").renderRoot.querySelectorAll(".wcell")].every(cell=>!cell.style.getPropertyValue("--fb-row-highlight")));
  check(`Monats-Zeilenfarben wirken nicht in der Wochenansicht (${width}px)`, noWeekTint && errors.length===0,errors.join(" | "));
  await page.close();
}
}
if (process.env.BROWSER_CHECK_GROUP === "row-colors") await finish();

/* --- hidden marking labels must not reserve layout space ----------- */
for (const width of [400, 1080]) for (const fill of [false, true]) {
  const {page, errors} = await open({view: "month_table", width, height: 1920, slim: true,
    time: new Date("2026-12-24T10:00:00+01:00"), timezoneId: "Europe/Berlin"});
  await page.evaluate(async () => {
    const card = document.querySelector("family-board-card-month-table");
    const read = card.hass.callApi;
    card.hass = {...card.hass, callApi: async (method, path) => path.startsWith("calendars/calendar.muell?")
      ? ["2026-12-01", "2026-12-24"].flatMap(day => Array.from({length: 4}, (_, index) => ({uid: `${day}-${index}`,
          summary: `__MARKER__ Ein langer Feiertagstitel ${index}`, start: {date: day},
          end: {date: day === "2026-12-01" ? "2026-12-02" : "2026-12-25"}})))
      : read(method, path)};
    card.setConfig({...card._config, persons: [{name: "Anna", calendar: "calendar.anna"}],
      family_calendars: undefined, weather_entity: undefined, month_table_full_height: true,
      month_table_inline_date: true, month_table_row_height: 16, month_table_row_padding: 0,
      month_table_marker_calendars: ["calendar.muell"], month_table_marker_mode: "text",
      month_table_marker_font_size: 22, month_table_marker_grow: true,
      hide_patterns: ["__MARKER__"]});
    await card.updateComplete;
  });
  const configure = async patch => {
    await page.evaluate(async patch => {const card = document.querySelector("family-board-card-month-table");
      card.setConfig({...card._config, ...patch}); await card.updateComplete;}, patch);
    await page.waitForTimeout(150);
  };
  const measure = () => page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    const rows = [...root.querySelectorAll(".wday")];
    const selected = [rows[0], rows[23]];
    return {heights: selected.map(row => row.getBoundingClientRect().height),
      centers: selected.map(row => {const cell=row.getBoundingClientRect(), date=row.querySelector(".date-main").getBoundingClientRect();
        return Math.abs((cell.top+cell.bottom)/2 - (date.top+date.bottom)/2);}),
      grid: root.querySelector(".weekgrid").getBoundingClientRect().height,
      labels: root.querySelectorAll(".date-markers").length,
      indicator: selected.every(row => row.style.getPropertyValue("--fb-date-highlight") && row.title.includes("__MARKER__")),
      titles: selected.map(row => row.querySelector(".sr")?.textContent),
    };
  });
  await configure({month_table_fill_height: fill});
  const baseline = await measure();
  await configure({hide_patterns: []});
  const text = await measure();
  const label = `${width}px, Bildschirmhöhe ${fill ? "füllen" : "natürlich"}`;
  check(`sichtbare Feiertagstexte dürfen Zeilen vergrößern (${label})`, text.heights.every((height,index) => height > baseline.heights[index] + 20));
  await configure({month_table_marker_mode: "indicator"});
  const indicator = await measure();
  check(`Nur Farbhinweis ohne Textplatz und mit normaler Datumsausrichtung (${label})`,
    indicator.labels === 0 && indicator.heights.every((height,index) => Math.abs(height-baseline.heights[index]) <= 1) &&
    Math.abs(indicator.grid-baseline.grid) <= 1 && indicator.centers.every(center => center <= 1), JSON.stringify({baseline, indicator}));
  check(`Farbe und vollständiger Tooltip bleiben beim Ausblenden erhalten (${label})`, indicator.indicator && errors.length === 0, errors.join(" | "));
  await page.close();
}
if (process.env.BROWSER_CHECK_GROUP === "indicator") await finish();

/* --- the dialog must keep its fields inside, in every locale -------- */
for (const locale of ["de-DE", "en-US"]) {
  for (const width of [1400, 400]) {
    const { page, errors } = await open({ width, locale });
    await page.evaluate(() => {
      const root = document.querySelector("family-board-card-month-table").renderRoot;
      root.querySelector(".event").click();
    });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => {
      const d = document.querySelector("family-board-card-month-table").renderRoot.querySelector(".dialog");
      return d.scrollWidth - d.clientWidth;
    });
    check(`Dialog ohne Überlauf (${locale}, ${width}px)`, overflow <= 0, `${overflow}px`);
    check(`keine Konsolenfehler (${locale}, ${width}px)`, errors.length === 0, errors.join(" | "));
    await page.close();
  }
}

/* --- the new-event dialog with a series still fits ------------------ */
for (const locale of ["de-DE", "en-US"]) {
  for (const width of [1400, 400]) {
    const { page, errors } = await open({ width, locale, writable: true });
    await page.evaluate(async () => {
      const el = document.querySelector("family-board-card-month-table");
      el._openCreate(0, el._day, 16 * 60);
      await el.updateComplete;
      const sel = el.renderRoot.querySelector(".dialog select");
      sel.value = "WEEKLY";
      sel.dispatchEvent(new Event("change"));
      await el.updateComplete;
    });
    const r = await page.evaluate(() => {
      const d = document.querySelector("family-board-card-month-table").renderRoot.querySelector(".dialog");
      return {
        overflow: d.scrollWidth - d.clientWidth,
        until: !!d.querySelector('input[type="date"]'),
      };
    });
    check(
      `Serien-Dialog ohne Überlauf (${locale}, ${width}px)`,
      r.overflow <= 0 && r.until,
      `${r.overflow}px${r.until ? "" : ", kein Bis-Feld"}`,
    );
    check(
      `keine Konsolenfehler (Serie, ${locale}, ${width}px)`,
      errors.length === 0,
      errors.join(" | "),
    );
    await page.close();
  }
}

/* --- the timeline's outer hour labels must stay readable ------------ */
{
  const { page } = await open({ view: "timeline" });
  const labels = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    const wrap = root.querySelector(".tlwrap").getBoundingClientRect();
    const hours = [...root.querySelectorAll(".tlhour")];
    const box = (n) => n.getBoundingClientRect();
    return {
      first: { text: hours[0].textContent.trim(), cut: box(hours[0]).left < wrap.left - 0.5 },
      last: {
        text: hours.at(-1).textContent.trim(),
        cut: box(hours.at(-1)).right > wrap.right + 0.5,
      },
    };
  });
  check(`erstes Stundenlabel vollständig (${labels.first.text})`, !labels.first.cut);
  check(`letztes Stundenlabel vollständig (${labels.last.text})`, !labels.last.cut);
  await page.close();
}

/* --- the now-line time label: fully visible, never covered ---------- */
for (const [locale, lang, width] of [
  ["en-US", "en", 1400],
  ["en-US", "en", 400],
  ["de-DE", "de", 400],
]) {
  const { page } = await open({ view: "day", lang, locale, width });
  const r = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    const span = root.querySelector(".nowline span");
    if (!span) return { ok: false, why: "keine Jetzt-Linie" };
    const s = span.getBoundingClientRect();
    const card = root.querySelector(".board").getBoundingClientRect();
    // what is on top at the label's last character (where the dot used to
    // sit); the line ignores the pointer, so let hit-testing see it here
    span.parentElement.style.pointerEvents = span.style.pointerEvents = "auto";
    const hit = root.elementFromPoint(s.right - 4, s.top + s.height / 2);
    return {
      ok: s.left >= card.left - 0.5 && (hit === span || span.contains(hit)),
      why: `"${span.textContent.trim()}" ${Math.round(s.left)}..${Math.round(s.right)}px, oben: ${hit?.tagName}`,
    };
  });
  check(`Uhrzeit an der Jetzt-Linie lesbar (${lang}, ${width}px)`, r.ok, r.why);
  await page.close();
}

/* --- the timeline's now label stays on one line ---------------------- */
for (const [locale, lang] of [
  ["en-US", "en"],
  ["de-DE", "de"],
]) {
  const { page } = await open({ view: "timeline", lang, locale });
  const h = await page.evaluate(() => {
    const span = document
      .querySelector("family-board-card-month-table")
      .renderRoot.querySelector(".tlnow span");
    return span
      ? {
          text: span.textContent.trim(),
          lines: Math.round(span.getBoundingClientRect().height / 14),
        }
      : null;
  });
  check(
    `Zeitstrahl-Uhrzeit einzeilig (${lang})`,
    !!h && h.lines <= 1,
    h ? `"${h.text}", ${h.lines} Zeile(n)` : "keine Jetzt-Linie",
  );
  await page.close();
}

/* --- the agenda must land on today, not at the top of the week ------ */
{
  const { page } = await open({ view: "agenda", width: 560 });
  const landed = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    const box = root.querySelector(".agenda");
    const today = box.querySelector(".agenda-date.today")?.closest(".agenda-day");
    if (!today) return { ok: false, why: "kein Heute-Abschnitt" };
    const offset =
      today.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    return {
      ok: Math.abs(box.scrollTop - offset) < 8,
      why: `scrollTop=${Math.round(box.scrollTop)} heute=${Math.round(offset)}`,
    };
  });
  check("Agenda scrollt auf heute", landed.ok, landed.why);
  await page.close();
}

/* --- the slim header has to actually be slimmer --------------------- */
{
  const headerHeight = async (slim) => {
    const { page } = await open({ slim });
    const px = await page.evaluate(() => {
      const root = document.querySelector("family-board-card-month-table").renderRoot;
      const card = root.querySelector("ha-card") ?? root.firstElementChild;
      const board = root.querySelector(".board");
      return Math.round(board.getBoundingClientRect().top - card.getBoundingClientRect().top);
    });
    await page.close();
    return px;
  };
  const wide = await headerHeight(false);
  const slim = await headerHeight(true);
  check("schlanker Kopf spart Hoehe", slim < wide - 20, `${wide}px -> ${slim}px`);
}

/* --- the month grid across a daylight-saving change (#62) ----------- */
{
  // 2026-10-25 is the day the clocks go back in Europe: 25 hours long. Stepping
  // days by a flat 24 hours used to render that day twice and shift the rest of
  // the grid off its weekday column.
  const { page, errors } = await open({
    view: "month",
    timezoneId: "Europe/Paris",
    locale: "fr-FR",
    time: new Date("2026-10-15T10:00:00+02:00"),
  });
  const grid = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    return [...root.querySelectorAll(".monthgrid > *")].map((cell) =>
      parseInt((cell.textContent ?? "").trim(), 10),
    );
  });
  const repeated = grid.filter((n, i) => i > 0 && n === grid[i - 1]);
  check(
    "Monatsraster ohne doppelten Tag (Zeitumstellung)",
    grid.length > 0 && repeated.length === 0,
    repeated.length ? `doppelt: ${repeated.join(", ")}` : `${grid.length} Zellen`,
  );
  check("keine Konsolenfehler (Monat, Zeitumstellung)", errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- optional full month: every row fits inside the card ------------ */
for (const [date, days, width, height] of [
  ["2026-10-06", 31, 1080, 1920],
  ["2026-04-06", 30, 1400, 900],
  ["2026-02-06", 28, 400, 900],
  ["2028-02-06", 29, 1080, 1920],
]) {
  const { page, errors } = await open({
    view: "month_table", width, height, dark: true, slim: true,
    timezoneId: "Europe/Berlin", time: new Date(`${date}T10:00:00+01:00`),
  });
  const setConfig = (patch) => page.evaluate(async (patch) => {
    const card = document.querySelector("family-board-card-month-table");
    card.setConfig({ ...card._config, ...patch });
    await card.updateComplete;
  }, patch);
  const measure = () => page.evaluate(() => {
    const card = document.querySelector("family-board-card-month-table");
    const wrap = card.renderRoot.querySelector(".weekwrap");
    const rows = [...wrap.querySelectorAll(".wday")];
    const bottom = wrap.getBoundingClientRect().top + wrap.clientHeight;
    return {
      days: rows.length,
      verticalOverflow: wrap.scrollHeight - wrap.clientHeight,
      lastRowInside: rows.at(-1).getBoundingClientRect().bottom <= bottom + 1,
      eventsInside: [...wrap.querySelectorAll(".wchip")].every(chip =>
        chip.getBoundingClientRect().bottom <= chip.parentElement.getBoundingClientRect().bottom + 1),
      horizontalOverflow: wrap.scrollWidth - wrap.clientWidth,
      outerOverflow: card.scrollWidth - card.clientWidth,
    };
  });
  const label = `${days} Tage, ${width}×${height}`;
  check(`Monat scrollt standardmäßig (${label})`, (await measure()).verticalOverflow > 0);
  await setConfig({ month_table_full_height: true });
  const full = await measure();
  check(`ganzer Monat ohne inneren Scrollbalken (${label})`,
    full.days === days && full.verticalOverflow <= 1 && full.lastRowInside && full.eventsInside,
    JSON.stringify(full));
  if (width === 400) {
    check("ganzer Monat behält horizontales Scrollen auf dem Handy",
      full.horizontalOverflow > 0 && full.outerOverflow <= 0);
  }
  if (date === "2026-10-06") {
    if (process.env.MONTH_TABLE_SCREENSHOT) {
      await page.screenshot({ path: process.env.MONTH_TABLE_SCREENSHOT, fullPage: true });
    }
    await setConfig({ show_weekends: false });
    const weekdays = await measure();
    check("ganzer Monat beachtet den Wochenendfilter",
      weekdays.days === 22 && weekdays.verticalOverflow <= 1 && weekdays.lastRowInside);
    await setConfig({ show_weekends: true });
  }
  await setConfig({ month_table_full_height: false });
  check(`Monats-Scrollansicht wieder einschaltbar (${label})`, (await measure()).verticalOverflow > 0);
  await setConfig({ view: "week", month_table_full_height: true });
  const weekHeight = await page.evaluate(() =>
    getComputedStyle(document.querySelector("family-board-card-month-table").renderRoot.querySelector(".weekwrap")).maxHeight);
  check(`Wochenansicht behält Höhenbegrenzung (${label})`, Math.abs(parseFloat(weekHeight) - height * 0.6) <= 1);
  check(`keine Konsolenfehler (Monatshöhe, ${label})`, errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- month-table typography and spacing stay usable at both extremes */
for (const [width, height, lang] of [[1080, 1920, "de"], [400, 900, "en"]]) {
  const { page, errors } = await open({
    view: "month_table", width, height, lang, locale: lang === "de" ? "de-DE" : "en-US",
    slim: true, dark: true, time: new Date("2026-10-06T10:00:00+02:00"), timezoneId: "Europe/Berlin",
  });
  const setConfig = (patch) => page.evaluate(async patch => {
    const card = document.querySelector("family-board-card-month-table");
    card.setConfig({ ...card._config, ...patch });
    await card.updateComplete;
  }, patch);
  const measure = () => page.evaluate(() => {
    const card = document.querySelector("family-board-card-month-table");
    const root = card.renderRoot;
    const wrap = root.querySelector(".weekwrap");
    const rect = el => el.getBoundingClientRect();
    const font = selector => parseFloat(getComputedStyle(root.querySelector(selector)).fontSize);
    const labels = [...root.querySelectorAll(".month-date")];
    const fits = labels.every(label => {
      const box = rect(label.parentElement);
      return [...label.children].every(el => rect(el).left >= box.left && rect(el).right <= box.right);
    });
    const cells = [...root.querySelectorAll(".wcell")];
    return {
      tableHeight: rect(wrap).height,
      headerHeight: rect(root.querySelector(".wphead")).height,
      days: root.querySelectorAll(".wday").length,
      inline: labels.every(label => Math.abs(rect(label.children[0]).top - rect(label.children[1]).top) < 2),
      stacked: labels.every(label => rect(label.children[0]).bottom <= rect(label.children[1]).top),
      fits,
      dateFont: font(".wday"), nameFont: font(".wphead"),
      eventFont: font(".wchip span"), timeFont: font(".wchip small"),
      chipCount: root.querySelectorAll(".wchip").length,
      emptyHeight: rect(cells.find(cell => !cell.querySelector(".wchip"))).height,
      eventsInside: cells.every(cell => [...cell.querySelectorAll(".wchip")].every(chip =>
        rect(chip).bottom <= rect(cell).bottom && rect(chip).height >= rect(chip.querySelector("span")).height)),
      overflow: wrap.scrollHeight - wrap.clientHeight,
      outerOverflow: card.scrollWidth - card.clientWidth,
    };
  });
  const label = `${width}px, ${lang}`;
  await setConfig({ month_table_full_height: true, event_size: 16 });
  const original = await measure();
  check(`Datum bleibt standardmäßig zweizeilig (${label})`, original.stacked);
  check(`vorhandene Terminschrift bleibt erhalten (${label})`, original.eventFont === 15);
  await setConfig({ month_table_inline_date: true });
  const inline = await measure();
  check(`Wochentag und Datum passen in eine Zeile (${label})`, inline.inline && inline.fits);
  await setConfig({
    month_table_compact_header: true, month_table_font_size: 12,
    month_table_row_height: 24, month_table_row_padding: 1, month_table_event_gap: 1,
  });
  const compact = await measure();
  check(`Regler sparen vertikalen Platz (${label})`,
    compact.tableHeight < original.tableHeight * 0.75 && compact.headerHeight < original.headerHeight,
    `${Math.round(original.tableHeight)}px -> ${Math.round(compact.tableHeight)}px`);
  check(`Schriftregler skaliert Datum, Namen, Termine und Zeit (${label})`,
    compact.dateFont === 12 && compact.nameFont === 11.5 && compact.eventFont === 10 && compact.timeFont === 8);
  check(`kompakter Monat zeigt alle Tage und Termine (${label})`,
    compact.days === 31 && compact.chipCount === original.chipCount && compact.eventsInside && compact.overflow <= 1);
  if (width === 1080 && process.env.MONTH_TABLE_DENSITY_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONTH_TABLE_DENSITY_SCREENSHOT, fullPage: true });
  }
  await setConfig({
    month_table_font_size: 22, month_table_row_height: 96,
    month_table_row_padding: 12, month_table_event_gap: 12,
  });
  const large = await measure();
  check(`große Datumsbeschriftung bleibt vollständig einzeilig (${label})`, large.inline && large.fits && large.outerOverflow === 0, JSON.stringify(large));
  check(`große Zeilen wachsen ohne abgeschnittene Termine (${label})`,
    large.emptyHeight > compact.emptyHeight && large.dateFont === 22 && large.eventFont === 20 && large.eventsInside && large.overflow <= 1);
  await setConfig({
    month_table_font_size: 10, month_table_row_height: 16,
    month_table_row_padding: 0, month_table_event_gap: 0,
  });
  const small = await measure();
  check(`kleinste Abstände schneiden keine Inhalte ab (${label})`,
    small.emptyHeight < compact.emptyHeight && small.eventsInside && small.inline && small.fits && small.overflow <= 1);
  await setConfig({
    month_table_inline_date: false, month_table_compact_header: false,
    month_table_font_size: undefined, month_table_row_height: undefined,
    month_table_row_padding: undefined, month_table_event_gap: undefined,
  });
  const restored = await measure();
  check(`Entfernen der Reglerwerte stellt bisheriges Layout wieder her (${label})`,
    restored.stacked && restored.eventFont === 15 && restored.tableHeight === original.tableHeight && restored.headerHeight === original.headerHeight);
  await setConfig({ view: "week", month_table_font_size: 22, month_table_row_padding: 0, month_table_row_height: 16 });
  const week = await measure();
  await setConfig({month_table_font_size: undefined, month_table_row_padding: undefined, month_table_row_height: undefined});
  const unconfiguredWeek = await measure();
  check(`Monatsregler ändern die Wochenansicht nicht (${label})`, week.dateFont === unconfiguredWeek.dateFont && week.eventFont === unconfiguredWeek.eventFont && week.emptyHeight === unconfiguredWeek.emptyHeight);
  check(`keine Konsolenfehler (Monatsregler, ${label})`, errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- weather chips must fit their weekday / month cell -------------- */
for (const [view, sel, width] of [
  ["week", ".wday", 1400],
  ["week", ".wday", 400],
  ["month_table", ".wday", 1400],
  ["month_table", ".wday", 400],
  ["month", ".mcell", 1400],
  ["month", ".mcell", 400],
]) {
  const { page } = await open({ view, width });
  const fit = await page.evaluate((sel) => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    const cells = [...root.querySelectorAll(sel)].filter((c) => c.querySelector(".wx"));
    const bad = cells.filter((c) => {
      const box = c.getBoundingClientRect();
      const wx = c.querySelector(".wx").getBoundingClientRect();
      return wx.right > box.right + 0.5 || wx.left < box.left - 0.5;
    });
    return { n: cells.length, bad: bad.length };
  }, sel);
  check(
    `Wetter passt in ${sel} (${view}, ${width}px)`,
    fit.n > 0 && fit.bad === 0,
    `${fit.n} Zellen mit Wetter, ${fit.bad} zu schmal`,
  );
  await page.close();
}

/* --- family calendar chips must fit their day / month cell ---------- */
for (const [view, sel, width] of [
  ["week", ".wday", 1400],
  ["week", ".wday", 400],
  ["month", ".mcell", 1400],
  ["month", ".mcell", 400],
  ["day", ".famband", 400],
  ["now", ".cdband", 400],
]) {
  const { page } = await open({ view, width });
  const fit = await page.evaluate((sel) => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    const cells = [...root.querySelectorAll(sel)].filter((c) =>
      c.querySelector(".famchip, .cdchip"),
    );
    const bad = cells.filter((c) => {
      const box = c.getBoundingClientRect();
      return [...c.querySelectorAll(".famchip, .cdchip")].some((chip) => {
        const r = chip.getBoundingClientRect();
        // the chip box leaves the cell, or its text spills out of the chip
        // (an ellipsis clips inside the chip and is fine)
        return (
          r.right > box.right + 0.5 ||
          r.left < box.left - 0.5 ||
          chip.scrollWidth > chip.clientWidth + 1
        );
      });
    });
    return { n: cells.length, bad: bad.length };
  }, sel);
  check(
    `Familien-Chips passen in ${sel} (${view}, ${width}px)`,
    fit.n > 0 && fit.bad === 0,
    `${fit.n} Zellen mit Familien-Terminen, ${fit.bad} zu schmal`,
  );
  await page.close();
}

/* --- configurable footer navigation and compact holiday labels ----- */
for (const width of [400, 1080]) {
  const {page, errors} = await open({view: "month_table", width, height: 1920, slim: true, dark: true,
    timezoneId: "Europe/Berlin", time: new Date("2026-12-24T10:00:00+01:00")});
  const configure = async (patch) => {
    await page.evaluate(async patch => {
      const card = document.querySelector("family-board-card-month-table");
      card.setConfig({...card._config, ...patch}); await card.updateComplete;
    }, patch);
    await page.waitForTimeout(150);
  };
  await configure({family_calendars: undefined, header_position: "bottom", navigation_position: "bottom",
    navigation_layout: "spread", equal_view_buttons: true, controls_height: 44, controls_font_size: 16,
    navigation_arrow_width: 60, month_table_full_height: true, month_table_inline_date: true,
    month_table_row_height: 32, month_table_row_padding: 1, month_table_font_size: 12,
    month_table_saturday_color: "#3366ff", month_table_sunday_color: "#cc3344"});
  const measure = () => page.evaluate(() => {
    const card = document.querySelector("family-board-card-month-table"), root = card.renderRoot;
    const wrap = root.querySelector(".weekwrap"), row = root.querySelectorAll(".wday")[23];
    const rect = el => el.getBoundingClientRect();
    const nav = root.querySelector(".bottom-nav .weeknav"), buttons = [...nav.querySelectorAll("button")];
    const widths = [...root.querySelectorAll(".switch button")].map(el => rect(el).width);
    return {rowHeight: rect(row).height, columnWidth: rect(row).width, tableBottom: rect(wrap).bottom,
      footerTop: rect(root.querySelector(".bottom-nav")).top, footerBottom: rect(root.querySelector(".top")).bottom,
      navCount: root.querySelectorAll(".nav-now").length,
      headerBelow: rect(root.querySelector(".top")).top >= rect(wrap).bottom,
      arrowsSpread: Math.abs(rect(buttons[0]).left - rect(nav).left) < 1 && Math.abs(rect(buttons[2]).right - rect(nav).right) < 1,
      monthCentered: Math.abs((rect(buttons[1]).left + rect(buttons[1]).right)/2 - (rect(nav).left + rect(nav).right)/2) < 1,
      equal: Math.max(...widths) - Math.min(...widths) < 1,
      touch: buttons.every(el => rect(el).height >= 44),
      marked: !!row.style.getPropertyValue("--fb-date-highlight"),
      color: row.style.getPropertyValue("--fb-date-highlight"),
      title: row.title, marker: row.querySelector(".date-markers")?.textContent.trim(),
      headings: root.querySelectorAll(".wphead").length,
      outerOverflow: card.scrollWidth - card.clientWidth,
      overflow: wrap.scrollHeight - wrap.clientHeight,
      dayColored: [...root.querySelectorAll(".wday")].filter(el => el.style.getPropertyValue("--fb-date-highlight")).length,
    };
  });
  const before = await measure();
  check(`Bedienleisten unten, nur eine Navigation (${width}px)`, before.headerBelow && before.navCount === 1);
  check(`Pfeile außen, Monat mittig (${width}px)`, before.arrowsSpread && before.monthCentered);
  check(`Ansichtstasten gleich breit und Navigation berührbar (${width}px)`, before.equal && before.touch);
  check(`Wochenendfarben erscheinen im Datumsfeld (${width}px)`, before.dayColored > 0);
  await configure({month_table_marker_calendars: ["calendar.muell"], month_table_marker_mode: "text", month_table_marker_text_color: "#ffffff", month_table_marker_font_size: 12});
  const text = await measure();
  check(`Feiertagstext markiert Datum ohne höhere Zeile (${width}px)`, text.marked && text.marker?.length > 0 && text.rowHeight === before.rowHeight, JSON.stringify(text));
  check(`Kalendermarkierung behält die Datumsspaltenbreite (${width}px)`, text.columnWidth === before.columnWidth && text.overflow <= 1 && text.outerOverflow === 0);
  await configure({month_table_marker_mode: "indicator"});
  const indicator = await measure();
  check(`Farbhinweis behält Tooltip ohne sichtbaren Termintext (${width}px)`, indicator.marked && !indicator.marker && indicator.title.length > 0);
  await configure({month_table_marker_mode: "chip", month_table_marker_grow: true, month_table_date_width: 180});
  const chip = await measure();
  check(`Terminblock mit optionaler Zeilenvergrößerung (${width}px)`, chip.marker?.length > 0 && chip.columnWidth === 180);
  await configure({month_table_marker_grow: false, month_table_fill_height: true});
  const filled = await measure();
  check(`Monat füllt Platz bis zur unteren Bedienleiste (${width}px)`, filled.tableBottom <= filled.footerTop + 1 && filled.footerBottom >= 1900 && filled.footerBottom <= 1920, JSON.stringify(filled));
  if (width === 1080 && process.env.MONTH_TABLE_CONTROLS_SCREENSHOT) await page.screenshot({path: process.env.MONTH_TABLE_CONTROLS_SCREENSHOT, fullPage: true});
  await configure({controls_height: 80, controls_font_size: 24, navigation_arrow_width: 120});
  const overlap = await page.evaluate(() => {
    const nav = document.querySelector("family-board-card-month-table").renderRoot.querySelector(".bottom-nav .weeknav");
    const [left, middle, right] = [...nav.children].map(el => el.getBoundingClientRect());
    return left.right > middle.left + 1 || middle.right > right.left + 1;
  });
  check(`maximale Knopfgrößen ohne überlappende Monatsbeschriftung (${width}px)`, !overlap);
  await page.setViewportSize({width, height: 2160});
  await page.waitForTimeout(200);
  const resized = await measure();
  check(`Höhenfüllung folgt geänderter Bildschirmgröße (${width}px)`, Math.abs(resized.footerBottom - 2144) <= 2);
  const monthBefore = await page.locator("family-board-card-month-table").locator(".nav-now").textContent();
  await page.locator("family-board-card-month-table").getByRole("button", {name: "Nächster Monat", exact: true}).click();
  const monthAfter = await page.locator("family-board-card-month-table").locator(".nav-now").textContent();
  check(`Monatswechsel über untere Navigation funktioniert (${width}px)`, monthBefore !== monthAfter);
  check(`keine Laufzeitfehler (Bedienleisten/Markierungen, ${width}px)`, errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- swipe: pages where nothing scrolls, never fights a scroll ------- */
{
  // a real touch gesture through Chrome's input pipeline, so the browser
  // itself decides whether it is a scroll (that is the point of the check)
  const touchSwipe = async (page, x0, y0, x1, y1) => {
    const cdp = await page.context().newCDPSession(page);
    const point = (x, y) => [{ x, y, id: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(x0, y0) });
    for (let i = 1; i <= 8; i++) {
      const x = x0 + ((x1 - x0) * i) / 8;
      const y = y0 + ((y1 - y0) * i) / 8;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(x, y) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(300);
  };
  const state = (page, scroller) =>
    page.evaluate((scroller) => {
      const el = document.querySelector("family-board-card-month-table");
      const box = el.renderRoot.querySelector(scroller);
      return { day: el._day, week: el._weekOffset, month: el._monthOffset, scrolled: Math.round(box?.scrollLeft ?? 0) };
    }, scroller);
  for (const [view, width, scroller, expectPage] of [
    ["day", 1400, ".board", true], // nothing scrolls sideways: the swipe pages
    ["week", 1400, ".weekwrap", true],
    ["month_table", 1400, ".weekwrap", true],
    ["timeline", 400, ".tlwrap", false], // the timeline scrolls sideways: scrolling wins
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: true,
      isMobile: width < 600,
    });
    const at = new Date();
    at.setHours(10, 20, 0, 0);
    await page.clock.install({ time: at });
    await page.goto(`http://127.0.0.1:${PORT}/tools/preview/index.html?view=${view}&swipe=1`);
    await page.waitForTimeout(1500);
    // across the grid itself, right to left, inside the viewport
    const y = await page.evaluate((scroller) => {
      const r = document
        .querySelector("family-board-card-month-table")
        .renderRoot.querySelector(scroller)
        .getBoundingClientRect();
      return Math.round(Math.min(r.top + r.height * 0.6, innerHeight - 40));
    }, scroller);
    const before = await state(page, scroller);
    await touchSwipe(page, width * 0.75, y, width * 0.2, y);
    const after = await state(page, scroller);
    const paged = after.day !== before.day || after.week !== before.week || after.month !== before.month;
    check(
      expectPage
        ? `Wischen blättert (${view}, ${width}px)`
        : `Wischen lässt seitliches Scrollen in Ruhe (${view}, ${width}px)`,
      expectPage ? paged : !paged && after.scrolled !== before.scrolled,
      `Tag ${before.day}→${after.day}, Woche ${before.week}→${after.week}, Monat ${before.month}→${after.month}, scrollLeft ${before.scrolled}→${after.scrolled}`,
    );
    await page.close();
  }
}

/* --- accessibility: axe-core over every view ------------------------ */
// Structure, roles, names and ARIA must be clean everywhere. Colour contrast
// is checked separately below: most of it comes from the user's HA theme and
// from past events that are faded on purpose (past_opacity).
const AXE = await readFile(join(ROOT, "node_modules/axe-core/axe.min.js"), "utf8");
const axe = (page, context, options) =>
  page.addScriptTag({ content: AXE }).then(() =>
    page.evaluate(
      async ([context, options]) => {
        const res = await window.axe.run(context ?? document.querySelector("family-board-card-month-table"), {
          resultTypes: ["violations"],
          ...options,
        });
        return res.violations.map((v) => `${v.id} ×${v.nodes.length}`);
      },
      [context, options],
    ),
  );
for (const [view, dark, dialog, night] of [
  ["now"],
  ["day"],
  ["timeline"],
  ["week"],
  ["month"],
  ["month_table"],
  ["agenda"],
  ["day", true],
  ["day", false, true],
  ["day", false, false, true],
]) {
  const { page } = await open(
    night
      ? {
          view,
          night: true,
          time: (() => {
            const d = new Date();
            d.setHours(23, 10, 0, 0);
            return d;
          })(),
        }
      : { view, dark },
  );
  if (dialog) {
    await page.evaluate(() =>
      document.querySelector("family-board-card-month-table").renderRoot.querySelector(".event").click(),
    );
    await page.waitForTimeout(300);
  }
  const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  const name = `${view}${dark ? " dunkel" : ""}${dialog ? " + Dialog" : ""}${night ? " nachts" : ""}`;
  check(`axe: keine Barrierefreiheits-Fehler (${name})`, found.length === 0, found.join(", "));
  await page.close();
}

/* --- date markers and family events open their event ----------------- */
for (const mode of ["text", "chip"]) {
  for (const width of [1400, 400]) {
    const { page, errors } = await open({ view: "month_table", width });
    const name = `Markierung als ${mode}, ${width}px`;
    const before = await page.evaluate(async (mode) => {
      const card = document.querySelector("family-board-card-month-table");
      card.setConfig({
        ...card._config,
        family_calendars: ["calendar.muell"],
        month_table_marker_calendars: ["calendar.ferien"],
        month_table_marker_mode: mode,
        month_table_marker_grow: true, // date and weather fill the row: without it the label is clipped
      });
      await card.updateComplete;
      await new Promise((ok) => setTimeout(ok, 100));
      await card.updateComplete;
      const root = card.renderRoot;
      const marker = root.querySelector(`button.date-marker-${mode}`);
      const style = marker && getComputedStyle(marker);
      const box = marker?.getBoundingClientRect();
      const cell = marker?.closest(".wday").getBoundingClientRect();
      return {
        markers: root.querySelectorAll(`button.date-marker-${mode}`).length,
        family: root.querySelectorAll(".wday button.famchip").length,
        border: style && [style.borderLeftWidth, style.borderTopWidth].join(" "),
        inside: !!box && box.height >= 12 && box.left >= cell.left - 1 && box.right <= cell.right + 1,
      };
    }, mode);
    check(
      `Markierungen und Familientermine sind Knöpfe (${name})`,
      before.markers > 0 && before.family > 0 && before.inside &&
        before.border === (mode === "chip" ? "3px 0px" : "0px 0px"),
      JSON.stringify(before),
    );
    const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
    check(`axe: keine Barrierefreiheits-Fehler (${name})`, found.length === 0, found.join(", "));
    for (const sel of [`button.date-marker-${mode}`, ".wday button.famchip"]) {
      await page.locator("family-board-card-month-table").locator(sel).first().click();
      const after = await page.evaluate(async () => {
        const card = document.querySelector("family-board-card-month-table");
        await card.updateComplete;
        const open = { dialog: !!card.renderRoot.querySelector(".dialog"), table: !!card.renderRoot.querySelector(".month-table") };
        card._closeDialog();
        await card.updateComplete;
        return open;
      });
      check(`Antippen öffnet den Termin (${name}, ${sel})`, after.dialog && after.table, JSON.stringify(after));
    }
    check(`keine Konsolenfehler (${name})`, errors.length === 0, errors.join(" | "));
    await page.close();
  }
}

/* --- the new warnings, rides and the photo screensaver ------------- */
// late warning, rides and private markers in the day, now and agenda views
for (const [view, dark] of [["day"], ["day", true], ["now"], ["agenda"]]) {
  const { page, errors } = await open({ view, dark, extra: "&late=1&rides=1" });
  const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  const name = `${view}${dark ? " dunkel" : ""} + Fahrten/zuhause`;
  check(`axe: keine Barrierefreiheits-Fehler (${name})`, found.length === 0, found.join(", "));
  check(`keine Konsolenfehler (${name})`, errors.length === 0, errors.join(" | "));
  if (view === "day") {
    const sel = ".alert.a-late, .alert.a-ride, .eride";
    const n = await page.evaluate(
      (sel) => document.querySelector("family-board-card-month-table").renderRoot.querySelectorAll(sel).length,
      sel,
    );
    const contrast = await axe(
      page,
      { include: [{ fromShadowDom: ["family-board-card-month-table", sel] }] },
      { runOnly: ["color-contrast"] },
    );
    check(
      `Kontrast ausreichend: Warn-Chips und Fahrer (${name})`,
      n >= 3 && contrast.length === 0,
      `${n} Elemente; ${contrast.join(", ")}`,
    );
  }
  await page.close();
}

// the slideshow: same height as the board, readable clock, ends with a key
{
  const { page, errors } = await open({ view: "day", extra: "&saver=1" });
  const boardH = await page.evaluate(
    () => document.querySelector("family-board-card-month-table").offsetHeight,
  );
  await page.clock.fastForward(65000);
  await page.waitForTimeout(1500);
  const shown = await page.evaluate(() => {
    const el = document.querySelector("family-board-card-month-table");
    const card = el.renderRoot.querySelector(".saver");
    const img = el.renderRoot.querySelector(".saverimg");
    return {
      on: !!card,
      h: el.offsetHeight,
      photo: !!img && img.complete && img.naturalWidth > 0,
    };
  });
  check(
    "Bildschirmschoner startet mit Foto, so hoch wie das Board",
    shown.on && shown.photo && Math.abs(shown.h - boardH) <= 2,
    `an: ${shown.on}, Foto: ${shown.photo}, ${boardH}px → ${shown.h}px`,
  );
  const found = await axe(page, null);
  check(
    "axe: keine Barrierefreiheits-Fehler (Bildschirmschoner)",
    found.length === 0,
    found.join(", "),
  );
  await page.evaluate(() =>
    document.querySelector("family-board-card-month-table").renderRoot.querySelector(".saver").focus(),
  );
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  const back = await page.evaluate(
    () => !!document.querySelector("family-board-card-month-table").renderRoot.querySelector(".board"),
  );
  check("Enter beendet den Bildschirmschoner", back);
  check("keine Konsolenfehler (Bildschirmschoner)", errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- companion app: pin board, wall message, presence, message menu ---- */
for (const [view, dark] of [["now"], ["now", true], ["timeline"], ["day"]]) {
  const { page, errors } = await open({ view, dark, extra: "&phone=1" });
  const name = `${view}${dark ? " dunkel" : ""} + Handy`;
  const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  check(`axe: keine Barrierefreiheits-Fehler (${name})`, found.length === 0, found.join(", "));
  const sel = ".pin, .wallmsg";
  const contrast = await axe(
    page,
    { include: [{ fromShadowDom: ["family-board-card-month-table", sel] }] },
    { runOnly: ["color-contrast"] },
  );
  check(
    `Kontrast ausreichend: Pinnwand und Nachricht (${name})`,
    contrast.length === 0,
    contrast.join(", "),
  );
  check(`keine Konsolenfehler (${name})`, errors.length === 0, errors.join(" | "));
  await page.close();
}
// the day header must line up with the columns below, with or without the message button
for (const extra of ["", "&phone=1"]) {
  const { page } = await open({ view: "day", extra });
  const off = await page.evaluate(() => {
    const r = document.querySelector("family-board-card-month-table").renderRoot;
    const heads = [...r.querySelectorAll(".header-row .phead")].map((e) =>
      e.getBoundingClientRect(),
    );
    const cols = [...r.querySelectorAll(".col")].map((e) => e.getBoundingClientRect());
    return heads.map((h, i) =>
      Math.round(Math.abs(h.left - cols[i].left) + Math.abs(h.width - cols[i].width)),
    );
  });
  check(
    `Tageskopf und Spalten bündig${extra ? " (mit Nachrichten-Knopf)" : ""}`,
    off.length > 0 && off.every((d) => d <= 1),
    off.join(", "),
  );
  await page.close();
}
{
  const { page, errors } = await open({ view: "now", extra: "&phone=1" });
  await page.evaluate(() =>
    document.querySelector("family-board-card-month-table").renderRoot.querySelector(".pingbtn").click(),
  );
  await page.waitForTimeout(300);
  const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  check(
    "axe: keine Barrierefreiheits-Fehler (Nachrichten-Menü)",
    found.length === 0,
    found.join(", "),
  );
  const fits = await page.evaluate(() => {
    const m = document.querySelector("family-board-card-month-table").renderRoot.querySelector(".pingmenu");
    const b = m.getBoundingClientRect();
    return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight;
  });
  check("Nachrichten-Menü passt auf den Schirm", fits);
  check("keine Konsolenfehler (Nachrichten-Menü)", errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- every ready-made style: clean structure, readable event text ------ */
// the clear style follows Home Assistant's dark mode itself: every view, both modes;
// a Home Assistant theme picked with ha_theme goes through the same checks
const LOOKS = [
  ...["planner", "blueprint", "aurora", "concrete", "night", "contrast"].map((s) => [
    s,
    `&style=${s}`,
    ["day", "week"],
  ]),
  ["clear", "&style=clear", ["now", "day", "timeline", "week", "month", "agenda"]],
  ["ha_theme Sunset", "&theme=Sunset", ["day", "week"]],
  // the classic look in the views the loop above does not cover
  ["classic", "", ["now", "timeline", "month", "agenda"]],
];
for (const [style, extra, views] of LOOKS) {
  for (const dark of [false, true]) {
    for (const view of views) {
      const { page, errors } = await open({ view, dark, extra });
      const name = `${style}, ${view}${dark ? ", dunkel" : ""}`;
      const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
      check(
        `axe: keine Barrierefreiheits-Fehler (Stil ${name})`,
        found.length === 0,
        found.join(", "),
      );
      const sel = {
        day: ".event:not(.past) .etitle, .event:not(.past) .etime",
        week: ".wchip:not(.past)",
        now: ".nrow",
        timeline: ".tlbar:not(.past)",
        month: ".mchip:not(.past)",
        agenda: ".agenda-row:not(.past), .agenda-date",
      }[view];
      const contrast = await axe(
        page,
        { include: [{ fromShadowDom: ["family-board-card-month-table", sel] }] },
        { runOnly: ["color-contrast"] },
      );
      check(
        `Kontrast ausreichend: Termine (Stil ${name})`,
        contrast.length === 0,
        contrast.join(", "),
      );
      check(`keine Konsolenfehler (Stil ${name})`, errors.length === 0, errors.join(" | "));
      await page.close();
    }
  }
}

/* --- contrast of the card's own small texts on tinted event blocks --- */
for (const dark of [false, true]) {
  for (const [view, sel] of [
    ["day", ".event:not(.past) .etime"],
    ["week", ".wchip:not(.past) small"],
    ["month_table", ".wchip:not(.past) small"],
    ["now", ".nrow .nnext, .nrow .nuntil, .nrow .nstat"],
  ]) {
    const { page } = await open({ view, dark });
    const found = await axe(
      page,
      { include: [{ fromShadowDom: ["family-board-card-month-table", sel] }] },
      { runOnly: ["color-contrast"] },
    );
    check(
      `Kontrast ausreichend: ${sel} (${view}${dark ? ", dunkel" : ""})`,
      found.length === 0,
      found.join(", "),
    );
    await page.close();
  }
}

/* --- keyboard: tab lists, dialog focus and focus trap ---------------- */
{
  const { page } = await open({ view: "day" });
  const active = () =>
    page.evaluate(() => {
      const a = document.querySelector("family-board-card-month-table").renderRoot.activeElement;
      return a
        ? { tag: a.tagName, text: a.textContent.trim(), inDialog: !!a.closest(".dialog") }
        : {};
    });
  await page.keyboard.press("Tab");
  const first = await active();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  const moved = await active();
  check(
    "Pfeiltaste wechselt die Ansicht",
    first.text === "Tag" && moved.text === "Zeitstrahl",
    `${first.text} → ${moved.text}`,
  );
  // the whole tab list is a single Tab stop
  await page.keyboard.press("Tab");
  const after = await active();
  check("Ansichts-Tabs sind ein einziger Tab-Stopp", after.text !== "Woche", after.text);
  await page.keyboard.press("ArrowLeft"); // harmless outside a tab list
  await page.evaluate(() => {
    const el = document.querySelector("family-board-card-month-table");
    el._view = "day";
  });
  await page.waitForTimeout(800);
  await page.evaluate(() =>
    document.querySelector("family-board-card-month-table").renderRoot.querySelector(".event").focus(),
  );
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  check("Dialog bekommt den Fokus", (await active()).inDialog === true);
  let stayed = true;
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(i < 8 ? "Tab" : "Shift+Tab");
    if (!(await active()).inDialog) stayed = false;
  }
  check("Tab bleibt im Dialog", stayed);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const back = await active();
  check(
    "Fokus kehrt nach Escape zum Termin zurück",
    back.tag === "DIV" && !back.inDialog,
    back.text,
  );
  await page.close();
}

/* --- nothing may scroll sideways out of the card -------------------- */
for (const [view, width] of [
  ["day", 400],
  ["agenda", 400],
  ["week", 400],
  ["month", 400],
  ["month_table", 400],
]) {
  const { page } = await open({ view, width });
  const bleed = await page.evaluate(() => {
    const el = document.querySelector("family-board-card-month-table");
    return el.scrollWidth - el.clientWidth;
  });
  check(`${view} läuft bei ${width}px nicht seitlich aus`, bleed <= 0, `${bleed}px`);
  await page.close();
}

/* --- search: open, type, read the count, close with Escape ----------- */
for (const [dark, width] of [
  [false, 1400],
  [true, 1400],
  [false, 400],
]) {
  const name = `${width}px${dark ? ", dunkel" : ""}`;
  const { page, errors } = await open({ view: "agenda", dark, width, extra: "&search=1" });
  const shadow = (sel) =>
    page.evaluateHandle(
      (s) => document.querySelector("family-board-card-month-table").shadowRoot.querySelector(s),
      sel,
    );
  await (await shadow(".searchbtn")).asElement().click();
  await page.waitForTimeout(100);
  const focused = await page.evaluate(
    () => document.querySelector("family-board-card-month-table").shadowRoot.activeElement?.tagName,
  );
  check(`Suche: Eingabefeld hat den Fokus (${name})`, focused === "INPUT", focused);
  await page.keyboard.type("schule");
  await page.waitForTimeout(100);
  const r = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").shadowRoot;
    return {
      rows: root.querySelectorAll(".agenda-row").length,
      count: root.querySelector(".searchcount")?.textContent?.trim(),
    };
  });
  check(
    `Suche: findet nur Passendes (${name})`,
    r.rows >= 1 && /Treffer/.test(r.count ?? ""),
    JSON.stringify(r),
  );
  const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  check(`axe: Suche ohne Barrierefreiheits-Fehler (${name})`, found.length === 0, found.join(", "));
  const contrast = await axe(
    page,
    { include: [{ fromShadowDom: ["family-board-card-month-table", ".searchbar"] }] },
    { runOnly: ["color-contrast"] },
  );
  check(`Kontrast ausreichend: Suchleiste (${name})`, contrast.length === 0, contrast.join(", "));
  const bleed = await page.evaluate(() => {
    const el = document.querySelector("family-board-card-month-table");
    return el.scrollWidth - el.clientWidth;
  });
  check(`Suche läuft bei ${width}px nicht seitlich aus`, bleed <= 0, `${bleed}px`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  const after = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").shadowRoot;
    return {
      bar: !!root.querySelector(".searchbar"),
      rows: root.querySelectorAll(".agenda-row").length,
    };
  });
  check(
    `Suche: Escape schließt und zeigt wieder alles (${name})`,
    !after.bar && after.rows > r.rows,
    JSON.stringify(after),
  );
  check(`keine Konsolenfehler (Suche, ${name})`, errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- tasks: check off on the board, undo, overdue counter ------------- */
for (const [view, dark, width] of [
  ["day", false, 1400],
  ["day", true, 1400],
  ["agenda", false, 400],
]) {
  const name = `${view}, ${width}px${dark ? ", dunkel" : ""}`;
  const { page, errors } = await open({ view, dark, width, extra: "&tasks=1" });
  const state = () =>
    page.evaluate(() => {
      const r = document.querySelector("family-board-card-month-table").shadowRoot;
      return {
        boxes: r.querySelectorAll(".taskchip .taskbox.check, .agenda-row .taskbox.check").length,
        pill: r.querySelector(".overdue-pill")?.textContent?.trim() ?? "",
        toast: r.querySelector(".toast")?.textContent?.trim() ?? "",
      };
    });
  const before = await state();
  check(
    `Aufgaben: Kästchen und Zähler da (${name})`,
    before.boxes === 4 && /1 überfällig/.test(before.pill),
    JSON.stringify(before),
  );
  const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  check(
    `axe: Aufgaben ohne Barrierefreiheits-Fehler (${name})`,
    found.length === 0,
    found.join(", "),
  );
  const contrast = await axe(
    page,
    { include: [{ fromShadowDom: ["family-board-card-month-table", ".overdue-pill"] }] },
    { runOnly: ["color-contrast"] },
  );
  check(
    `Kontrast ausreichend: Zähler überfällig (${name})`,
    contrast.length === 0,
    contrast.join(", "),
  );
  // keyboard: Tab onto the first box, Space checks it off
  await page.evaluate(() =>
    document.querySelector("family-board-card-month-table").shadowRoot.querySelector(".taskbox.check").focus(),
  );
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  const after = await state();
  check(
    `Aufgaben: Leertaste hakt ab, Toast bietet Rückgängig (${name})`,
    after.boxes === 3 && /Rückgängig/.test(after.toast),
    JSON.stringify(after),
  );
  const box = await page.evaluate(() => {
    const b = document
      .querySelector("family-board-card-month-table")
      .shadowRoot.querySelector(".taskbox.check");
    const r = b.getBoundingClientRect();
    return Math.round(Math.min(r.width, r.height));
  });
  check(`Aufgaben: Kästchen groß genug zum Tippen (${name})`, box >= 18, `${box}px`);
  const bleed = await page.evaluate(() => {
    const el = document.querySelector("family-board-card-month-table");
    return el.scrollWidth - el.clientWidth;
  });
  check(`Aufgaben laufen bei ${width}px nicht seitlich aus`, bleed <= 0, `${bleed}px`);
  check(`keine Konsolenfehler (Aufgaben, ${name})`, errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- simple mode -------------------------------------------------------- */
for (const [view, dark, width] of [
  ["day", false, 1400],
  ["day", true, 1400],
  ["tasks", false, 400],
]) {
  const name = `${view}, ${width}px${dark ? ", dunkel" : ""}`;
  const { page, errors } = await open({
    view,
    dark,
    width,
    writable: true,
    extra: "&tasks=1&simple=1",
  });
  const r = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").shadowRoot;
    return {
      tabs: [...root.querySelectorAll(".switch button")].map((b) => b.textContent.trim()),
      edit: !!root.querySelector(".event.draggable, .quickbtn"),
      boxes: root.querySelectorAll(".taskbox.check").length,
    };
  });
  check(
    `Einfacher Modus: ruhige Ansichten, nichts bearbeitbar, Kästchen da (${name})`,
    r.tabs.join() === "Jetzt,Tag,Aufgaben" && !r.edit && r.boxes > 0,
    JSON.stringify(r),
  );
  const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  check(`axe: einfacher Modus ohne Fehler (${name})`, found.length === 0, found.join(", "));
  const bleed = await page.evaluate(() => {
    const el = document.querySelector("family-board-card-month-table");
    return el.scrollWidth - el.clientWidth;
  });
  check(`Einfacher Modus läuft bei ${width}px nicht seitlich aus`, bleed <= 0, `${bleed}px`);
  check(`keine Konsolenfehler (einfacher Modus, ${name})`, errors.length === 0, errors.join(" | "));
  await page.close();
}

/* --- tasks view ------------------------------------------------------- */
for (const [dark, width] of [
  [false, 1400],
  [true, 1400],
  [false, 400],
]) {
  const name = `${width}px${dark ? ", dunkel" : ""}`;
  const { page, errors } = await open({ view: "tasks", dark, width, extra: "&tasks=1" });
  const r = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").shadowRoot;
    return {
      cols: root.querySelectorAll(".tcol").length,
      items: root.querySelectorAll(".titem").length,
    };
  });
  check(
    `Aufgaben-Ansicht: Spalten und Aufgaben (${name})`,
    r.cols === 2 && r.items === 4,
    JSON.stringify(r),
  );
  const found = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  check(`axe: Aufgaben-Ansicht ohne Fehler (${name})`, found.length === 0, found.join(", "));
  const contrast = await axe(
    page,
    { include: [{ fromShadowDom: ["family-board-card-month-table", ".tasksview"] }] },
    { runOnly: ["color-contrast"] },
  );
  check(
    `Kontrast ausreichend: Aufgaben-Ansicht (${name})`,
    contrast.length === 0,
    contrast.join(", "),
  );
  const bleed = await page.evaluate(() => {
    const el = document.querySelector("family-board-card-month-table");
    return el.scrollWidth - el.clientWidth;
  });
  check(`Aufgaben-Ansicht läuft bei ${width}px nicht seitlich aus`, bleed <= 0, `${bleed}px`);
  check(
    `keine Konsolenfehler (Aufgaben-Ansicht, ${name})`,
    errors.length === 0,
    errors.join(" | "),
  );
  await page.close();
}

/* --- lists, meal plan and quick add (day view, writable) ------------- */
for (const [dark, width] of [
  [false, 1400],
  [true, 1400],
  [false, 400],
]) {
  const name = `${width}px${dark ? ", dunkel" : ""}`;
  const { page, errors } = await open({
    view: "day",
    dark,
    width,
    writable: true,
    extra: "&tasks=1",
  });
  const root = (fn) => page.evaluate(fn);
  const lists = await root(
    () => document.querySelector("family-board-card-month-table").shadowRoot.querySelectorAll(".list").length,
  );
  check(`Listen nebeneinander da (${name})`, lists === 2, String(lists));
  const contrastL = await axe(
    page,
    { include: [{ fromShadowDom: ["family-board-card-month-table", ".lists"] }] },
    { runOnly: ["color-contrast"] },
  );
  check(`Kontrast ausreichend: Listen (${name})`, contrastL.length === 0, contrastL.join(", "));
  // meal dialog
  await root(() =>
    document
      .querySelector("family-board-card-month-table")
      .shadowRoot.querySelector("button.famchip.meal")
      .click(),
  );
  await page.waitForTimeout(150);
  const meal = await root(() => {
    const r = document.querySelector("family-board-card-month-table").shadowRoot;
    return {
      items: r.querySelectorAll(".mealing li").length,
      shop: !!r.querySelector(".mealshop"),
    };
  });
  check(
    `Essen: Zutaten und Einkaufsknopf (${name})`,
    meal.items === 3 && meal.shop,
    JSON.stringify(meal),
  );
  const foundM = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  check(`axe: Essens-Dialog ohne Fehler (${name})`, foundM.length === 0, foundM.join(", "));
  await page.keyboard.press("Escape");
  await root(() => {
    const r = document.querySelector("family-board-card-month-table").shadowRoot;
    r.querySelector(".mealmenu .pingcancel")?.click();
  });
  await page.waitForTimeout(100);
  // quick add
  await root(() =>
    document.querySelector("family-board-card-month-table").shadowRoot.querySelector(".quickbtn").click(),
  );
  await page.waitForTimeout(100);
  await page.keyboard.type("Anna Fußball Samstag 11 Uhr");
  await page.waitForTimeout(100);
  const prev = await root(() =>
    document
      .querySelector("family-board-card-month-table")
      .shadowRoot.querySelector(".quickpreview")
      ?.textContent?.trim(),
  );
  check(
    `Termin per Satz: Vorschau (${name})`,
    /Anna · .* · 11:00 · Fußball/.test(prev ?? ""),
    prev,
  );
  const foundQ = await axe(page, null, { rules: { "color-contrast": { enabled: false } } });
  check(`axe: Satz-Eingabe ohne Fehler (${name})`, foundQ.length === 0, foundQ.join(", "));
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  const dlg = await root(
    () =>
      document
        .querySelector("family-board-card-month-table")
        .shadowRoot.querySelector(".dialog input[type=text]")?.value,
  );
  check(`Termin per Satz: Enter öffnet den ausgefüllten Dialog (${name})`, dlg === "Fußball", dlg);
  const bleed = await page.evaluate(() => {
    const el = document.querySelector("family-board-card-month-table");
    return el.scrollWidth - el.clientWidth;
  });
  check(`Listen/Essen laufen bei ${width}px nicht seitlich aus`, bleed <= 0, `${bleed}px`);
  check(
    `keine Konsolenfehler (Listen/Essen/Satz, ${name})`,
    errors.length === 0,
    errors.join(" | "),
  );
  await page.close();
}

/* --- both real bundles must work together, in either load order ----- */
/* --- footer stays visible when a day board fills the screen ---------- */
{
  const {page} = await open({view: "day", width: 1080, height: 1920, slim: true});
  await page.evaluate(async () => {
    const card = document.querySelector("family-board-card-month-table");
    card.setConfig({...card._config, full_height: true, fit_height: true, header_position: "bottom", navigation_position: "bottom", controls_height: 44});
    await card.updateComplete;
  });
  await page.waitForTimeout(200);
  const visible = await page.evaluate(() => {
    const root = document.querySelector("family-board-card-month-table").renderRoot;
    return root.querySelector(".top").getBoundingClientRect().bottom <= innerHeight &&
      root.querySelector(".board").getBoundingClientRect().bottom <= root.querySelector(".bottom-nav").getBoundingClientRect().top + 1;
  });
  check("Untere Bedienleisten bleiben bei voller Tageshöhe im Bildschirm", visible);
  await page.close();
}

if (UPSTREAM_BUNDLE) {
  for (const compare of ["upstream-first", "fork-first"]) {
    const { page, errors } = await open({ view: "month_table", compare });
    const together = await page.evaluate(async (order) => {
      const original = document.querySelector("family-board-card");
      const fork = document.querySelector("family-board-card-month-table");
      const cards = order === "upstream-first" ? [original, fork] : [fork, original];
      const editors = [];
      for (const card of cards) {
        const editor = await card.constructor.getConfigElement();
        editor.hass = card.hass;
        editor.setConfig(card._config);
        document.body.appendChild(editor);
        await editor.updateComplete;
        editors.push({ tag: editor.localName, rendered: !!editor.shadowRoot?.querySelector("ha-form") });
        editor.remove();
      }
      const types = window.customCards.map(card => card.type);
      return {
        rendered: !!original.shadowRoot?.querySelector(".monthwrap") &&
          !!fork.shadowRoot?.querySelector(".month-table") && original.constructor !== fork.constructor,
        stubs: [original, fork].map(card => card.constructor.getStubConfig().type),
        picker: types.filter(type => type === "family-board-card").length === 1 &&
          types.filter(type => type === "family-board-card-month-table").length === 1,
        editors,
        month: original.shadowRoot.querySelector(".nav-now").textContent.trim(),
      };
    }, compare);
    check(`Original und Fork rendern gleichzeitig (${compare})`, together.rendered);
    check(`Neue Karten behalten ihren eigenen Typ (${compare})`,
      together.stubs.join(",") === "custom:family-board-card,custom:family-board-card-month-table");
    check(`Beide Einträge im Kartenwähler (${compare})`, together.picker);
    check(`Beide Editoren rendern unabhängig (${compare})`,
      together.editors.every(editor => editor.rendered) &&
      together.editors.map(editor => editor.tag).sort().join(",") ===
        "ha-family-board-card-editor,ha-family-board-card-month-table-editor");
    await page.locator("family-board-card-month-table").getByRole("button", { name: "Nächster Monat", exact: true }).click();
    await page.waitForTimeout(200);
    const months = await page.evaluate(() => ["family-board-card", "family-board-card-month-table"].map(tag =>
      document.querySelector(tag).shadowRoot.querySelector(".nav-now").textContent.trim()));
    check(`Navigation des Forks lässt Original unverändert (${compare})`,
      months[0] === together.month && months[1] !== together.month);
    check(`Keine Registrierungs- oder Laufzeitfehler (${compare})`, errors.length === 0, errors.join(" | "));
    await page.close();
  }
} else {
  console.log("  skip Paralleler Betrieb: UPSTREAM_BUNDLE_PATH auf das Original-Bundle setzen");
}

await finish();
