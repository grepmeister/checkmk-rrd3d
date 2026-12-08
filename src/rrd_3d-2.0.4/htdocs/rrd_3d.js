/*
  rrd_3d.js – script of the Checkmk page "RRD 3D".

  Shows one Checkmk metric as an interactive 3D "fence" chart (one ribbon per day,
  week or month), an hourly heatmap per ribbon and a "heat bar" of the hourly mean
  over all ribbons.

  How it works (short version)
  ----------------------------
  * The page /<site>/check_mk/rrd_three_d.py is a Checkmk GUI page, written by the plug-in
    ~/local/share/check_mk/web/plugins/pages/rrd_3d.py. It contains the HTML skeleton
    and loads this script and Plotly from ~/local/share/check_mk/web/htdocs/
    (served at /<site>/check_mk/local/...).
  * This script talks to the Checkmk REST API with fetch(). The browser sends the
    Checkmk GUI session cookie along, so no extra login is needed.
  * Checkmk's Content-Security-Policy only allows scripts from the same server, so
    Plotly is served next to this file (plotly-4.1.1.min.js) instead of from a CDN.
    plotly.js is MIT licensed; its license and the licenses of the libraries bundled
    in it are in plotly-4.1.1.LICENSE.txt next to this file.
  * Colours follow the user's Checkmk theme (light or dark): rrd_3d.css defines them
    as CSS variables, and the charts read them from there (see chartStyle()).
  * URL parameters (all optional):
      host=<host name>  service=<service name>  metric=<metric id>
      period=day|week|month   (what one ribbon stands for, default: day)
      count=<number>          (how many ribbons; days 1..14, weeks 1..12, months 1..12)
      days=<1..14>            (older form of count, for period=day)
    Example: rrd_three_d.py?host=myhost&service=CPU%20utilization&metric=util&period=week&count=4

  Plotly documentation
  --------------------
  * Function reference (react / purge / toImage):
      https://plotly.com/javascript/plotlyjs-function-reference/
  * Trace types used: surface, scatter3d, heatmap
      https://plotly.com/javascript/reference/surface/
      https://plotly.com/javascript/reference/scatter3d/
      https://plotly.com/javascript/reference/heatmap/
  * 3D scene layout (axes, camera, aspect ratio):
      https://plotly.com/javascript/reference/layout/scene/
      https://plotly.com/javascript/3d-camera-controls/
  * Config options (mode bar, scroll zoom, responsive):
      https://plotly.com/javascript/configuration-options/
*/

"use strict";

/* =====================================================================
   1. Settings
   ===================================================================== */

// This page lives at /<site>/check_mk/rrd_three_d.py,
// the REST API at /<site>/check_mk/api/1.0.
const API = location.pathname.replace(/\/check_mk\/.*$/, "/check_mk/api/1.0");

// The first path segment is the site name. Passing it to the metric endpoint
// makes the request faster in distributed setups.
const SITE = location.pathname.split("/")[1];

