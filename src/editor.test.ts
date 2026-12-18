// @vitest-environment happy-dom
/* ------------------------------------------------------------------ */
/*  Editor tests. `ha-form` is Home Assistant's own element and does   */
/*  not exist here, but the editor hands it its label and helper       */
/*  functions as properties - which is exactly what we want to check.  */
/* ------------------------------------------------------------------ */
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { FALLBACK_COLORS, PALETTES } from "./ha-family-board-card";

beforeAll(async () => {
  await import("./editor");
});

type Schema = {
  name: string;
  type?: string;
  title?: string;
  schema?: Schema[];
  selector?: { number?: { mode?: string; min?: number; max?: number; step?: number } };
};
type Form = HTMLElement & {
  data: Record<string, unknown>;
  computeLabel: (s: { name: string }) => string;
  computeHelper: (s: { name: string }) => string | undefined;
  schema: Schema[];
};

const mounted: HTMLElement[] = [];

async function mountEditor(
  config: Record<string, unknown> = {},
  lang = "de",
  services: Record<string, Record<string, unknown>> = {},
) {
  const el = document.createElement("ha-family-board-card-month-table-editor") as HTMLElement & {
    setConfig(c: unknown): void;
    hass: unknown;
    updateComplete: Promise<unknown>;
  };
  el.setConfig({
    type: "custom:family-board-card-month-table",
    persons: [{ name: "Anna", calendar: "calendar.anna" }],
    ...config,
  });
  el.hass = { locale: { language: lang }, states: {}, services };
  document.body.appendChild(el);
  mounted.push(el);
  await el.updateComplete;
  const root = el.shadowRoot as ShadowRoot;
  const forms = [...root.querySelectorAll("ha-form")] as Form[];
  return {
    el,
    root,
    settings: forms[forms.length - 1],
    text: () => (root.textContent ?? "").replace(/\s+/g, " ").trim(),
    /** Flatten the expandable groups into one list of field names. */
    fields: () => {
      const out: string[] = [];
      const walk = (schema: Schema[]) =>
        schema.forEach((s) => (s.schema ? walk(s.schema) : out.push(s.name)));
      walk(forms[forms.length - 1].schema);
      return out;
    },
    groupTitles: () =>
      forms[forms.length - 1].schema.filter((s) => s.type === "expandable").map((s) => s.title),
  };
}

afterEach(() => {
  mounted.splice(0).forEach((el) => el.remove());
});

describe("editor language", () => {
  it("labels and helper texts follow the Home Assistant language", async () => {
    const de = await mountEditor();
    expect(de.settings.computeLabel({ name: "view" })).toBe("Standardansicht");
    expect(de.settings.computeHelper({ name: "show_focus" })).toContain("Kompakte Leiste");

    const en = await mountEditor({}, "en");
    expect(en.settings.computeLabel({ name: "view" })).toBe("Default view");
    expect(en.settings.computeHelper({ name: "show_focus" })).toContain("Compact bar");
  });

  it("falls back to English for a language we do not ship", async () => {
    const fr = await mountEditor({}, "it");
    expect(fr.settings.computeLabel({ name: "view" })).toBe("Default view");
  });

  it("shows the raw option name rather than nothing for an unknown field", async () => {
    const de = await mountEditor();
    expect(de.settings.computeLabel({ name: "some_future_option" })).toBe("some_future_option");
    expect(de.settings.computeHelper({ name: "some_future_option" })).toBeUndefined();
  });

  it("translates the group titles and the section headings", async () => {
    const de = await mountEditor();
    expect(de.groupTitles().join(" ")).toContain("Ansichten");
    expect(de.text()).toContain("Personen");

    const en = await mountEditor({}, "en");
    expect(en.groupTitles().join(" ")).toContain("Views");
    expect(en.text()).toContain("People");
  });

  it("greets an empty card in the right language", async () => {
    const de = await mountEditor({ persons: [] });
    expect(de.text()).toContain("Willkommen beim Familienplan");
    const en = await mountEditor({ persons: [] }, "en");
    expect(en.text()).toContain("Welcome to the family board");
  });
});

