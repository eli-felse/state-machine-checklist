#!/usr/bin/env node
/*
 * Dependency-free tests for State Machine Checklist.
 *
 *   node tests/run-tests.js
 *
 * script.js is loaded unmodified into a Node `vm` context with a minimal fake
 * DOM, then driven through the same buttons/inputs a user would use.
 * Covers:
 *   1. The "unreachable states" automated check.
 *   2. The downloaded HTML export always using the dark theme.
 */
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");
var assert = require("assert");

var ROOT = path.join(__dirname, "..");
var SCRIPT_SRC = fs.readFileSync(path.join(ROOT, "script.js"), "utf8");
var CSS_SRC = fs.readFileSync(path.join(ROOT, "style.css"), "utf8");

// ---------- Minimal fake DOM ----------

function FakeElement(tag, id) {
  this.tagName = String(tag || "div").toUpperCase();
  this.id = id || "";
  this.children = [];
  this.parent = null;
  this.listeners = {};
  this.attributes = {};
  this.className = "";
  this.value = "";
  this.checked = false;
  this.disabled = false;
  this.style = {};
  this._text = null;
  var self = this;
  this.classList = {
    contains: function (c) { return self.className.split(/\s+/).indexOf(c) !== -1; },
    add: function (c) { if (!this.contains(c)) self.className = (self.className + " " + c).trim(); },
    remove: function (c) {
      self.className = self.className.split(/\s+/).filter(function (x) { return x && x !== c; }).join(" ");
    },
    toggle: function (c, force) {
      var on = force === undefined ? !this.contains(c) : !!force;
      if (on) this.add(c); else this.remove(c);
      return on;
    }
  };
}

Object.defineProperty(FakeElement.prototype, "textContent", {
  get: function () {
    if (this._text !== null) return this._text;
    return this.children.map(function (c) { return c.textContent; }).join("");
  },
  set: function (v) {
    this.children = [];
    this._text = String(v);
  }
});

Object.defineProperty(FakeElement.prototype, "innerHTML", {
  get: function () { return ""; },
  set: function () {
    // The app only ever assigns markup to reset a container.
    this.children = [];
    this._text = null;
    if (this.tagName === "SELECT") this.value = "";
  }
});

FakeElement.prototype.appendChild = function (child) {
  child.parent = this;
  this._text = null;
  this.children.push(child);
  // A real <select> selects its first option by default.
  if (this.tagName === "SELECT" && child.tagName === "OPTION" && this.children.length === 1) {
    this.value = child.value;
  }
  return child;
};
FakeElement.prototype.removeChild = function (child) {
  this.children = this.children.filter(function (c) { return c !== child; });
  return child;
};
FakeElement.prototype.setAttribute = function (k, v) { this.attributes[k] = String(v); };
FakeElement.prototype.getAttribute = function (k) {
  return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
};
FakeElement.prototype.addEventListener = function (type, fn) {
  (this.listeners[type] = this.listeners[type] || []).push(fn);
};
FakeElement.prototype.dispatch = function (type, extra) {
  var ev = Object.assign({ type: type, target: this, preventDefault: function () {} }, extra || {});
  (this.listeners[type] || []).slice().forEach(function (fn) { fn(ev); });
};
FakeElement.prototype.click = function () { this.dispatch("click"); };
FakeElement.prototype.focus = function () {};

function findAll(root, pred, out) {
  out = out || [];
  if (pred(root)) out.push(root);
  root.children.forEach(function (c) { findAll(c, pred, out); });
  return out;
}

// ---------- App harness ----------

function makeStorage(initial) {
  var data = Object.assign({}, initial || {});
  return {
    data: data,
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem: function (k, v) { data[k] = String(v); },
    removeItem: function (k) { delete data[k]; }
  };
}

/** Load script.js into a fresh fake page. Pass a storage object to simulate a reload. */
var SELECT_IDS = ["saved-select", "trans-from", "trans-event", "trans-to"];