// What one ribbon of the fence stands for. Per kind: the label of the count
// slider, how many ribbons are shown by default and at most, and the x axis
// (the position inside a ribbon).
// Note: Checkmk keeps 30-minute values for about 90 days by default and only
// 6-hour values after that, so months further back look coarse.
const PERIODS = {
  day: {
    countLabel: "Days to show", defaultCount: 7, maxCount: 14, letter: "d",
    xaxis: { title: { text: "Hour of day" }, range: [0, 24], tickvals: [0, 3, 6, 9, 12, 15, 18, 21, 24] },
  },
  week: {
    countLabel: "Weeks to show", defaultCount: 4, maxCount: 12, letter: "w",
    xaxis: {
      title: { text: "Day of week" }, range: [0, 7],
      tickvals: [0, 1, 2, 3, 4, 5, 6, 7],                       // at midnight
      ticktext: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", ""],
    },
  },
  month: {
    countLabel: "Months to show", defaultCount: 3, maxCount: 12, letter: "m",
    xaxis: { title: { text: "Day of month" }, range: [1, 32], tickvals: [1, 5, 10, 15, 20, 25, 30] },
  },
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Seven colour pairs for the ribbons: a dark one for the line on top of a wall,
// a light one for the wall itself. A ribbon keeps its colour when the number of
// ribbons changes: days are coloured by weekday (index 0 = Sunday), weeks by
// week number and months by month number.
const RIBBON_COLORS = [
  { line: "#c33e7a", wall: "#db8baf" },   // 0  e.g. Sun
  { line: "#7a5bc9", wall: "#af9ddf" },   // 1  e.g. Mon
  { line: "#2a78b5", wall: "#7faed3" },   // 2  e.g. Tue
  { line: "#1baf7a", wall: "#76cfaf" },   // 3  e.g. Wed
  { line: "#8fbf2f", wall: "#bcd982" },   // 4  e.g. Thu
  { line: "#e0a91f", wall: "#eccb79" },   // 5  e.g. Fri
  { line: "#e3632d", wall: "#eea181" },   // 6  e.g. Sat
];

// Width of the line on top of each ribbon. The mouse has to be on this line to
// get the hover box, so a wider line is easier to hit.
const LINE_WIDTH = 5;

// Colour scale of the heatmaps: green (low) over yellow to red (high).
// Format: [[position 0..1, colour], ...]  The colours are those of the
// ColorBrewer "RdYlGn" palette, reversed so that low values are green.
// https://plotly.com/javascript/reference/heatmap/#heatmap-colorscale
const HEATMAP_COLORS = [
  [0.0, "rgb(26,152,80)"],     // dark green
  [0.2, "rgb(145,207,96)"],    // light green
  [0.4, "rgb(217,239,139)"],   // yellow-green
  [0.6, "rgb(254,224,139)"],   // yellow
  [0.8, "rgb(252,141,89)"],    // orange
  [1.0, "rgb(215,48,39)"],     // red
];

/**
 * Font and colours of the charts, taken from the CSS variables in rrd_3d.css, which
 * follow the user's Checkmk theme (light "facelift" or dark "modern-dark").
 * Spread into every chart layout: { ...chartStyle(), ... }
 * https://plotly.com/javascript/reference/layout/#layout-font
 */
function chartStyle() {
  const css = getComputedStyle($("rrd-3d"));
  const text = css.getPropertyValue("--text").trim();
  const background = css.getPropertyValue("--page-bg").trim();
  const grid = css.getPropertyValue("--grid").trim();
  const popup = css.getPropertyValue("--popup-bg").trim();
  // Axis colours of the 3D scene (grid lines, zero line, axis line and labels).
  const sceneAxis = { color: text, gridcolor: grid, zerolinecolor: grid, linecolor: grid };
  return {
    font: { family: "Inter, Verdana, Arial, sans-serif", size: 12, color: text },
    paper_bgcolor: background,     // background around the plot (also in the SVG)
    plot_bgcolor: background,      // background of the plot area
    // Used by the 3D chart (fenceLayout): axes, hover lines and the legend.
    scene: { xaxis: sceneAxis, yaxis: sceneAxis, zaxis: sceneAxis },
    spikecolor: text,
    // Hover box: theme background and text colour. Without this Plotly fills the box
    // with the colour of the trace, and the theme's text colour (e.g. white in the
    // dark theme) is unreadable on the light ribbon colours.
    // https://plotly.com/javascript/reference/layout/#layout-hoverlabel
    hoverlabel: { bgcolor: popup, bordercolor: grid, font: { color: text } },
  };
}

// Hover lines in the 3D chart ("spikes"): when the mouse is on a point, Plotly draws
// lines from it to the walls of the box. Default width is 2 px; 3 px is easier to see.
// The colour is set from the theme in fenceLayout().
// https://plotly.com/javascript/reference/layout/scene/#layout-scene-xaxis-spikethickness
const SPIKES = { showspikes: true, spikethickness: 3 };

// Start position of the 3D camera. "eye" is where the camera is, "center" the point
// it looks at (both relative to the middle of the scene). Chosen so the fence fills
// the chart area.  https://plotly.com/javascript/3d-camera-controls/
const CAMERA = {
  eye: { x: 1.615, y: -1.955, z: 1.02 },
  center: { x: 0, y: -0.15, z: -0.35 },
  up: { x: 0, y: 0, z: 1 },
};


/* =====================================================================
   2. Small helpers
   ===================================================================== */

const $ = (id) => document.getElementById(id);

const pad2 = (n) => String(n).padStart(2, "0");

// "25.11."
const shortDate = (date) => `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.`;

// "Wed 25.11."
const dayLabel = (date) => `${WEEKDAYS[date.getDay()]} ${shortDate(date)}`;

// ISO 8601 week number: weeks start on Monday, week 1 is the week with the
// first Thursday of the year.
function isoWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));      // Thursday of this week
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

// Numbers with up to 4 decimals, in the browser's locale.
const numFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });

// Short numbers (3 significant digits) for the heatmap cells.
const shortFmt = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

// A string usable as a file name.
const safeFileName = (text) => text.replace(/[^\w.-]+/g, "_");


/* =====================================================================
   3. Checkmk REST API
   ===================================================================== */

/**
 * Call the REST API and return the parsed JSON answer.
 * Throws an Error with a readable message on failure.
 */