describe("editor colours", () => {
  /**
   * The swatches must be the colours the card actually paints. They used to be
   * a separate palette, so picking a colour in the editor gave a person a hue
   * the card would never assign on its own - and a different one again from the
   * Family Task Card, which shares this palette.
   */
  it("offers exactly the palette the card paints with", async () => {
    const { root } = await mountEditor();
    const swatches = [...root.querySelectorAll(".person .swatch:not(.none)")].map((el) =>
      (el.getAttribute("style") ?? "").replace("background:", "").trim(),
    );
    expect(swatches).toEqual(FALLBACK_COLORS);
  });

  it("previews a person in the colour the card will use", async () => {
    const { root } = await mountEditor({ persons: [{ name: "Anna" }, { name: "Ben" }] });
    const dots = [...root.querySelectorAll(".person .pdot")].map((el) =>
      (el.getAttribute("style") ?? "").replace("background:", "").trim(),
    );
    expect(dots).toEqual([FALLBACK_COLORS[0], FALLBACK_COLORS[1]]);
  });
});

describe("editor schema", () => {
  it("only offers timeline and day settings for the views in use", async () => {
    const dayOnly = await mountEditor({ views: ["day"] });
    expect(dayOnly.fields()).toContain("hour_height");
    expect(dayOnly.fields()).not.toContain("hour_width");

    const timeline = await mountEditor({ views: ["timeline"] });
    expect(timeline.fields()).toContain("hour_width");

    const agenda = await mountEditor({ views: ["agenda"] });
    expect(agenda.fields()).not.toContain("hour_height");
    expect(agenda.fields()).toContain("hide_past");
  });

  it("reveals the gap threshold only once the day check is on", async () => {
    expect((await mountEditor()).fields()).not.toContain("gap_min");
    expect((await mountEditor({ show_alerts: true })).fields()).toContain("gap_min");
  });

  it("reveals the weather switch only once an entity is picked", async () => {
    expect((await mountEditor()).fields()).not.toContain("show_weather");
    expect((await mountEditor({ weather_entity: "weather.home" })).fields()).toContain(
      "show_weather",
    );
  });
});

describe("editor presets", () => {
  const clickPreset = async (label: string, lang = "de") => {
    const { el, root } = await mountEditor({}, lang);
    const changed: unknown[] = [];
    el.addEventListener("config-changed", (e) => changed.push((e as CustomEvent).detail.config));
    const button = [...root.querySelectorAll(".presets button")].find((b) =>
      (b.textContent ?? "").includes(label),
    ) as HTMLButtonElement;
    button.click();
    return changed[0] as Record<string, unknown>;
  };

  it("the wall tablet profile turns on the kiosk settings", async () => {
    const cfg = await clickPreset("Wandtablet");
    expect(cfg).toMatchObject({ view: "day", full_height: true, fit_height: true });
    expect(cfg.persons).toHaveLength(1); // people survive a profile switch
  });

  it("the phone profile starts in the agenda", async () => {
    const cfg = await clickPreset("Handy");
    expect(cfg.view).toBe("agenda");
    expect(cfg.full_height).toBeUndefined();
  });
});

it("offers the localized month table and its empty-person filter", async () => {
  const { el, fields } = await mountEditor({ views: ["month_table"], view: "month_table" });
  expect(fields()).toContain("hide_empty_persons");
  expect((el as any)._viewOptions()).toContainEqual({
    value: "month_table",
    label: "Monatstabelle",
  });
  const en = await mountEditor({ views: ["month_table"] }, "en");
  expect((en.el as any)._viewOptions()).toContainEqual({
    value: "month_table",
    label: "Month table",
  });
});

describe("month table today styling", () => {
  it("shows the shade by default and the width slider only for an outline", async () => {
    const base = await mountEditor({ view: "month_table" });
    expect(base.settings.data.month_table_today_style).toBe("background");
    expect(base.fields()).toContain("month_table_today_color");
    expect(base.fields()).not.toContain("month_table_today_outline_width");

    const outlined = await mountEditor({
      view: "month_table",
      month_table_today_style: "outline",
      month_table_today_color: "#008b7b",
    });
    expect(outlined.settings.computeLabel({ name: "month_table_today_outline_width" })).toBe(
      "Heute: Stärke der Umrandung",
    );
    expect(outlined.fields()).toContain("month_table_today_outline_width");
    expect(outlined.settings.data.month_table_today_outline_width).toBe(2);
    expect(outlined.settings.data.month_table_today_color).toEqual([0, 139, 123]);

    let config: Record<string, unknown> = {};
    outlined.el.addEventListener("config-changed", (event) => {
      config = (event as CustomEvent).detail.config;
    });
    outlined.settings.dispatchEvent(
      new CustomEvent("value-changed", {
        detail: { value: { ...outlined.settings.data, month_table_today_outline_width: 4 } },
      }),
    );
    expect(config).toMatchObject({
      month_table_today_style: "outline",
      month_table_today_color: "#008b7b",
      month_table_today_outline_width: 4,
    });
  });

  it("defaults color-indicator markings to a line unless a style is set", async () => {
    const config = { view: "month_table", month_table_marker_mode: "indicator" };
    const indicator = await mountEditor(config);
    expect(indicator.fields()).toContain("month_table_marker_line_width");
    expect(indicator.fields()).not.toContain("month_table_marker_background_opacity");

    const explicit = await mountEditor({ ...config, month_table_marker_style: "both" });
    expect(explicit.fields()).toContain("month_table_marker_background_opacity");
  });
});