function createApp(storage) {
  storage = storage || makeStorage();
  var elements = {};
  var body = new FakeElement("body");
  var domReady = [];
  var downloads = [];

  var document = {
    body: body,
    getElementById: function (id) {
      return elements[id] || (elements[id] = new FakeElement(SELECT_IDS.indexOf(id) !== -1 ? "select" : "div", id));
    },
    createElement: function (tag) { return new FakeElement(tag); },
    createTextNode: function (text) {
      var n = new FakeElement("#text");
      n._text = String(text);
      return n;
    },
    addEventListener: function (type, fn) { if (type === "DOMContentLoaded") domReady.push(fn); }
  };

  var realCreate = document.createElement;
  document.createElement = function (tag) {
    var el = realCreate(tag);
    if (String(tag).toLowerCase() === "a") {
      el.click = function () { downloads.push({ filename: el.download, href: el.href }); };
    }
    return el;
  };

  var blobs = {};
  var blobCount = 0;
  function FakeBlob(parts, opts) { this.parts = parts; this.type = opts && opts.type; }

  var sandbox = {
    document: document,
    window: { setTimeout: function () { return 0; }, clearTimeout: function () {} },
    localStorage: storage,
    Blob: FakeBlob,
    URL: {
      createObjectURL: function (blob) { var u = "blob:test/" + (++blobCount); blobs[u] = blob; return u; },
      revokeObjectURL: function () {}
    },
    console: console
  };
  vm.runInNewContext(SCRIPT_SRC, sandbox, { filename: "script.js" });
  domReady.forEach(function (fn) { fn(); });

  var $ = function (id) { return document.getElementById(id); };

  var app = {
    storage: storage,
    body: body,
    $: $,
    downloads: downloads,
    addState: function (name) { $("state-input").value = name; $("btn-add-state").click(); },
    addEvent: function (name) { $("event-input").value = name; $("btn-add-event").click(); },
    addTransition: function (from, event, to) {
      $("trans-from").value = from;
      $("trans-event").value = event;
      $("trans-to").value = to;
      $("btn-add-trans").click();
    },
    removeTransitionAt: function (i) {
      var btns = findAll($("trans-list"), function (n) { return n.tagName === "BUTTON"; });
      btns[i].click();
    },
    removeStateAt: function (i) {
      var btns = findAll($("states-list"), function (n) { return n.tagName === "BUTTON"; });
      btns[i].click();
    },
    setTerminal: function (name, on) {
      var boxes = findAll($("states-list"), function (n) {
        return n.tagName === "INPUT" && n.getAttribute("aria-label") === "Mark state " + name + " as terminal";
      });
      boxes[0].checked = on;
      boxes[0].dispatch("change");
    },
    toggleTheme: function () { $("btn-theme-toggle").click(); },
    /** Automated-check rows currently shown: [{ ok, text }] */
    checks: function () {
      return findAll($("checklist-output"), function (n) {
        return n.className === "checks-pass" || n.className === "checks-warn";
      }).map(function (n) { return { ok: n.className === "checks-pass", text: n.textContent }; });
    },
    unreachableCheck: function () {
      var all = app.checks().filter(function (c) {
        return /Unreachable states|Every state is reachable/.test(c.text);
      });
      return all[0] || null;
    },
    checkItem: function (key) {
      var id = "chk-" + key.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      var box = findAll($("checklist-output"), function (n) { return n.id === id; })[0];
      assert.ok(box, "checkbox " + id + " should exist");
      box.checked = true;
      box.dispatch("change");
    },
    /** Click "Download as HTML" and return the exported document text. */
    exportHtml: function () {
      var before = downloads.length;
      $("btn-download").click();
      assert.strictEqual(downloads.length, before + 1, "download should have been triggered");
      var d = downloads[downloads.length - 1];
      return { html: blobs[d.href].parts.join(""), filename: d.filename, type: blobs[d.href].type };
    },
    /** Click "Download as JSON" and return the exported file text. */
    exportJson: function () {
      var before = downloads.length;
      $("btn-download-json").click();
      assert.strictEqual(downloads.length, before + 1, "download should have been triggered");
      var d = downloads[downloads.length - 1];
      return { json: blobs[d.href].parts.join(""), filename: d.filename, type: blobs[d.href].type };
    },
    save: function (name) { $("checklist-name").value = name; $("btn-save").click(); },
    load: function (name) { $("saved-select").value = name; $("btn-load").click(); }
  };
  return app;
}

// ---------- Tiny test runner ----------

var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

// ---------- Helpers for the dark/light palette ----------

function cssVars(blockRegex) {
  var m = CSS_SRC.match(blockRegex);
  assert.ok(m, "style.css block not found: " + blockRegex);
  var vars = {};
  m[1].replace(/(--[a-z-]+)\s*:\s*([^;]+);/g, function (_, k, v) { vars[k] = v.trim().toLowerCase(); });
  return vars;
}
var DARK = cssVars(/:root\s*\{([^}]*)\}/);
var LIGHT = cssVars(/body\.light-theme\s*\{([^}]*)\}/);
var EXPORT_VARS = ["--bg", "--panel-border", "--text", "--text-dim", "--accent", "--warn", "--danger"];

// --bg and --text are deliberately tuned for the HTML export (see
// buildDownloadHtml in script.js): slightly darker background, slightly
// brighter text than the live editor's dark theme in style.css, for
// stronger contrast in exported, read-only pages. Every other export
// variable is inherited unchanged from style.css's dark theme.
var EXPORT_DARK = Object.assign({}, DARK, { "--bg": "#0a0c10", "--text": "#f5f7fa" });