async function api(path, { method = "GET", body } = {}, signal) {
  const response = await fetch(API + path, {
    method,
    signal,
    credentials: "same-origin",          // send the Checkmk session cookie
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401) {
    throw new Error("Not logged in. Please log in to Checkmk first, then reload this page.");
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    const detail = problem.detail ? `: ${problem.detail}` : "";
    throw new Error(`${response.status} ${problem.title || response.statusText}${detail}`);
  }
  return response.json();
}

/**
 * Autocomplete endpoint: POST /objects/autocomplete/{autocomplete_id}
 * Returns a list of choices: [{id, value}, ...]
 */
async function autocomplete(autocompleteId, value, parameters, signal) {
  const answer = await api(`/objects/autocomplete/${autocompleteId}`, {
    method: "POST",
    body: { value, parameters },
  }, signal);
  return answer.choices;
}

// Hosts known to the monitoring core.
function searchHosts(value, signal) {
  return autocomplete("monitored_hostname", value, { strict: true }, signal);
}

// Services of one host. The host is passed as a "context" filter.
// literal_search: match the typed text literally, not as a regular expression
// (service names like "Apache [::1]:80 Status" contain regex characters).
function searchServices(host, value, signal) {
  return autocomplete("monitored_service_description", value, {
    strict: true,
    literal_search: true,
    show_independent_of_context: false,
    context: { host: { host } },
  }, signal);
}

// Metrics of one service. Choices look like {id: "util", value: "CPU utilization"}:
// id is what the metric endpoint needs, value is the readable title.
function searchMetrics(host, service, value, signal) {
  return autocomplete("monitored_metrics", value, {
    strict: true,
    show_independent_of_context: false,
    context: { host: { host }, service: { service } },
  }, signal);
}

/**
 * Fetch the time series of one metric.
 * Endpoint: POST /domain-types/metric/actions/get/invoke  (type "single_metric")
 *
 * The answer contains time_range.start, step (seconds between samples) and
 * data_points; the n-th data point belongs to start + n * step. Missing samples
 * are null. Checkmk chooses the step itself: 5 minutes for recent days,
 * 30 minutes further back.
 */
async function fetchMetric({ host, service, metric }, from, to, signal) {
  // The endpoint rejects timestamps with milliseconds ("…:05.795Z" gives a
  // 400 "int_from_float" error), so round to whole seconds.
  const iso = (date) => new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString();

  const answer = await api("/domain-types/metric/actions/get/invoke", {
    method: "POST",
    body: {
      type: "single_metric",
      metric_id: metric,
      site: SITE,
      host_name: host,
      service_description: service,
      time_range: { start: iso(from), end: iso(to) },
      reduce: "average",
    },
  }, signal);

  const first = answer.metrics[0];
  if (!first) {
    throw new Error("The metric endpoint returned no data for this metric.");
  }

  const start = Date.parse(answer.time_range.start);
  return {
    title: first.title,
    step: answer.step,
    start,
    // [[timestamp in ms, value or null], ...] in chronological order
    points: first.data_points.map((value, i) => [start + i * answer.step * 1000, value]),
  };
}


/* =====================================================================
   4. Text field with suggestions ("combobox")
   ===================================================================== */

/**
 * Turn a text input into a field with a suggestion list and a × button.
 *
 *   search(text, signal)  → Promise of [{id, value}]
 *   onSelect(id, choice)  called when the user picks a suggestion
 *   onEdit()              called when the user changes or clears the text afterwards
 *
 * Returns {reset(), set(text), setMsg(text, isError)}.
 */
function combobox(input, msg, { search, onSelect, onEdit, emptyText }) {
  // Suggestion list below the field
  const list = document.createElement("ul");
  list.id = `${input.id}-list`;
  list.hidden = true;
  list.setAttribute("role", "listbox");
  input.after(list);

  // × button inside the field
  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.className = "clear";
  clearButton.textContent = "×";
  clearButton.title = "Clear";
  clearButton.hidden = true;
  input.after(clearButton);

  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");

  let choices = [];        // current suggestions
  let active = -1;         // index of the highlighted suggestion (arrow keys)
  let typingTimer = null;  // debounce timer
  let request = null;      // AbortController of the running request

  const setMsg = (text, isError = false) => {
    msg.textContent = text;
    msg.className = isError ? "msg error" : "msg";
  };

  const showList = (show) => {
    list.hidden = !show;
    input.setAttribute("aria-expanded", show);
  };

  const updateClearButton = () => {
    clearButton.hidden = !input.value;
  };

  // Draw the suggestion list.
  function render() {
    if (choices.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty";
      empty.textContent = emptyText;
      list.replaceChildren(empty);
    } else {
      list.replaceChildren(...choices.map((choice, i) => {
        const item = document.createElement("li");
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", i === active);
        item.textContent = choice.value;
        if (choice.id !== choice.value) {          // metrics: show the id as well
          const id = document.createElement("span");
          id.className = "id";
          id.textContent = choice.id;
          item.append(id);
        }
        // mousedown instead of click: fires before the field loses focus
        item.addEventListener("mousedown", (event) => {
          event.preventDefault();
          choose(i);
        });
        return item;
      }));
    }
    showList(true);
    if (active >= 0) {
      list.children[active].scrollIntoView({ block: "nearest" });
    }
  }

  // Ask the API for suggestions matching the current text.
  async function lookup() {
    request?.abort();                  // a newer request replaces an older one
    request = new AbortController();
    try {
      choices = await search(input.value.trim(), request.signal);
      active = -1;
      setMsg("");
      if (document.activeElement === input) {
        render();
      }
    } catch (error) {
      if (error.name === "AbortError") return;
      showList(false);
      setMsg(error.message, true);
    }
  }

  function choose(i) {
    const choice = choices[i];
    if (!choice) return;
    input.value = choice.value;
    updateClearButton();
    showList(false);
    onSelect(choice.id, choice);
  }

  function reset() {
    request?.abort();
    clearTimeout(typingTimer);
    input.value = "";
    choices = [];
    updateClearButton();
    showList(false);
    setMsg("");
  }

  // Typing: wait 200 ms after the last key, then search.
  input.addEventListener("input", () => {
    updateClearButton();
    onEdit?.();
    clearTimeout(typingTimer);
    typingTimer = setTimeout(lookup, 200);
  });

  input.addEventListener("focus", lookup);              // show suggestions right away
  input.addEventListener("blur", () => showList(false));

  input.addEventListener("keydown", (event) => {
    switch (event.key) {
      case "ArrowDown":
        if (list.hidden) return lookup();
        active = Math.min(active + 1, choices.length - 1);
        render();
        event.preventDefault();
        break;
      case "ArrowUp":
        if (list.hidden) return lookup();
        active = Math.max(active - 1, 0);
        render();
        event.preventDefault();
        break;
      case "Enter":
        if (!list.hidden && active >= 0) {
          choose(active);
          event.preventDefault();
        }
        break;
      case "Escape":
        showList(false);
        break;
    }
  });

  clearButton.addEventListener("click", () => {
    reset();
    onEdit?.();
    input.focus();
  });

  return {
    reset,
    set(text) {
      input.value = text;
      updateClearButton();
      setMsg("");
    },
    setMsg,
  };
}


/* =====================================================================
   5. Selection state and URL
   ===================================================================== */

const state = {
  host: null,
  service: null,
  metric: null,        // metric id, e.g. "util"
  metricTitle: null,   // e.g. "CPU utilization"
};
let period = "day";                          // "day", "week" or "month": one ribbon per …
let numRibbons = PERIODS.day.defaultCount;   // how many ribbons are shown

const hostInput = $("host");
const serviceInput = $("service");
const metricInput = $("metric");

// Keep the URL in sync with the selection, so it can be bookmarked or shared.
// history.replaceState changes the address bar without reloading the page.
function updateUrl() {
  const params = new URLSearchParams();
  if (state.host) params.set("host", state.host);
  if (state.service) params.set("service", state.service);
  if (state.metric) params.set("metric", state.metric);
  if (period !== "day") params.set("period", period);
  if (numRibbons !== PERIODS[period].defaultCount) params.set("count", numRibbons);
  const query = params.toString();
  history.replaceState(null, "", location.pathname + (query ? `?${query}` : ""));
}

// Called after every change of host, service or metric.
function selectionChanged() {
  updateUrl();
  if (state.host && state.service && state.metric) {
    loadData();
  } else {
    clearData();
  }
}

// Choosing a host clears service and metric; choosing a service clears the metric.
function setHost(host) {
  state.host = host;
  serviceBox.reset();
  serviceInput.disabled = !host;
  serviceInput.placeholder = host ? "Start typing a service name…" : "Select a host first";
  setService(null);
}

function setService(service) {
  state.service = service;
  metricBox.reset();
  metricInput.disabled = !service;
  metricInput.placeholder = service ? "Start typing a metric name…" : "Select a service first";
  setMetric(null);
}

function setMetric(metric, title = null) {
  state.metric = metric;
  state.metricTitle = title;
  selectionChanged();
}

const hostBox = combobox(hostInput, $("host-msg"), {
  search: searchHosts,
  emptyText: "No matching hosts",
  onSelect: (host) => {
    setHost(host);
    serviceInput.focus();
  },
  onEdit: () => {
    if (state.host) setHost(null);
  },
});

const serviceBox = combobox(serviceInput, $("service-msg"), {
  search: (text, signal) => searchServices(state.host, text, signal),
  emptyText: "No matching services",
  onSelect: (service) => {
    setService(service);
    metricInput.focus();
  },
  onEdit: () => {
    if (state.service) setService(null);
  },
});

const metricBox = combobox(metricInput, $("metric-msg"), {
  search: (text, signal) => searchMetrics(state.host, state.service, text, signal),
  emptyText: "No matching metrics (this service may have none)",
  onSelect: (metric, choice) => setMetric(metric, choice.value),
  onEdit: () => {
    if (state.metric) setMetric(null);
  },
});


/* =====================================================================
   6. Loading the data
   ===================================================================== */

let series = null;           // the last fetched time series
let dataRequest = null;      // AbortController of the running request

/**
 * The ribbons to show, oldest first, in local time:
 *   [{start, end, label, colors}, ...]   (end = start of the next ribbon)
 * The last one is the current day / week / month and only partly over.
 * Weeks start on Monday.
 */
function lastPeriods() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  const monday = today - ((now.getDay() + 6) % 7);   // date of this week's Monday
  const periods = [];

  for (let i = numRibbons - 1; i >= 0; i--) {
    let start, end, label, colorIndex;
    if (period === "day") {
      start = new Date(year, month, today - i);
      end = new Date(year, month, today - i + 1);
      label = dayLabel(start);
      colorIndex = start.getDay();
    } else if (period === "week") {
      start = new Date(year, month, monday - 7 * i);
      end = new Date(year, month, monday - 7 * i + 7);
      label = `Week ${isoWeek(start)} (${shortDate(start)})`;
      colorIndex = isoWeek(start) % 7;
    } else {
      start = new Date(year, month - i, 1);
      end = new Date(year, month - i + 1, 1);
      label = `${MONTHS[start.getMonth()]} ${start.getFullYear()}`;
      colorIndex = start.getMonth() % 7;
    }
    periods.push({ start, end, label, colors: RIBBON_COLORS[colorIndex] });
  }
  return periods;
}