describe("fixed card height", () => {
  it("exposes an optional pixel field in the layout settings", async () => {
    const { fields, settings } = await mountEditor({ view: "agenda", views: ["agenda"] });
    expect(fields()).toContain("card_height");
    expect(settings.data.card_height).toBeUndefined();
    expect(settings.computeLabel({ name: "card_height" })).toBe("Feste Kartenhöhe");
    expect(settings.computeHelper({ name: "card_height" })).toContain("Navigation");
  });

  it("saves the height and removes it when the field is cleared", async () => {
    const { el, settings } = await mountEditor({ card_height: 640, month_table_row_height: 24 });
    const configs: Array<Record<string, unknown>> = [];
    el.addEventListener("config-changed", (event) =>
      configs.push((event as CustomEvent).detail.config),
    );
    const change = (height?: number) =>
      settings.dispatchEvent(
        new CustomEvent("value-changed", {
          detail: { value: { ...settings.data, card_height: height } },
        }),
      );
    change(720);
    expect(configs[0]).toMatchObject({ card_height: 720, month_table_row_height: 24 });
    change();
    change(0);
    expect(configs).toHaveLength(3);
    for (const config of configs.slice(1)) {
      expect(config).not.toHaveProperty("card_height");
      expect(config.month_table_row_height).toBe(24);
    }
  });
});

describe("full month layout option", () => {
  it("offers the switch in Layout when the month table is available", async () => {
    for (const config of [{ views: ["month_table"] }, { view: "month_table" }]) {
      const { settings } = await mountEditor(config);
      const layout = settings.schema.find((s) => s.title?.includes("Layout"));
      expect(layout?.schema?.map((s) => s.name)).toContain("month_table_full_height");
    }
    const { fields } = await mountEditor({ view: "month", views: ["month", "week"] });
    expect(fields()).not.toContain("month_table_full_height");
  });

  it("explains the full height option in German and English", async () => {
    const de = await mountEditor({ view: "month_table" });
    const en = await mountEditor({ view: "month_table" }, "en");
    const field = { name: "month_table_full_height" };
    expect(de.settings.computeLabel(field)).toBe("In Monatsübersicht ganzen Monat anzeigen");
    expect(en.settings.computeLabel(field)).toBe("Show the entire month in the month table");
    expect(de.settings.computeHelper(field)).toContain("Dashboard");
    expect(en.settings.computeHelper(field)).toContain("dashboard");
  });

  it("saves both switch states without losing calendars or people", async () => {
    const calendars = { "calendar.anna": { color: "#abcdef" } };
    const { el, settings } = await mountEditor({ view: "month_table", calendars });
    const changes: Record<string, unknown>[] = [];
    el.addEventListener("config-changed", (e) => changes.push((e as CustomEvent).detail.config));
    for (const enabled of [true, false]) {
      settings.dispatchEvent(
        new CustomEvent("value-changed", {
          detail: { value: { month_table_full_height: enabled } },
        }),
      );
      const config = changes[changes.length - 1];
      expect(config).toMatchObject({
        view: "month_table",
        month_table_full_height: enabled,
        persons: [{ name: "Anna", calendar: "calendar.anna" }],
        calendars,
      });
      el.setConfig(config);
      await el.updateComplete;
    }
  });
});