// WCAG 2.x relative luminance / contrast ratio, used to verify the export
// palette is actually readable (not just "different").
function relLuminance(hex) {
  var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  assert.ok(m, "expected a #rrggbb colour, got: " + hex);
  var channels = [m[1], m[2], m[3]].map(function (h) {
    var c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrastRatio(hexA, hexB) {
  var lA = relLuminance(hexA);
  var lB = relLuminance(hexB);
  var lighter = Math.max(lA, lB);
  var darker = Math.min(lA, lB);
  return (lighter + 0.05) / (darker + 0.05);
}

function exportedVars(html) {
  var m = html.match(/:root\{([^}]*)\}/);
  assert.ok(m, "export should declare :root variables");
  var vars = {};
  m[1].replace(/(--[a-z-]+)\s*:\s*([^;]+);/g, function (_, k, v) { vars[k] = v.trim().toLowerCase(); });
  return vars;
}

function buildSampleMachine(app) {
  app.addState("Idle");
  app.addState("Running");
  app.addState("Done");
  app.addEvent("start");
  app.addEvent("finish");
  app.addTransition("Idle", "start", "Running");
  app.addTransition("Running", "finish", "Done");
  app.setTerminal("Done", true);
}

// =====================================================================
// Unreachable states
// =====================================================================

test("unreachable: no states -> no reachability check is shown", function () {
  var app = createApp();
  assert.strictEqual(app.unreachableCheck(), null);
  app.addEvent("go");
  assert.strictEqual(app.unreachableCheck(), null, "events alone must not produce a reachability check");
});

test("unreachable: a single state is the initial state and is reachable", function () {
  var app = createApp();
  app.addState("Idle");
  var c = app.unreachableCheck();
  assert.ok(c && c.ok, "lone first state should pass");
});

test("unreachable: first state is the initial state; later states with no incoming transitions are flagged", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("Running");
  var c = app.unreachableCheck();
  assert.ok(c && !c.ok);
  assert.ok(/Unreachable states/.test(c.text));
  assert.ok(/Running/.test(c.text), "Running should be listed");
  assert.ok(!/Idle/.test(c.text), "initial state Idle must not be listed");
});

test("unreachable: an incoming transition makes the target reachable", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("Running");
  app.addEvent("start");
  app.addTransition("Idle", "start", "Running");
  var c = app.unreachableCheck();
  assert.ok(c.ok, "check should pass once Running has an incoming transition");
  assert.ok(/reachable/.test(c.text));
});

test("unreachable: initial state A transitions to B, but C is never targeted by any transition", function () {
  var app = createApp();
  app.addState("A");
  app.addState("B");
  app.addState("C");
  app.addEvent("go");
  app.addTransition("A", "go", "B");
  var c = app.unreachableCheck();
  assert.ok(!c.ok);
  assert.ok(/Unreachable states/.test(c.text));
  assert.ok(/\bC\b/.test(c.text), "C has no incoming transition, so it should be flagged");
  assert.ok(!/\bA\b/.test(c.text), "initial state A must not be flagged");
  assert.ok(!/\bB\b/.test(c.text), "B has an incoming transition from A, so it must not be flagged");
});

test("unreachable: a non-terminal state whose only transition is a self-loop can't make progress toward a terminal state", function () {
  var app = createApp();
  app.addState("A");
  app.addState("Done");
  app.addEvent("spin");
  app.addTransition("A", "spin", "A");
  app.setTerminal("Done", true);
  var c = app.unreachableCheck();
  assert.ok(!c.ok, "Done has no incoming transition, so it must stay flagged as unreachable");
  assert.ok(/\bDone\b/.test(c.text));
  assert.ok(!/\bA\b/.test(c.text), "A is the initial state, so its self-loop must not cause it to be flagged");
});

test("unreachable: every unreachable state is listed, comma-separated, in definition order", function () {
  var app = createApp();
  ["Start", "Orphan1", "Mid", "Orphan2"].forEach(app.addState);
  app.addEvent("go");
  app.addTransition("Start", "go", "Mid");
  var c = app.unreachableCheck();
  assert.ok(!c.ok);
  assert.ok(/: Orphan1, Orphan2$/.test(c.text), "got: " + c.text);
  assert.ok(!/Mid/.test(c.text));
  assert.ok(!/Start/.test(c.text));
});

test("unreachable: terminal flag does not make an unreachable state reachable", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("Done");
  app.setTerminal("Done", true);
  var c = app.unreachableCheck();
  assert.ok(!c.ok && /Done/.test(c.text));
});

test("unreachable: a transition out of a state does not make that state reachable", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("Island");
  app.addState("Target");
  app.addEvent("go");
  app.addTransition("Island", "go", "Target");
  var c = app.unreachableCheck();
  assert.ok(!c.ok);
  assert.ok(/Island/.test(c.text), "Island has only outgoing transitions");
  assert.ok(/Target/.test(c.text) === false, "Target has an incoming transition (the check reports missing incoming transitions)");
});

test("unreachable: removing the only incoming transition flags the state again", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("Running");
  app.addEvent("start");
  app.addTransition("Idle", "start", "Running");
  assert.ok(app.unreachableCheck().ok);
  app.removeTransitionAt(0);
  var c = app.unreachableCheck();
  assert.ok(!c.ok && /Running/.test(c.text));
});

test("unreachable: removing an event drops its transitions and re-flags the target", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("Running");
  app.addEvent("start");
  app.addTransition("Idle", "start", "Running");
  app.$("events-list");
  var removeBtn = findAll(app.$("events-list"), function (n) { return n.tagName === "BUTTON"; })[0];
  removeBtn.click();
  var c = app.unreachableCheck();
  assert.ok(!c.ok && /Running/.test(c.text));
});