/**
 * Position of a point in time inside its ribbon, in units of the x axis:
 * hours since midnight (day), days since Monday 0..7 (week), day of month 1..32 (month).
 */
function xPosition(time, periodStart) {
  const ms = time - periodStart.getTime();
  if (period === "day") return ms / 3600000;
  if (period === "week") return ms / 86400000;
  return ms / 86400000 + 1;
}

// Part of the download file names, e.g. "7d", "4w", "3m".
const rangeTag = () => `${numRibbons}${PERIODS[period].letter}`;

const CHARTS = ["fence", "heatmap", "heatbar"];   // ids of the chart <div>s

function showCharts(show) {
  for (const id of CHARTS) $(id).hidden = !show;
  $("jump-link").hidden = !show;
}

function clearData() {
  dataRequest?.abort();
  series = null;
  $("data").hidden = true;
  $("jump-link").hidden = true;
  // Remove the charts and free their memory.
  // https://plotly.com/javascript/plotlyjs-function-reference/#plotlypurge
  for (const id of CHARTS) Plotly.purge(id);
}

async function loadData() {
  dataRequest?.abort();
  dataRequest = new AbortController();

  $("data").hidden = false;
  $("data-summary").textContent = "Loading…";
  $("data-msg").textContent = "";
  $("data-msg").className = "msg";

  try {
    const periods = lastPeriods();
    const fetched = await fetchMetric(state, periods[0].start, new Date(), dataRequest.signal);
    series = { ...state, ...fetched };

    const values = series.points.map(([, value]) => value).filter((value) => value !== null);
    showSummary(values);

    if (values.length === 0) {
      showCharts(false);
      $("data-msg").textContent = `No values for ${periods[0].label} – ${periods.at(-1).label}`;
      return;
    }

    showCharts(true);
    drawFence(series, periods);
    drawHeatmap(series, periods);
    drawHeatbar(series, periods);
  } catch (error) {
    if (error.name === "AbortError") return;
    $("data-summary").textContent = "";
    showCharts(false);
    $("data-msg").className = "msg error";
    $("data-msg").textContent = error.message;
  }
}