describe("month table density controls", () => {
  const density = {
    month_table_inline_date: true,
    month_table_compact_header: true,
    month_table_font_size: 14,
    month_table_row_height: 24,
    month_table_row_padding: 0,
    month_table_event_gap: 0,
  };

  it("offers localized sliders and switches only for the month table", async () => {
    for (const lang of ["de", "en"]) {
      const { settings } = await mountEditor({ views: ["month_table"] }, lang);
      const layout = settings.schema.find((s) => s.title?.includes("Layout"))!.schema!;
      for (const [name, value] of Object.entries(density)) {
        const field = layout.find((s) => s.name === name)!;
        expect(field).toBeDefined();
        expect(settings.computeLabel(field)).not.toBe(name);
        expect(settings.computeHelper(field)).toBeTruthy();
        if (typeof value === "number") expect(field.selector?.number?.mode).toBe("slider");
      }
    }
    const { fields } = await mountEditor({ views: ["day", "week", "month"] });
    for (const name of Object.keys(density)) expect(fields()).not.toContain(name);
  });

  it("preserves zero spacing and both switch states when saving settings", async () => {
    const { el, settings } = await mountEditor({
      view: "month_table",
      month_table_full_height: true,
    });
    const changes: Record<string, unknown>[] = [];
    el.addEventListener("config-changed", (e) => changes.push((e as CustomEvent).detail.config));
    for (const enabled of [true, false]) {
      const value = {
        ...density,
        month_table_inline_date: enabled,
        month_table_compact_header: enabled,
      };
      settings.dispatchEvent(new CustomEvent("value-changed", { detail: { value } }));
      const config = changes[changes.length - 1];
      expect(config).toMatchObject({ ...value, month_table_full_height: true });
      expect(config.persons).toEqual([{ name: "Anna", calendar: "calendar.anna" }]);
      el.setConfig(config);
      await el.updateComplete;
    }
  });

  it("clears month sizing when the user resets layout settings", async () => {
    const { el, root } = await mountEditor({ ...density, month_table_full_height: true });
    let config: Record<string, unknown> = {};
    el.addEventListener("config-changed", (e) => {
      config = (e as CustomEvent).detail.config;
    });
    const reset = root.querySelectorAll<HTMLButtonElement>(".presets button")[2];
    reset.click();
    for (const key of [...Object.keys(density), "month_table_full_height"]) {
      expect(config[key]).toBeUndefined();
    }
    expect(config.persons).toEqual([{ name: "Anna", calendar: "calendar.anna" }]);
  });
});