test("unreachable: removing the first state promotes the next state to initial", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("Running");
  assert.ok(/Running/.test(app.unreachableCheck().text));
  app.removeStateAt(0);
  var c = app.unreachableCheck();
  assert.ok(c.ok, "Running is now the first (initial) state, so it is reachable");
});

test("unreachable: removing a state removes transitions that targeted it", function () {
  var app = createApp();
  ["Idle", "A", "B"].forEach(app.addState);
  app.addEvent("go");
  app.addTransition("Idle", "go", "A");
  app.addTransition("A", "go", "B");
  assert.ok(app.unreachableCheck().ok);
  app.removeStateAt(1); // remove A, which also removes Idle->A and A->B
  var c = app.unreachableCheck();
  assert.ok(!c.ok && /B/.test(c.text), "B lost its incoming transition");
});

test("unreachable: result survives save / new / load", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("Orphan");
  app.save("Demo");
  app.$("btn-new").click();
  assert.strictEqual(app.unreachableCheck(), null, "new checklist is empty");
  app.load("Demo");
  var c = app.unreachableCheck();
  assert.ok(!c.ok && /Orphan/.test(c.text));
});

test("unreachable: result survives a page reload (current checklist is persisted)", function () {
  var first = createApp();
  first.addState("Idle");
  first.addState("Orphan");
  var second = createApp(first.storage);
  var c = second.unreachableCheck();
  assert.ok(c && !c.ok && /Orphan/.test(c.text));
});

test("unreachable: state names containing HTML are shown as text", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("<b>x</b>");
  var c = app.unreachableCheck();
  assert.ok(c.text.indexOf("<b>x</b>") !== -1, "name displayed verbatim via textContent");
});