// "CPU utilization · 1650 of 1981 samples, every 300 s · min … · avg … · max …"
function showSummary(values) {
  const title = document.createElement("strong");
  title.textContent = series.title;
  let text = ` · ${values.length} of ${series.points.length} samples, every ${series.step} s`;
  if (values.length) {
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    text += ` · min ${numFmt.format(Math.min(...values))}`
          + ` · avg ${numFmt.format(average)}`
          + ` · max ${numFmt.format(Math.max(...values))}`;
  }
  $("data-summary").replaceChildren(title, text);
}


/* =====================================================================
   7. Chart 1: 3D fence (one ribbon per day, week or month)
   ===================================================================== */

/**
 * Build the Plotly traces of the fence.
 *
 * Axes: x = position inside the ribbon (hour of day, day of week or day of month,
 * see PERIODS), y = ribbon position (0 = newest, at the front; see yPosition), z = value.
 * Each ribbon becomes two traces:
 *   - a "surface" that is only 2 rows high: the top row follows the values,
 *     the bottom row is 0. Standing upright, that looks like a wall.
 *     https://plotly.com/javascript/reference/surface/
 *   - a "scatter3d" line along the top edge, which also shows the hover text
 *     and the entry in the legend.
 *     https://plotly.com/javascript/reference/scatter3d/
 * Both traces share a "legendgroup", so one click in the legend hides or shows
 * the whole ribbon. Missing samples are null; Plotly leaves a gap there.
 */
/**
 * Position of a ribbon on the y axis. The camera looks at the fence from the low
 * end of the y axis, so the newest ribbon gets 0 and stands in front, with the hours
 * running from left to right; older ribbons stand further back.
 */
const yPosition = (ribbonIndex, count) => count - 1 - ribbonIndex;

function fenceTraces(series, periods) {
  const stepMs = series.step * 1000;
  const traces = [];

  periods.forEach((ribbon, ribbonIndex) => {
    const samples = Math.round((ribbon.end - ribbon.start) / stepMs);
    const xs = [];      // x
    const values = [];  // z
    const texts = [];   // hover text

    for (let i = 0; i < samples; i++) {
      const time = ribbon.start.getTime() + i * stepMs;
      const index = Math.round((time - series.start) / stepMs);
      const value = series.points[index]?.[1] ?? null;
      const clock = new Date(time);

      xs.push(xPosition(time, ribbon.start));
      values.push(value);
      texts.push(`${dayLabel(clock)} ${pad2(clock.getHours())}:${pad2(clock.getMinutes())}<br>`
                 + (value === null ? "–" : numFmt.format(value)));
    }

    if (values.every((value) => value === null)) {
      return;                                     // no data: no ribbon, no legend entry
    }

    const sameForAll = (x) => xs.map(() => x);
    const y = yPosition(ribbonIndex, periods.length);

    traces.push({
      type: "surface",
      legendgroup: ribbon.label,
      showlegend: false,
      x: [xs, xs],
      y: [sameForAll(y), sameForAll(y)],
      z: [values, values.map((value) => (value === null ? null : 0))],
      // One flat colour: every point gets surfacecolor 0, and the colour scale
      // maps everything to the same colour.
      surfacecolor: [sameForAll(0), sameForAll(0)],
      colorscale: [[0, ribbon.colors.wall], [1, ribbon.colors.wall]],
      showscale: false,
      // No shading, so the wall keeps its colour from every angle.
      lighting: { ambient: 1, diffuse: 0, fresnel: 0, specular: 0 },
      // No contour lines when hovering the wall.
      contours: { x: { highlight: false }, y: { highlight: false }, z: { highlight: false } },
      hoverinfo: "skip",
    });

    traces.push({
      type: "scatter3d",
      mode: "lines",
      name: ribbon.label,                         // text in the legend
      legendgroup: ribbon.label,
      showlegend: true,
      x: xs,
      y: sameForAll(y),
      z: values,
      text: texts,
      hovertemplate: "%{text}<extra></extra>",   // <extra></extra> hides the trace name
      line: { color: ribbon.colors.line, width: LINE_WIDTH },
      hoverlabel: { bordercolor: ribbon.colors.line },   // frame in the ribbon colour
      connectgaps: false,
    });
  });

  return traces;
}