describe("wall-display editor", () => {
  it("shows four localized sliders with the effective defaults for both highlight sources", async () => {
    for (const lang of ["de", "en"]) {
      const { settings, fields } = await mountEditor(
        { view: "month_table", month_table_weekend_style: "both" },
        lang,
      );
      for (const source of ["weekend", "marker"]) {
        const width = `month_table_${source}_line_width`,
          opacity = `month_table_${source}_background_opacity`;
        expect(fields()).toContain(width);
        expect(fields()).toContain(opacity);
        expect(settings.computeLabel({ name: width })).not.toBe(width);
        expect(settings.computeLabel({ name: opacity })).not.toBe(opacity);
        expect(settings.data[width]).toBe(4);
        expect(settings.data[opacity]).toBe(24);
      }
    }
    const underlined = await mountEditor({
      view: "month_table",
      month_table_weekend_style: "underline",
      month_table_marker_style: "background",
    });
    expect(underlined.settings.data.month_table_weekend_line_width).toBe(3);
    expect(underlined.settings.data.month_table_weekend_background_opacity).toBeUndefined();
    expect(underlined.settings.data.month_table_marker_line_width).toBeUndefined();
    expect(underlined.fields()).not.toContain("month_table_weekend_background_opacity");
    expect(underlined.fields()).not.toContain("month_table_marker_line_width");
  });

  it.each([
    ["month_table_weekend_line_width", 12, 4],
    ["month_table_marker_line_width", 12, 4],
    ["month_table_weekend_background_opacity", 100, 24],
    ["month_table_marker_background_opacity", 100, 24],
  ])(
    "bounds invalid YAML values for the %s slider while retaining zero",
    async (name, maximum, fallback) => {
      const key = String(name);
      for (const [value, expected] of [
        [-5, 0],
        [999, maximum],
        [0, 0],
        [NaN, fallback],
        [Infinity, fallback],
        ["invalid", fallback],
        [null, fallback],
      ]) {
        const { settings } = await mountEditor({
          view: "month_table",
          month_table_weekend_style: "both",
          [key]: value,
        });
        expect(settings.data[key]).toBe(expected);
      }
    },
  );

  it("saves zero and full-opacity settings without dropping separate source values", async () => {
    const { el, settings } = await mountEditor({
      view: "month_table",
      month_table_weekend_style: "both",
      month_table_marker_style: "both",
    });
    let changed: any;
    el.addEventListener("config-changed", (event) => {
      changed = (event as CustomEvent).detail.config;
    });
    const values = {
      month_table_weekend_line_width: 0,
      month_table_weekend_background_opacity: 0,
      month_table_marker_line_width: 12,
      month_table_marker_background_opacity: 100,
    };
    settings.dispatchEvent(
      new CustomEvent("value-changed", { detail: { value: { ...settings.data, ...values } } }),
    );
    expect(changed).toMatchObject(values);
    expect(changed.persons).toEqual([{ name: "Anna", calendar: "calendar.anna" }]);
    el.setConfig({
      ...changed,
      month_table_weekend_style: "line",
      month_table_marker_style: "background",
    });
    await el.updateComplete;
    const forms = [...el.shadowRoot!.querySelectorAll("ha-form")];
    const form = forms[forms.length - 1] as Form;
    expect(form.data).toMatchObject(values);
  });
  it("offers separate localized style pickers for weekend and calendar highlights", async () => {
    for (const lang of ["de", "en"]) {
      const { settings } = await mountEditor(
        { view: "month_table", month_table_marker_mode: "indicator" },
        lang,
      );
      const layout = settings.schema.find((group) => group.title?.includes("Layout"))!;
      for (const name of ["month_table_weekend_style", "month_table_marker_style"]) {
        const field = layout.schema?.find((field) => field.name === name)!;
        expect(settings.computeLabel(field)).not.toBe(name);
        const options = (field as any).selector.select.options;
        expect(options.map((option: any) => option.value)).toEqual([
          "line",
          "background",
          "both",
          "underline",
        ]);
        expect(options.every((option: any) => option.label !== `o_highlight_${option.value}`)).toBe(
          true,
        );
      }
    }
  });
  it("offers separate localized weekend and calendar row-color switches", async () => {
    for (const lang of ["de", "en"]) {
      const { fields, settings } = await mountEditor(
        { view: "month_table", month_table_marker_mode: "indicator" },
        lang,
      );
      for (const name of ["month_table_weekend_full_row", "month_table_marker_full_row"]) {
        expect(fields()).toContain(name);
        expect(settings.computeLabel({ name })).not.toBe(name);
        expect(settings.computeHelper({ name })).toBeTruthy();
      }
    }
    const { fields } = await mountEditor({ view: "week", views: ["week"] });
    expect(fields()).not.toContain("month_table_weekend_full_row");
    expect(fields()).not.toContain("month_table_marker_full_row");
  });
  it("hides text-only controls for color indicators and restores them for visible labels", async () => {
    const saved = {
      view: "month_table",
      month_table_marker_grow: true,
      month_table_marker_font_size: 22,
      month_table_marker_text_color: "#abcdef",
    };
    const { el, fields } = await mountEditor({ ...saved, month_table_marker_mode: "indicator" });
    expect(fields()).toContain("month_table_marker_color");
    for (const name of [
      "month_table_marker_text_color",
      "month_table_marker_font_size",
      "month_table_marker_grow",
    ])
      expect(fields()).not.toContain(name);
    el.setConfig({
      ...saved,
      type: "custom:family-board-card-month-table",
      persons: [{ name: "Anna" }],
      month_table_marker_mode: "text",
    });
    await el.updateComplete;
    const form = [...el.shadowRoot!.querySelectorAll("ha-form")].pop() as Form & {
      data: Record<string, unknown>;
    };
    const layout = form.schema.find((group) => group.title?.includes("Layout"))!;
    expect(layout.schema?.map((field) => field.name)).toContain("month_table_marker_grow");
    expect(form.data.month_table_marker_grow).toBe(true);
    expect(form.data.month_table_marker_font_size).toBe(22);
  });
  it("offers navigation controls and localized marking controls", async () => {
    for (const lang of ["de", "en"]) {
      const { fields, settings } = await mountEditor({ view: "month_table" }, lang);
      for (const name of [
        "header_position",
        "navigation_position",
        "navigation_layout",
        "equal_view_buttons",
        "controls_height",
        "month_table_marker_calendars",
        "month_table_marker_keep_columns",
        "month_table_marker_mode",
        "month_table_marker_text_color",
        "month_table_fill_height",
      ]) {
        expect(fields()).toContain(name);
        expect(settings.computeLabel({ name })).not.toBe(name);
      }
    }
  });
  it("round-trips the HA color picker without losing calendars", async () => {
    const { el, settings } = await mountEditor({
      view: "month_table",
      month_table_saturday_color: "#ff8800",
      month_table_marker_calendars: ["calendar.holidays"],
    });
    expect((settings as any).data.month_table_saturday_color).toEqual([255, 136, 0]);
    let changed: any;
    el.addEventListener("config-changed", (event) => {
      changed = (event as CustomEvent).detail.config;
    });
    settings.dispatchEvent(
      new CustomEvent("value-changed", {
        detail: {
          value: { month_table_saturday_color: [1, 2, 3], month_table_sunday_color: null },
        },
      }),
    );
    expect(changed.month_table_saturday_color).toBe("#010203");
    expect(changed.month_table_sunday_color).toBeNull();
    expect(changed.month_table_marker_calendars).toEqual(["calendar.holidays"]);
  });
});