test("unreachable: warning appears in the exported HTML, with names escaped", function () {
  var app = createApp();
  app.addState("Idle");
  app.addState("<img src=x onerror=alert(1)>");
  var out = app.exportHtml().html;
  assert.ok(/class="checks-warn">&#9888; Unreachable states/.test(out), "warning row exported");
  assert.ok(out.indexOf("<img src=x") === -1, "raw HTML from state names must be escaped");
  assert.ok(out.indexOf("&lt;img src=x onerror=alert(1)&gt;") !== -1);
});

test("unreachable: passing check is exported as a pass row", function () {
  var app = createApp();
  buildSampleMachine(app);
  var out = app.exportHtml().html;
  assert.ok(/class="checks-pass">&#10003; Every state is reachable/.test(out));
  // The static guide section always mentions "Unreachable states" in its
  // heading/caption; what must be absent is a *warning* row for it.
  assert.ok(!/class="checks-warn">[^<]*Unreachable states/.test(out));
});

// =====================================================================
// Dark-mode export
// =====================================================================

test("export: filename is a slug of the checklist name and type is text/html", function () {
  var app = createApp();
  buildSampleMachine(app);
  app.$("checklist-name").value = "Traffic Light!";
  app.save("Traffic Light!");
  var out = app.exportHtml();
  assert.strictEqual(out.filename, "traffic-light.html");
  assert.strictEqual(out.type, "text/html");
});

test("export (dark editor): declares the dark palette and color-scheme", function () {
  var app = createApp();
  buildSampleMachine(app);
  assert.ok(!app.body.classList.contains("light-theme"), "editor starts dark");
  var html = app.exportHtml().html;
  assert.ok(/color-scheme:\s*dark/.test(html), "color-scheme: dark");
  assert.ok(!/color-scheme:\s*light/.test(html));
  var vars = exportedVars(html);
  EXPORT_VARS.forEach(function (k) {
    assert.strictEqual(vars[k], EXPORT_DARK[k], k + " in export should equal the export's dark palette value");
  });
});

test("export (light editor): still uses the dark palette", function () {
  var app = createApp();
  buildSampleMachine(app);
  app.toggleTheme();
  assert.ok(app.body.classList.contains("light-theme"), "editor is now light");
  assert.strictEqual(app.$("btn-theme-toggle").textContent, "Dark mode");
  var html = app.exportHtml().html;
  var vars = exportedVars(html);
  EXPORT_VARS.forEach(function (k) {
    assert.strictEqual(vars[k], EXPORT_DARK[k], k + " must be the export's dark value even from light mode");
    assert.notStrictEqual(vars[k], LIGHT[k], k + " must not be the light value");
  });
  assert.ok(/color-scheme:\s*dark/.test(html));
});

test("export: byte-identical whether exported from light or dark editor theme", function () {
  var app = createApp();
  buildSampleMachine(app);
  var dark = app.exportHtml().html;
  app.toggleTheme();
  var light = app.exportHtml().html;
  app.toggleTheme();
  var darkAgain = app.exportHtml().html;
  assert.strictEqual(light, dark);
  assert.strictEqual(darkAgain, dark);
});

test("export: contains no light-theme class or light palette colours", function () {
  var app = createApp();
  buildSampleMachine(app);
  app.toggleTheme();
  var html = app.exportHtml().html.toLowerCase();
  assert.ok(html.indexOf("light-theme") === -1);
  EXPORT_VARS.forEach(function (k) {
    if (LIGHT[k] !== DARK[k]) {
      assert.ok(html.indexOf(LIGHT[k]) === -1, "light colour " + LIGHT[k] + " leaked into export");
    }
  });
});

test("export: dark background is applied to both html and body", function () {
  var app = createApp();
  buildSampleMachine(app);
  var html = app.exportHtml().html;
  assert.ok(/html\{background:var\(--bg\);?\}/.test(html));
  assert.ok(/body\{[^}]*background:var\(--bg\)/.test(html));
  assert.ok(/body\{[^}]*color:var\(--text\)/.test(html));
});

test("export: dark even when light theme is restored from storage on reload", function () {
  var first = createApp();
  buildSampleMachine(first);
  first.toggleTheme();
  assert.strictEqual(first.storage.getItem("smc_theme"), "light");
  var reloaded = createApp(first.storage);
  assert.ok(reloaded.body.classList.contains("light-theme"), "reload restores light theme");
  var vars = exportedVars(reloaded.exportHtml().html);
  assert.strictEqual(vars["--bg"], EXPORT_DARK["--bg"]);
  assert.strictEqual(vars["--text"], EXPORT_DARK["--text"]);
});

test("export: toggling the editor theme does not change the stored export content or checklist data", function () {
  var app = createApp();
  buildSampleMachine(app);
  var before = JSON.parse(app.storage.getItem("smc_current_checklist"));
  app.toggleTheme();
  app.toggleTheme();
  var after = JSON.parse(app.storage.getItem("smc_current_checklist"));
  assert.deepStrictEqual(after, before);
  assert.strictEqual(app.storage.getItem("smc_theme"), "dark");
});

test("export: is self-contained (inline style + script, no external resources)", function () {
  var app = createApp();
  buildSampleMachine(app);
  var html = app.exportHtml().html;
  assert.ok(/^<!DOCTYPE html>/.test(html));
  assert.strictEqual((html.match(/<style>/g) || []).length, 1);
  assert.strictEqual((html.match(/<script>/g) || []).length, 1);
  assert.ok(!/<link\b/i.test(html), "no <link> tags");
  assert.ok(!/<script[^>]+src=/i.test(html), "no external scripts");
  assert.ok(!/@import/i.test(html), "no CSS imports");
  assert.ok(!/https?:\/\//i.test(html), "no absolute URLs");
  assert.ok(!/style\.css|script\.js/.test(html), "no references to app files");
});

test("export: keeps the Made by Eli footer", function () {
  var app = createApp();
  buildSampleMachine(app);
  assert.ok(/<footer><p>Made by Eli<\/p><\/footer>/.test(app.exportHtml().html));
});

test("export: contains all checklist sections, states, events and transitions", function () {
  var app = createApp();
  buildSampleMachine(app);
  var html = app.exportHtml().html;
  ["States", "Events", "Transitions", "Naming conventions", "Best practices"].forEach(function (g) {
    assert.ok(html.indexOf("<h3>" + g + "</h3>") !== -1, "section " + g);
  });
  assert.ok(html.indexOf("Define behavior and data for state: Running") !== -1);
  assert.ok(html.indexOf("Define handling for event: finish") !== -1);
  assert.ok(html.indexOf("Implement transition: Idle --(start)--&gt; Running") !== -1);
  assert.ok(html.indexOf("Automated checks (at time of export)") !== -1);
});

test("export: ticked items are exported as checked, unticked are not", function () {
  var app = createApp();
  buildSampleMachine(app);
  app.checkItem("state:Idle");
  var html = app.exportHtml().html;
  assert.ok(/id="chk-state-idle" data-key="state:Idle" checked>/.test(html));
  assert.ok(/id="chk-state-running" data-key="state:Running">/.test(html));
});

test("export: checklist name is escaped in title and heading", function () {
  var app = createApp();
  buildSampleMachine(app);
  app.save('</title><script>alert(1)</script>');
  var html = app.exportHtml().html;
  assert.ok(html.indexOf("</title><script>alert(1)") === -1, "raw markup from name must not appear");
  assert.ok(html.indexOf("&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;") !== -1);
});

test("export: empty checklist still exports a valid dark page with a default title", function () {
  var app = createApp();
  var out = app.exportHtml();
  assert.strictEqual(out.filename, "state-machine-checklist.html");
  assert.ok(out.html.indexOf("<h1>State Machine Checklist</h1>") !== -1);
  assert.ok(/color-scheme:\s*dark/.test(out.html));
  assert.strictEqual(exportedVars(out.html)["--bg"], EXPORT_DARK["--bg"]);
});

test("export: --bg/--text are tuned independently of the live editor's dark theme, with strong contrast", function () {
  assert.notStrictEqual(EXPORT_DARK["--bg"], DARK["--bg"], "export background should differ from style.css's dark theme");
  assert.notStrictEqual(EXPORT_DARK["--text"], DARK["--text"], "export text colour should differ from style.css's dark theme");
  var exportRatio = contrastRatio(EXPORT_DARK["--bg"], EXPORT_DARK["--text"]);
  var editorRatio = contrastRatio(DARK["--bg"], DARK["--text"]);
  assert.ok(exportRatio >= 15, "export contrast ratio should be very high (WCAG AAA), got " + exportRatio.toFixed(2));
  assert.ok(exportRatio > editorRatio, "export contrast should be an improvement over the live editor's dark theme");
});

test("export: embedded script is syntactically valid JavaScript", function () {
  var app = createApp();
  buildSampleMachine(app);
  var html = app.exportHtml().html;
  var m = html.match(/<script>\n([\s\S]*?)<\/script>/);
  assert.ok(m, "inline script present");
  assert.doesNotThrow(function () { new vm.Script(m[1]); });
});

// =====================================================================
// JSON export
// =====================================================================

test("json export: filename is a slug of the checklist name and type is application/json", function () {
  var app = createApp();
  buildSampleMachine(app);
  app.$("checklist-name").value = "Traffic Light!";
  app.save("Traffic Light!");
  var out = app.exportJson();
  assert.strictEqual(out.filename, "traffic-light.json");
  assert.strictEqual(out.type, "application/json");
});

test("json export: is pretty-printed with consistent 2-space indentation and a trailing newline", function () {
  var app = createApp();
  buildSampleMachine(app);
  var out = app.exportJson().json;
  assert.ok(out.endsWith("\n"), "file should end with a trailing newline");
  var lines = out.replace(/\n$/, "").split("\n");
  assert.ok(lines.length > 1, "export should span multiple lines");
  assert.strictEqual(lines[0], "{");
  assert.strictEqual(lines[lines.length - 1], "}");
  assert.ok(/^  "name": /.test(lines[1]), "top-level keys indented by exactly 2 spaces");
  assert.strictEqual(out, JSON.stringify(JSON.parse(out), null, 2) + "\n", "indentation matches JSON.stringify(data, null, 2)");
});

test("json export: nested arrays and objects are indented by exactly 2 spaces per level", function () {
  var app = createApp();
  buildSampleMachine(app);
  app.save("Demo");
  var out = app.exportJson().json;
  var expected = [
    "{",
    '  "name": "Demo",',
    '  "states": [',
    '    "Idle",',
    '    "Running",',
    '    "Done"',
    "  ],",
    '  "terminal": [',
    '    "Done"',
    "  ],",
    '  "events": [',
    '    "start",',
    '    "finish"',
    "  ],",
    '  "transitions": [',
    "    {",
    '      "from": "Idle",',
    '      "event": "start",',
    '      "to": "Running"',
    "    },",
    "    {",
    '      "from": "Running",',
    '      "event": "finish",',
    '      "to": "Done"',
    "    }",
    "  ],",
    '  "checked": {}',
    "}"
  ].join("\n") + "\n";
  assert.strictEqual(out, expected, "export formatting should match the documented example exactly");
});

test("json export: round-trips states, terminal flags, events, transitions and checked items", function () {
  var app = createApp();
  buildSampleMachine(app);
  app.checkItem("state:Idle");
  app.save("Demo");
  var data = JSON.parse(app.exportJson().json);
  assert.strictEqual(data.name, "Demo");
  assert.deepStrictEqual(data.states, ["Idle", "Running", "Done"]);
  assert.deepStrictEqual(data.terminal, ["Done"]);
  assert.deepStrictEqual(data.events, ["start", "finish"]);
  assert.deepStrictEqual(data.transitions, [
    { from: "Idle", event: "start", to: "Running" },
    { from: "Running", event: "finish", to: "Done" }
  ]);
  assert.strictEqual(data.checked["state:Idle"], true);
});

test("json export: empty checklist still exports valid JSON with empty arrays and a default filename", function () {
  var app = createApp();
  var out = app.exportJson();
  assert.strictEqual(out.filename, "state-machine-checklist.json");
  var data = JSON.parse(out.json);
  assert.deepStrictEqual(data, { name: "", states: [], terminal: [], events: [], transitions: [], checked: {} });
});

test("json export: special characters in names are valid JSON (string-escaped, not HTML-escaped)", function () {
  var app = createApp();
  app.save('He said "hi" & left');
  var out = app.exportJson().json;
  assert.doesNotThrow(function () { JSON.parse(out); });
  assert.strictEqual(JSON.parse(out).name, 'He said "hi" & left');
  assert.ok(out.indexOf("&quot;") === -1 && out.indexOf("&amp;") === -1, "JSON export must not HTML-escape values");
});

test("json export: identical regardless of the editor's light/dark theme", function () {
  var app = createApp();
  buildSampleMachine(app);
  var dark = app.exportJson().json;
  app.toggleTheme();
  var light = app.exportJson().json;
  assert.strictEqual(light, dark, "JSON export has no theme-dependent content");
});

// =====================================================================
// Unreachable states guide (static reference section)
// =====================================================================

function guideSection(app) {
  return findAll(app.$("checklist-output"), function (n) {
    return n.classList && n.classList.contains("unreachable-guide");
  })[0];
}

function guideNode(app, kind) {
  return findAll(app.$("checklist-output"), function (n) {
    return n.classList && n.classList.contains("ug-node-" + kind);
  })[0];
}

test("guide: the unreachable-states guide is shown even on a completely empty checklist", function () {
  var app = createApp();
  var section = guideSection(app);
  assert.ok(section, "guide section should always be present");
  assert.ok(/Unreachable states: guide/.test(section.textContent));
});

test("guide: the empty-state message is still shown alongside the guide", function () {
  var app = createApp();
  var empty = findAll(app.$("checklist-output"), function (n) { return n.className === "empty-msg"; })[0];
  assert.ok(empty, "empty-state message must still render");
  assert.ok(guideSection(app), "guide must render too");
});

test("guide: shows a fixed example diagram with initial, reachable and unreachable nodes", function () {
  var app = createApp();
  var initial = guideNode(app, "initial");
  var reachable = guideNode(app, "reachable");
  var unreachable = guideNode(app, "unreachable");
  assert.strictEqual(initial.textContent, "Idle");
  assert.strictEqual(reachable.textContent, "Running");
  assert.strictEqual(unreachable.textContent, "Orphan");
});

test("guide: example diagram is fixed and does not reflect the user's own states", function () {
  var app = createApp();
  buildSampleMachine(app); // adds Idle/Running/Done, unrelated custom names
  app.addState("CompletelyCustomState");
  assert.strictEqual(guideNode(app, "initial").textContent, "Idle");
  assert.strictEqual(guideNode(app, "reachable").textContent, "Running");
  assert.strictEqual(guideNode(app, "unreachable").textContent, "Orphan");
});

test("guide: lists multiple concrete prevention tips", function () {
  var app = createApp();
  var tips = findAll(app.$("checklist-output"), function (n) {
    return n.parent && n.parent.className === "ug-tips" && n.tagName === "LI";
  });
  assert.ok(tips.length >= 3, "expected several prevention tips, got " + tips.length);
  assert.ok(tips.some(function (li) { return /automated 'Unreachable states' check/.test(li.textContent); }));
});

test("guide: is included in the HTML export, with the pulse animation disabled under reduced motion", function () {
  var app = createApp();
  buildSampleMachine(app);
  var html = app.exportHtml().html;
  assert.ok(/Unreachable states: guide/.test(html), "guide heading present in export");
  assert.ok(/class="ug-node ug-node-initial">Idle</.test(html));
  assert.ok(/class="ug-node ug-node-reachable">Running</.test(html));
  assert.ok(/class="ug-node ug-node-unreachable">Orphan</.test(html));
  assert.ok(/@keyframes ug-pulse/.test(html), "pulse animation keyframes present");
  assert.ok(/ug-node-unreachable\{[^}]*animation:ug-pulse/.test(html), "unreachable node animates");
  assert.ok(/@media \(prefers-reduced-motion: reduce\)\{\.ug-node-unreachable\{animation:none;?\}\}/.test(html), "animation disabled for reduced motion");
});

test("guide: prevention tips are escaped and appear in the export", function () {
  var app = createApp();
  var html = app.exportHtml().html;
  assert.ok(html.indexOf('<ul class="ug-tips">') !== -1);
  assert.ok(html.indexOf("Re-run the automated &#39;Unreachable states&#39; check") !== -1, "apostrophes in tip text should be HTML-escaped");
});

test("guide: includes a 'Fixing unreachable states' subsection with three detailed scenario/solution blocks", function () {
  var app = createApp();
  var heading = findAll(app.$("checklist-output"), function (n) {
    return n.className === "ug-fixes-heading";
  })[0];
  assert.ok(heading, "fixes heading should be present");
  assert.ok(/Fixing unreachable states/i.test(heading.textContent));

  var fixes = findAll(app.$("checklist-output"), function (n) {
    return n.classList && n.classList.contains("ug-fix");
  });
  assert.strictEqual(fixes.length, 3, "expected exactly three fix scenarios, got " + fixes.length);

  var titles = fixes.map(function (f) {
    return findAll(f, function (n) { return n.className === "ug-fix-title"; })[0].textContent;
  });
  assert.ok(titles.some(function (t) { return /dead ends/.test(t); }), "missing-handler scenario title");
  assert.ok(titles.some(function (t) { return /Terminal states without outgoing transitions/.test(t); }), "terminal-state scenario title");
  assert.ok(titles.some(function (t) { return /Conditional transitions that never evaluate true/.test(t); }), "conditional-transition scenario title");

  fixes.forEach(function (f) {
    var steps = findAll(f, function (n) { return n.parent && n.parent.className === "ug-fix-steps" && n.tagName === "LI"; });
    assert.ok(steps.length >= 2, "each scenario should have multiple step-by-step instructions, got " + steps.length);
  });

  var missingHandlerFix = fixes.filter(function (f) {
    return /dead ends/.test(findAll(f, function (n) { return n.className === "ug-fix-title"; })[0].textContent);
  })[0];
  assert.ok(/Recovering/.test(missingHandlerFix.textContent), "missing-handler scenario includes a worked trace-back example");

  var terminalFix = fixes.filter(function (f) {
    return /Terminal states without outgoing transitions/.test(findAll(f, function (n) { return n.className === "ug-fix-title"; })[0].textContent);
  })[0];
  assert.ok(/dropped/.test(terminalFix.textContent), "terminal-state scenario explains why unmarked dead ends cause issues");

  var conditionalFix = fixes.filter(function (f) {
    return /Conditional transitions that never evaluate true/.test(findAll(f, function (n) { return n.className === "ug-fix-title"; })[0].textContent);
  })[0];
  var code = findAll(conditionalFix, function (n) { return n.className === "ug-fix-code"; })[0];
  assert.ok(code, "conditional-transition scenario includes a code snippet");
  assert.ok(/ctx\.status === "ready" && ctx\.status === "complete"/.test(code.textContent), "code snippet shows a boolean condition that can never be true");
});

test("guide: conditional-transition scenario includes side-by-side JSON/LangGraph/python-statemachine mappings", function () {
  var app = createApp();
  var fixes = findAll(app.$("checklist-output"), function (n) {
    return n.classList && n.classList.contains("ug-fix");
  });
  var conditionalFix = fixes.filter(function (f) {
    return /Conditional transitions that never evaluate true/.test(findAll(f, function (n) { return n.className === "ug-fix-title"; })[0].textContent);
  })[0];

  var mappingsWrap = findAll(conditionalFix, function (n) { return n.className === "ug-fix-mappings"; })[0];
  assert.ok(mappingsWrap, "side-by-side mappings container should be present");

  var mappingCols = findAll(conditionalFix, function (n) { return n.classList && n.classList.contains("ug-fix-mapping"); });
  assert.strictEqual(mappingCols.length, 3, "expected exactly three side-by-side panels (JSON, LangGraph, python-statemachine)");

  var labels = mappingCols.map(function (col) {
    return findAll(col, function (n) { return n.className === "ug-fix-mapping-label"; })[0].textContent;
  });
  assert.ok(labels.some(function (l) { return /JSON export/i.test(l); }), "a JSON export panel should be labeled");
  assert.ok(labels.some(function (l) { return /LangGraph/.test(l); }), "a LangGraph panel should be labeled");
  assert.ok(labels.some(function (l) { return /python-statemachine/.test(l); }), "a python-statemachine panel should be labeled");

  var jsonCode = findAll(mappingCols[0], function (n) { return n.className === "ug-fix-code"; })[0];
  assert.ok(/"guard": "ctx\.status === \\"ready\\" && ctx\.status === \\"complete\\""/.test(jsonCode.textContent), "JSON panel pairs an event handler with the unsatisfiable guard");

  var allText = mappingCols.map(function (c) { return c.textContent; }).join("\n");
  assert.ok(/add_conditional_edges/.test(allText), "LangGraph panel shows its routing-function mechanism");
  assert.ok(/cond="can_advance"/.test(allText), "python-statemachine panel shows its cond= guard mechanism");
});

test("guide: 'Fixing unreachable states' subsection is included in the HTML export and escaped", function () {
  var app = createApp();
  var html = app.exportHtml().html;
  assert.ok(/Fixing unreachable states/.test(html), "fixes heading present in export");
  assert.ok(html.indexOf('<div class="ug-fixes">') !== -1);
  assert.ok((html.match(/class="ug-fix"/g) || []).length === 3, "expected three fix blocks in export");
  assert.ok(html.indexOf("Missing event handlers leading to dead ends") !== -1);
  assert.ok(html.indexOf("Terminal states without outgoing transitions") !== -1);
  assert.ok(html.indexOf("Conditional transitions that never evaluate true") !== -1);
  assert.ok(html.indexOf('<pre class="ug-fix-code"><code>') !== -1, "code example present in export");
  assert.ok(html.indexOf("ctx.status === &quot;ready&quot; &amp;&amp; ctx.status === &quot;complete&quot;") !== -1, "code example is HTML-escaped");
  assert.ok(html.indexOf('<div class="ug-fix-mappings">') !== -1, "side-by-side mappings container present in export");
  assert.ok((html.match(/class="ug-fix-mapping"/g) || []).length === 3, "expected three side-by-side mapping panels in export");
  assert.ok(html.indexOf("LangGraph equivalent") !== -1, "LangGraph panel label present in export");
  assert.ok(html.indexOf("python-statemachine equivalent") !== -1, "python-statemachine panel label present in export");
  assert.ok(html.indexOf("add_conditional_edges") !== -1, "LangGraph routing mechanism shown in export");
  assert.ok(html.indexOf('cond=&quot;can_advance&quot;') !== -1, "python-statemachine cond= guard shown and escaped in export");
  assert.ok(CSS_SRC.indexOf(".ug-fix-mappings") !== -1, "side-by-side mapping layout styled in style.css");
});

// ---------- Run ----------

var passed = 0;
var failed = 0;
tests.forEach(function (t) {
  try {
    t.fn();
    passed++;
    console.log("  ok   - " + t.name);
  } catch (e) {
    failed++;
    console.log("  FAIL - " + t.name);
    console.log("         " + String(e && e.stack || e).split("\n").slice(0, 4).join("\n         "));
  }
});
console.log("\n" + passed + " passed, " + failed + " failed (" + tests.length + " total)");
process.exit(failed ? 1 : 0);