function fenceLayout(series, periods) {
  const count = periods.length;
  // Label at most ~14 ribbons on the y axis, otherwise the labels overlap.
  const every = Math.ceil(count / 14);
  const labelled = periods.map((_, i) => i).filter((i) => (count - 1 - i) % every === 0);

  const style = chartStyle();
  const axis = (name) => ({ ...style.scene[name], ...SPIKES, spikecolor: style.spikecolor });

  return {
    font: style.font,
    paper_bgcolor: style.paper_bgcolor,
    hoverlabel: style.hoverlabel,
    title: { text: `${series.host} · ${series.service} · ${series.title}`, font: { size: 14, weight: 700 } },
    margin: { l: 0, r: 0, t: 40, b: 0 },
    // Legend: click an entry to hide/show that ribbon, double-click to show only it.
    // https://plotly.com/javascript/reference/layout/#layout-legend
    showlegend: true,
    legend: {
      title: { text: "click: hide/show<br>double-click: only this" },
      itemclick: "toggle",
      itemdoubleclick: "toggleothers",
    },
    // Keep the user's camera position and hidden ribbons when the chart is redrawn
    // for the same metric and ribbon kind (e.g. another number of ribbons).
    // https://plotly.com/javascript/uirevision/
    uirevision: `${series.host}|${series.service}|${series.metric}|${period}`,
    // https://plotly.com/javascript/reference/layout/scene/
    scene: {
      xaxis: {
        ...axis("xaxis"),
        ...PERIODS[period].xaxis,
      },
      yaxis: {
        ...axis("yaxis"),
        title: { text: "" },
        range: [-0.5, count - 0.5],
        tickvals: labelled.map((i) => yPosition(i, count)),
        ticktext: labelled.map((i) => periods[i].label),
      },
      zaxis: {
        ...axis("zaxis"),
        title: { text: series.title },
        rangemode: "tozero",
      },
      // Size of the box: long along x, depth grows with the number of ribbons.
      aspectmode: "manual",
      aspectratio: { x: 2.2, y: Math.min(4, Math.max(0.6, 0.2 * count)), z: 0.8 },
      camera: CAMERA,
      dragmode: "turntable",   // drag = rotate, keeping the value axis upright
    },
  };
}

function drawFence(series, periods) {
  // Plotly.react: like Plotly.newPlot, but when called again it only updates
  // what changed. https://plotly.com/javascript/plotlyjs-function-reference/#plotlyreact
  Plotly.react("fence", fenceTraces(series, periods), fenceLayout(series, periods),
               chartConfig(`${series.host}_${series.service}_${series.metric}_${rangeTag()}_fence`));
}


/* =====================================================================
   8. Chart 2: heatmap (hour of day × ribbon)
   ===================================================================== */

/**
 * Mean value per hour of the day for each ribbon:
 * rows = ribbons (oldest first), columns = hours 0..23.
 * For a week or month, a cell is the mean of that hour over all its days.
 * Hours without any sample are null and stay empty in the heatmap.
 */
function hourlyMeans(series, periods) {
  const sums = periods.map(() => new Array(24).fill(0));
  const counts = periods.map(() => new Array(24).fill(0));

  for (const [time, value] of series.points) {
    if (value === null) continue;
    const row = periods.findIndex((ribbon) => time >= ribbon.start && time < ribbon.end);
    if (row < 0) continue;
    const hour = new Date(time).getHours();
    sums[row][hour] += value;
    counts[row][hour] += 1;
  }

  return sums.map((row, r) => row.map((sum, h) => (counts[r][h] ? sum / counts[r][h] : null)));
}