describe("private calendar switch", () => {
  it("writes private: true for a calendar and removes it again", async () => {
    const { el, root } = await mountEditor({
      persons: [{ name: "Anna", calendar: ["calendar.anna", "calendar.work"] }],
    });
    const seen: Array<Record<string, unknown>> = [];
    el.addEventListener("config-changed", (e) =>
      seen.push((e as CustomEvent).detail.config as Record<string, unknown>),
    );
    const boxes = root.querySelectorAll<HTMLInputElement>(".cal-private:not(.cal-route) input");
    expect(boxes).toHaveLength(2);
    expect(root.querySelector(".cal-private")?.textContent).toContain("nur „Privat“");
    boxes[1].checked = true;
    boxes[1].dispatchEvent(new Event("change"));
    expect(seen[seen.length - 1]?.calendars).toEqual({ "calendar.work": { private: true } });
    el.setConfig(seen[seen.length - 1]!);
    await el.updateComplete;
    const again = root.querySelectorAll<HTMLInputElement>(".cal-private:not(.cal-route) input");
    expect(again[1].checked).toBe(true);
    again[1].checked = false;
    again[1].dispatchEvent(new Event("change"));
    expect(seen[seen.length - 1]?.calendars).toBeUndefined();
  });
});

describe("shared calendar routing", () => {
  it("writes route_by_prefix and offers strip_prefix only once routing is on", async () => {
    const { el, root } = await mountEditor({
      persons: [
        { name: "Anna", calendar: ["calendar.anna"] },
        { name: "Family", calendar: ["calendar.family"] },
      ],
    });
    const seen: Array<Record<string, unknown>> = [];
    el.addEventListener("config-changed", (e) =>
      seen.push((e as CustomEvent).detail.config as Record<string, unknown>),
    );
    let boxes = root.querySelectorAll<HTMLInputElement>(".cal-route input");
    expect(boxes).toHaveLength(2); // one per calendar
    boxes[1].checked = true;
    boxes[1].dispatchEvent(new Event("change"));
    expect(seen[seen.length - 1]?.calendars).toEqual({
      "calendar.family": { route_by_prefix: true },
    });
    el.setConfig(seen[seen.length - 1]!);
    await el.updateComplete;
    boxes = root.querySelectorAll<HTMLInputElement>(".cal-route input");
    expect(boxes).toHaveLength(4); // + strip_prefix and name_flags for the routed one
    expect(boxes[3].checked).toBe(true); // names count by default
    boxes[2].checked = true;
    boxes[2].dispatchEvent(new Event("change"));
    expect(seen[seen.length - 1]?.calendars).toEqual({
      "calendar.family": { route_by_prefix: true, strip_prefix: true },
    });
    el.setConfig(seen[seen.length - 1]!);
    await el.updateComplete;
    boxes = root.querySelectorAll<HTMLInputElement>(".cal-route input");
    boxes[3].checked = false;
    boxes[3].dispatchEvent(new Event("change"));
    expect(seen[seen.length - 1]?.calendars).toEqual({
      "calendar.family": { route_by_prefix: true, strip_prefix: true, name_flags: false },
    });
  });
});

describe("phone and pin board settings", () => {
  it("offers the companion-app phones Home Assistant knows, plus finding them automatically", async () => {
    const { root } = await mountEditor({}, "de", {
      notify: {
        mobile_app_bens_pixel: {},
        mobile_app_annas_iphone: {},
        persistent_notification: {},
      },
    });
    const form = root.querySelector(".person ha-form") as HTMLElement & {
      schema: Array<{ name: string; selector: any }>;
    };
    const notify = form.schema.find((f) => f.name === "notify")!;
    expect(notify.selector.select.options).toEqual([
      { value: "auto", label: "Automatisch finden (über die Person)" },
      { value: "mobile_app_annas_iphone", label: "annas_iphone" },
      { value: "mobile_app_bens_pixel", label: "bens_pixel" },
    ]);
    expect(form.schema.some((f) => f.name === "eta")).toBe(true);
  });

  it("groups pin board, wall messages, presence, topics and ride reminders", async () => {
    const { fields, groupTitles } = await mountEditor({ message_entity: "input_text.wand" });
    expect(groupTitles()).toContain("📱 Handy & Pinnwand");
    for (const f of [
      "pinboard",
      "message_entity",
      "message_hours",
      "show_presence",
      "ping_topics",
      "ride_push",
    ])
      expect(fields()).toContain(f);
  });
});

describe("title flags", () => {
  it("shows prefix lists as one text and drops emptied fields", async () => {
    const { el, root } = await mountEditor({
      persons: [
        {
          name: "René",
          calendar: "calendar.family",
          title_prefix: ["R:", "R/", "R+B"],
          claim_prefix: "R",
        },
      ],
    });
    const form = root.querySelector(".person ha-form") as HTMLElement & {
      data: Record<string, unknown>;
      computeHelper: (s: { name: string }) => string | undefined;
    };
    expect(form.data.title_prefix).toBe("R:; R/; R+B");
    expect(form.computeHelper({ name: "title_prefix" })).toContain("R+B");
    const seen: Array<Record<string, any>> = [];
    el.addEventListener("config-changed", (e) =>
      seen.push((e as CustomEvent).detail.config as Record<string, any>),
    );
    form.dispatchEvent(
      new CustomEvent("value-changed", {
        detail: { value: { ...form.data, title_prefix: "R:; B+R", claim_prefix: "" } },
      }),
    );
    const person = seen[seen.length - 1].persons[0];
    expect(person.title_prefix).toBe("R:; B+R");
    expect("claim_prefix" in person).toBe(false);
  });
});

describe("look: style, palette and colours", () => {
  type Ed = HTMLElement & { setConfig(c: unknown): void; updateComplete: Promise<unknown> };
  const changes = (el: HTMLElement) => {
    const seen: Array<Record<string, unknown>> = [];
    el.addEventListener("config-changed", (e) =>
      seen.push((e as CustomEvent).detail.config as Record<string, unknown>),
    );
    return seen;
  };
  const dotColors = (root: ShadowRoot, sel: string) =>
    [...root.querySelectorAll(sel)].map((el) =>
      (el.getAttribute("style") ?? "").replace("background:", "").trim(),
    );

  it("offers every style and writes the chosen one; Classic removes it again", async () => {
    const { el, root } = await mountEditor();
    const seen = changes(el);
    const tiles = [...root.querySelectorAll<HTMLButtonElement>(".look")];
    expect(tiles.map((t) => t.dataset.style)).toEqual([
      "classic",
      "planner",
      "blueprint",
      "aurora",
      "concrete",
      "night",
      "contrast",
      "clear",
    ]);
    expect(tiles.map((t) => t.textContent!.trim())).toEqual([
      "Klassisch",
      "Planer",
      "Bauplan",
      "Aurora",
      "Beton & Holz",
      "Nachthimmel",
      "Hoher Kontrast",
      "Klar",
    ]);
    tiles[2].click();
    expect(seen[seen.length - 1].style).toBe("blueprint");
    (el as Ed).setConfig(seen[seen.length - 1]);
    await (el as Ed).updateComplete;
    expect(root.querySelector(".look.on")?.getAttribute("data-style")).toBe("blueprint");
    root.querySelector<HTMLButtonElement>('.look[data-style="classic"]')!.click();
    expect("style" in seen[seen.length - 1]).toBe(false);
  });

  it("offers the installed Home Assistant themes and writes ha_theme", async () => {
    const { el, root } = await mountEditor();
    const seen = changes(el);
    const form = root.querySelector<HTMLElement & { schema: unknown; data: unknown }>(
      "ha-form.ha-theme",
    )!;
    expect(form.schema).toEqual([{ name: "ha_theme", selector: { theme: {} } }]);
    const pick = (value: string) =>
      form.dispatchEvent(
        new CustomEvent("value-changed", { detail: { value: { ha_theme: value } } }),
      );
    pick("Sunset");
    expect(seen[seen.length - 1].ha_theme).toBe("Sunset");
    (el as Ed).setConfig(seen[seen.length - 1]);
    await (el as Ed).updateComplete;
    expect(form.data).toEqual({ ha_theme: "Sunset" });
    pick("");
    expect("ha_theme" in seen[seen.length - 1]).toBe(false);
  });

  it("shows switches that are on by default as on, and keeps them out of the YAML", async () => {
    const { el, settings } = await mountEditor({ show_tasks: false });
    const data = (settings as unknown as { data: Record<string, unknown> }).data;
    expect([
      data.drag_drop,
      data.show_now_line,
      data.show_progress,
      data.dim_past,
      data.show_tasks,
    ]).toEqual([true, true, true, true, false]);
    const seen = changes(el);
    settings.dispatchEvent(
      new CustomEvent("value-changed", {
        detail: { value: { ...data, show_tasks: true, drag_drop: false } },
      }),
    );
    const last = seen[seen.length - 1];
    expect("show_tasks" in last).toBe(false); // back on = back to the default
    expect(last.drag_drop).toBe(false);
    expect("show_now_line" in last).toBe(false);
  });

  it("groups to-dos, lists and meals, with the to-do switch first", async () => {
    const { el, settings } = await mountEditor({
      persons: [{ name: "Anna", calendar: "calendar.anna", tasks: "todo.anna" }],
    });
    const group = (settings.schema as Schema[]).find(
      (g) => g.title === "✅ To-dos, Listen & Essen",
    )!;
    expect(group.schema!.map((f) => f.name)).toEqual([
      "show_tasks",
      "task_check",
      "show_overdue",
      "lists",
      "meal_calendars",
    ]);
    (el as Ed).setConfig({
      type: "custom:family-board-card",
      persons: [{ name: "Anna", calendar: "calendar.anna", tasks: "todo.anna" }],
      show_tasks: false,
    });
    await (el as Ed).updateComplete;
    const off = (settings.schema as Schema[]).find((g) => g.title === "✅ To-dos, Listen & Essen")!;
    expect(off.schema!.map((f) => f.name)).toEqual(["show_tasks", "lists", "meal_calendars"]);
  });

  it("offers every card, person and calendar option somewhere in the visual editor", async () => {
    // the sources as text (Vite's ?raw), to compare the option lists with the editor
    const src = (await import("./ha-family-board-card.ts?raw")).default;
    const ed = (await import("./editor.ts?raw")).default;
    const block = (start: string) => {
      const i = src.indexOf(start);
      return src.slice(i, src.indexOf("\n}\n", i));
    };
    const keys = (text: string) => [...text.matchAll(/^\s{2,6}([a-z_]+)\??:/gm)].map((m) => m[1]);
    const card = keys(block("export interface FamilyBoardConfig"));
    const person = keys(block("interface PersonConfig"));
    const missing = [...card, ...person].filter((k) => !new RegExp(`["\\.]${k}["\\s:,)]`).test(ed));
    // persons and calendars have their own editors; everything else must be reachable without YAML
    expect(missing.filter((k) => !["persons", "type"].includes(k))).toEqual([]);
  });

  it("writes the background picture with its dimming, and removes both together", async () => {
    const { el, root } = await mountEditor();
    const seen = changes(el);
    const form = () =>
      root.querySelector<HTMLElement & { schema: Array<{ name: string }> }>("ha-form.bg-image")!;
    expect(form().schema.map((s) => s.name)).toEqual(["background_image"]);
    form().dispatchEvent(
      new CustomEvent("value-changed", {
        detail: { value: { background_image: " /local/wand.jpg ", background_dim: 60 } },
      }),
    );
    const last = seen[seen.length - 1];
    expect([last.background_image, last.background_dim]).toEqual(["/local/wand.jpg", 60]);
    (el as Ed).setConfig(last);
    await (el as Ed).updateComplete;
    expect(form().schema.map((s) => s.name)).toEqual(["background_image", "background_dim"]);
    form().dispatchEvent(
      new CustomEvent("value-changed", {
        detail: { value: { background_image: "", background_dim: 60 } },
      }),
    );
    const cleared = seen[seen.length - 1];
    expect("background_image" in cleared || "background_dim" in cleared).toBe(false);
  });

  it("a palette changes the person dots and the colours offered per person", async () => {
    const { el, root } = await mountEditor({
      persons: [{ name: "Anna" }, { name: "Ben" }],
      palette: "colorblind",
    });
    expect(dotColors(root, ".person .pdot")).toEqual(PALETTES.colorblind.slice(0, 2));
    expect(dotColors(root, ".person:first-child .swatch:not(.none)")).toEqual(PALETTES.colorblind);
    const seen = changes(el);
    root.querySelector<HTMLButtonElement>(".pal")!.click(); // Standard
    expect("palette" in seen[seen.length - 1]).toBe(false);
  });

  it("sets and clears the theme colours", async () => {
    const { el, root } = await mountEditor();
    const seen = changes(el);
    const row = (key: string) =>
      [...root.querySelectorAll(".color-row")].find((r) =>
        r.querySelector(".swatch")?.getAttribute("aria-label")?.startsWith(key),
      )!;
    row("Hintergrund").querySelector<HTMLButtonElement>(".swatch")!.click();
    expect(seen[seen.length - 1].background_color).toBe("#ffffff");
    row("Akzentfarbe").querySelectorAll<HTMLButtonElement>(".swatch")[2].click();
    expect(seen[seen.length - 1].accent_color).toBe("#7c3aed");
    (el as Ed).setConfig(seen[seen.length - 1]);
    await (el as Ed).updateComplete;
    row("Akzentfarbe").querySelector<HTMLButtonElement>(".swatch.none")!.click();
    expect("accent_color" in seen[seen.length - 1]).toBe(false);
  });
});