function drawHeatmap(series, periods) {
  const means = hourlyMeans(series, periods);
  const hourLabels = Array.from({ length: 24 }, (_, h) => pad2(h));
  const format = (formatter) =>
    means.map((row) => row.map((value) => (value === null ? "" : formatter.format(value))));

  // https://plotly.com/javascript/reference/heatmap/
  const trace = {
    type: "heatmap",
    x: hourLabels,
    y: periods.map((ribbon) => ribbon.label),
    z: means,
    colorscale: HEATMAP_COLORS,
    colorbar: { title: { text: series.title }, thickness: 12 },
    xgap: 1,                    // thin lines between the cells
    ygap: 1,
    hoverongaps: false,         // no hover box over empty cells
    // Short value printed in each cell, full value in the hover box.
    text: format(shortFmt),
    texttemplate: "%{text}",
    textfont: { size: 10 },
    customdata: format(numFmt),
    hovertemplate: "%{y} %{x}:00–%{x}:59<br>mean %{customdata}<extra></extra>",
  };

  const { font, paper_bgcolor, plot_bgcolor, hoverlabel } = chartStyle();
  const layout = {
    font, paper_bgcolor, plot_bgcolor, hoverlabel,
    title: { text: `Hourly mean per ${period}`, font: { size: 14, weight: 700 } },
    height: 90 + 24 * periods.length,       // about 24 px per row
    margin: { l: 20, r: 20, t: 40, b: 40 },
    // fixedrange: no zooming/panning, the heatmap always shows everything
    xaxis: { title: { text: "Hour of day" }, type: "category", fixedrange: true },
    // automargin: make room for the row labels; oldest ribbon on top
    yaxis: { type: "category", autorange: "reversed", fixedrange: true, automargin: true },
  };

  Plotly.react("heatmap", [trace], layout,
               chartConfig(`${series.host}_${series.service}_${series.metric}_${rangeTag()}_heatmap`));
}


/* =====================================================================
   9. Chart 3: heat bar (hour of day, all ribbons together)
   ===================================================================== */

/**
 * Mean value per hour of the day over ALL shown days (of all ribbons), ignoring
 * the weekday: e.g. the 18:00 cell is the mean of every sample between 18:00 and
 * 18:59 on any of the days. Shows at a glance which hours are busy and which are quiet.
 *
 * Note: a mean, not a sum, so hours with missing samples (e.g. today's hours
 * still to come) are not counted as low.
 */
function allDaysHourlyMeans(series, periods) {
  const first = periods[0].start.getTime();
  const sums = new Array(24).fill(0);
  const counts = new Array(24).fill(0);

  for (const [time, value] of series.points) {
    if (value === null || time < first) continue;
    const hour = new Date(time).getHours();
    sums[hour] += value;
    counts[hour] += 1;
  }

  return sums.map((sum, h) => (counts[h] ? sum / counts[h] : null));
}

function drawHeatbar(series, periods) {
  const means = allDaysHourlyMeans(series, periods);
  const known = means.filter((value) => value !== null);
  const hourLabels = Array.from({ length: 24 }, (_, h) => pad2(h));
  const format = (formatter) => means.map((value) => (value === null ? "" : formatter.format(value)));

  // A heatmap with just one row. Its colour range is its own (lowest to highest
  // hourly mean), so quiet and busy hours stand out even if they differ only a little.
  // https://plotly.com/javascript/reference/heatmap/
  const trace = {
    type: "heatmap",
    x: hourLabels,
    y: ["all days"],
    z: [means],
    zmin: Math.min(...known),
    zmax: Math.max(...known),
    colorscale: HEATMAP_COLORS,
    colorbar: { thickness: 12, nticks: 3 },     // few labels: the bar is only one row high
    xgap: 1,
    hoverongaps: false,
    text: [format(shortFmt)],
    texttemplate: "%{text}",
    textfont: { size: 10 },
    customdata: [format(numFmt)],
    hovertemplate: "%{x}:00–%{x}:59, all days<br>mean %{customdata}<extra></extra>",
  };

  const { font, paper_bgcolor, plot_bgcolor, hoverlabel } = chartStyle();
  const layout = {
    font, paper_bgcolor, plot_bgcolor, hoverlabel,
    title: {
      text: `Hourly mean over all ${numRibbons} ${period}(s), weekday ignored`,
      font: { size: 14, weight: 700 },
    },
    height: 160,
    margin: { l: 20, r: 20, t: 40, b: 40 },
    xaxis: { title: { text: "Hour of day" }, type: "category", fixedrange: true },
    yaxis: { type: "category", fixedrange: true, automargin: true },
  };

  Plotly.react("heatbar", [trace], layout,
               chartConfig(`${series.host}_${series.service}_${series.metric}_${rangeTag()}_heatbar`));
}


/* =====================================================================
   10. Chart config and SVG download
   ===================================================================== */

/**
 * Plotly config shared by both charts: a mode bar with only our own
 * "Download as SVG" button.  https://plotly.com/javascript/configuration-options/
 */
function chartConfig(fileName) {
  return {
    displaylogo: false,
    responsive: true,          // resize with the window
    scrollZoom: true,          // mouse wheel zooms the 3D scene
    modeBarButtons: [[{
      name: "svg",
      title: "Download as SVG",
      icon: Plotly.Icons.camera,
      click: (chartDiv) => downloadSvg(chartDiv, fileName),
    }]],
  };
}

/**
 * Save a chart as SVG file.
 *
 * Plotly.toImage(..., {format: "svg"}) returns the chart as an SVG data URL.
 * (The 3D scene is embedded in it as a picture.)
 * https://plotly.com/javascript/plotlyjs-function-reference/#plotlytoimage
 *
 * We do not use Plotly.downloadImage: Checkmk's Content-Security-Policy blocks
 * the temporary "blob:" image it uses internally.
 */
async function downloadSvg(chartDiv, fileName) {
  try {
    const { width, height } = chartDiv._fullLayout;
    const dataUrl = await Plotly.toImage(chartDiv, { format: "svg", width, height });
    const svgText = decodeURIComponent(dataUrl.slice(dataUrl.indexOf(",") + 1));
    saveFile(new Blob([svgText], { type: "image/svg+xml" }), `${safeFileName(fileName)}.svg`);
  } catch (error) {
    $("data-msg").className = "msg error";
    $("data-msg").textContent = `SVG download failed: ${error.message || error}`;
  }
}

/**
 * Start a file download for a Blob.
 * Inside the Checkmk frame (with sidebar) some browsers block downloads started
 * from the frame, so the link is clicked in the top window when possible.
 */
function saveFile(blob, fileName) {
  let doc = document;
  try {
    if (window.top !== window && window.top.document.body) {
      doc = window.top.document;
    }
  } catch (error) {
    // top window from another origin: stay in this document
  }

  const url = URL.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  doc.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}


/* =====================================================================
   11. Ribbon switch (day / week / month), count slider, Refresh button
   ===================================================================== */

const countRange = $("count-range");
const countValue = $("count-value");
const periodButtons = document.querySelectorAll(".switch button[data-period]");

// Number of ribbons, limited to 1 .. maxCount of the current ribbon kind.
function setCount(count, reload = true) {
  const max = PERIODS[period].maxCount;
  const changed = count !== numRibbons;
  numRibbons = Math.min(max, Math.max(1, Number.isFinite(count) ? count : numRibbons));
  countRange.value = numRibbons;
  countValue.value = numRibbons;
  if (reload && changed) {
    updateUrl();
    if (state.metric) loadData();
  }
}

// Switch what one ribbon stands for. The count goes back to that kind's default.
function setPeriod(kind, count = undefined, reload = true) {
  if (!PERIODS[kind]) kind = "day";
  const changed = kind !== period;
  period = kind;
  for (const button of periodButtons) {
    button.setAttribute("aria-pressed", button.dataset.period === kind);
  }
  $("count-label").textContent = PERIODS[kind].countLabel;
  countRange.max = PERIODS[kind].maxCount;
  countValue.max = PERIODS[kind].maxCount;
  setCount(count ?? PERIODS[kind].defaultCount, false);
  if (reload && changed) {
    updateUrl();
    if (state.metric) loadData();
  }
}

for (const button of periodButtons) {
  button.addEventListener("click", () => setPeriod(button.dataset.period));
}

// While dragging only the number follows; the data is fetched when the slider is released.
countRange.addEventListener("input", () => { countValue.value = countRange.value; });
countRange.addEventListener("change", () => setCount(Number(countRange.value)));
countValue.addEventListener("change", () => setCount(parseInt(countValue.value, 10)));

$("refresh").addEventListener("click", () => {
  if (state.metric) loadData();
});


/* =====================================================================
   12. Start: fill the fields from the URL parameters
   ===================================================================== */

/**
 * e.g. rrd_three_d.py?host=myhost&service=CPU%20utilization&metric=util&period=week&count=4
 * The values are filled in right away and then checked against the site.
 * Without a metric (e.g. coming from the Checkmk service action), the metric is
 * chosen automatically if the service has only one; otherwise its list opens.
 */
async function startFromUrl() {
  const params = new URLSearchParams(location.search);
  // "count", or the older "days" (only meaningful for one ribbon per day)
  const count = parseInt(params.get("count") ?? params.get("days"), 10);
  setPeriod(params.get("period") ?? "day", Number.isFinite(count) ? count : undefined, false);

  const host = params.get("host")?.trim();
  const service = host && params.get("service")?.trim();
  const metric = service && params.get("metric")?.trim();
  if (!host) return;

  hostBox.set(host);
  setHost(host);
  if (service) {
    serviceBox.set(service);
    setService(service);
  }

  // Show a note under a field if its value does not exist on the site.
  const check = async (box, choicesPromise, id, what) => {
    try {
      const found = (await choicesPromise).find((choice) => choice.id === id);
      if (!found) box.setMsg(`${what} "${id}" not found`, true);
    } catch (error) {
      box.setMsg(error.message, true);
    }
  };
  check(hostBox, searchHosts(host), host, "Host");
  if (!service) return;
  check(serviceBox, searchServices(host, service), service, "Service");

  const metrics = await searchMetrics(host, service, "").catch((error) => {
    metricBox.setMsg(error.message, true);
    return null;
  });
  if (!metrics || state.service !== service || state.metric) return;   // failed, or the user was faster

  if (metric) {
    const found = metrics.find((choice) => choice.id === metric);
    metricBox.set(found ? found.value : metric);      // show the title, not the id
    setMetric(metric, found ? found.value : metric);
    if (!found) metricBox.setMsg(`Metric "${metric}" not found`, true);
  } else if (metrics.length === 1) {
    metricBox.set(metrics[0].value);
    setMetric(metrics[0].id, metrics[0].value);
  } else if (metrics.length > 1) {
    metricInput.focus();                               // opens the suggestion list
  } else {
    metricBox.setMsg("This service has no metrics.", true);
  }
}

startFromUrl();
