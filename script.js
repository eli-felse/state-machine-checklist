(function () {
  "use strict";

  var STORAGE_SAVED = "smc_saved_checklists";
  var STORAGE_CURRENT = "smc_current_checklist";
  var STORAGE_THEME = "smc_theme";

  var BEST_PRACTICES = [
    "Identify and document all possible states",
    "Identify and document all triggering events",
    "Designate and verify a single, unambiguous initial state",
    "Verify every state has at least one outgoing transition, or is a documented terminal state",
    "Handle unexpected or invalid events gracefully in every state",
    "Document side effects / actions triggered on each transition",
    "Check for and resolve duplicate transitions (same from-state and event, different targets)",
    "Check for unreachable states (no incoming transitions and not the initial state)",
    "Write tests covering every defined transition path",
    "Write tests covering invalid/unexpected event handling"
  ];

  var NAMING_CONVENTIONS = [
    "Use verbs for event names (e.g. 'start', 'stop', 'submit')",
    "Use nouns or adjectives for state names (e.g. 'idle', 'running', 'active')",
    "Avoid single-letter or overly abbreviated state and event names",
    "Use consistent casing across all names (e.g. always lowerCamelCase or always kebab-case)",
    "Avoid names that could apply to either a state or an event — keep the two vocabularies distinct"
  ];

  // Static reference guide shown alongside the live checklist (and included in
  // HTML exports). Its example is intentionally fixed — it illustrates the
  // concept, not the user's own machine.
  var UNREACHABLE_GUIDE = {
    intro: "A state is unreachable if no transition ever leads into it and it isn't the initial state (the first state you add). Unreachable states are dead code: any behavior you define for them can never run, because the machine can never enter them.",
    caption: "Idle is the initial state. Running is reachable via the start event. Orphan has no incoming transition, so it can never be entered.",
    tips: [
      "List every transition before relying on the checklist — unreachable states often creep in when a state is created but the transition into it is forgotten.",
      "Re-run the automated 'Unreachable states' check after every edit, not just at the end.",
      "If a state is only reached through a planned future feature, add a placeholder transition into it instead of leaving it fully isolated.",
      "Delete states you no longer transition into, rather than leaving them as unreachable leftovers.",
      "Only the very first state you add is treated as the initial state — reordering states afterward doesn't change that."
    ],
    // Quick scenario -> fix pairs for the "Fixing unreachable states" subsection.
    fixes: [
      "Missing event handlers leading to dead ends — add a default (catch-all) transition so every event has somewhere to go instead of stalling.",
      "Terminal states without outgoing transitions — confirm they're explicitly marked as terminal/final states rather than left dangling by mistake.",
      "Conditional transitions that never evaluate true — log the condition's inputs each time it's checked so you can see why it never fires."
    ]
  };

  var state = {
    name: "",
    states: [],
    terminal: [],
    events: [],
    transitions: [],
    checked: {}
  };

  function $(id) {
    return document.getElementById(id);
  }

  var els = {
    btnThemeToggle: $("btn-theme-toggle"),

    checklistName: $("checklist-name"),
    btnSave: $("btn-save"),
    btnNew: $("btn-new"),
    savedSelect: $("saved-select"),
    btnLoad: $("btn-load"),
    btnDelete: $("btn-delete"),
    saveStatus: $("save-status"),

    stateInput: $("state-input"),
    btnAddState: $("btn-add-state"),
    statesList: $("states-list"),

    eventInput: $("event-input"),
    btnAddEvent: $("btn-add-event"),
    eventsList: $("events-list"),

    transFrom: $("trans-from"),
    transEvent: $("trans-event"),
    transTo: $("trans-to"),
    btnAddTrans: $("btn-add-trans"),
    transList: $("trans-list"),

    checklistOutput: $("checklist-output"),
    btnDownload: $("btn-download")
  };

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function slugify(str) {
    return String(str).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "checklist";
  }

  function transKey(t) {
    return t.from + "|" + t.event + "|" + t.to;
  }

  // ---------- Theme ----------

  function applyTheme(theme) {
    document.body.classList.toggle("light-theme", theme === "light");
    els.btnThemeToggle.textContent = theme === "light" ? "Dark mode" : "Light mode";
    els.btnThemeToggle.setAttribute("aria-pressed", theme === "light" ? "true" : "false");
  }

  function loadTheme() {
    var theme = "dark";
    try {
      theme = localStorage.getItem(STORAGE_THEME) || "dark";
    } catch (e) {
      /* storage unavailable; default to dark */
    }
    applyTheme(theme);
  }

  function toggleTheme() {
    var next = document.body.classList.contains("light-theme") ? "dark" : "light";
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_THEME, next);
    } catch (e) {
      /* fail silently */
    }
  }

  // ---------- Persistence ----------

  function loadCurrent() {
    try {
      var raw = localStorage.getItem(STORAGE_CURRENT);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && typeof data === "object") {
        state.name = data.name || "";
        state.states = Array.isArray(data.states) ? data.states : [];
        state.terminal = Array.isArray(data.terminal) ? data.terminal : [];
        state.events = Array.isArray(data.events) ? data.events : [];
        state.transitions = Array.isArray(data.transitions) ? data.transitions : [];
        state.checked = data.checked && typeof data.checked === "object" ? data.checked : {};
      }
    } catch (e) {
      /* ignore corrupt data */
    }
  }

  function persistCurrent() {
    try {
      localStorage.setItem(STORAGE_CURRENT, JSON.stringify(state));
    } catch (e) {
      /* storage may be full or unavailable; fail silently */
    }
  }

  function getSaved() {
    try {
      var raw = localStorage.getItem(STORAGE_SAVED);
      var data = raw ? JSON.parse(raw) : {};
      return data && typeof data === "object" ? data : {};
    } catch (e) {
      return {};
    }
  }

  function setSaved(map) {
    try {
      localStorage.setItem(STORAGE_SAVED, JSON.stringify(map));
      return true;
    } catch (e) {
      return false;
    }
  }

  function refreshSavedSelect() {
    var saved = getSaved();
    var names = Object.keys(saved).sort(function (a, b) {
      return a.localeCompare(b);
    });
    els.savedSelect.innerHTML = '<option value="">— Saved checklists —</option>';
    names.forEach(function (name) {
      var opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      els.savedSelect.appendChild(opt);
    });
  }

  function setStatus(msg) {
    els.saveStatus.textContent = msg;
    if (msg) {
      window.clearTimeout(setStatus._t);
      setStatus._t = window.setTimeout(function () {
        els.saveStatus.textContent = "";
      }, 4000);
    }
  }

  // ---------- Mutations ----------

  function addState() {
    var name = els.stateInput.value.trim();
    if (!name) return;
    if (state.states.indexOf(name) !== -1) {
      setStatus('State "' + name + '" already exists.');
      return;
    }
    state.states.push(name);
    els.stateInput.value = "";
    els.stateInput.focus();
    onDataChanged();
  }

  function removeState(index) {
    var removed = state.states[index];
    state.states.splice(index, 1);
    state.terminal = state.terminal.filter(function (s) {
      return s !== removed;
    });
    state.transitions = state.transitions.filter(function (t) {
      return t.from !== removed && t.to !== removed;
    });
    onDataChanged();
  }

  function isTerminal(name) {
    return state.terminal.indexOf(name) !== -1;
  }

  function setTerminal(name, on) {
    var idx = state.terminal.indexOf(name);
    if (on && idx === -1) {
      state.terminal.push(name);
    } else if (!on && idx !== -1) {
      state.terminal.splice(idx, 1);
    }
    onDataChanged();
  }

  function addEvent() {
    var name = els.eventInput.value.trim();
    if (!name) return;
    if (state.events.indexOf(name) !== -1) {
      setStatus('Event "' + name + '" already exists.');
      return;
    }
    state.events.push(name);
    els.eventInput.value = "";
    els.eventInput.focus();
    onDataChanged();
  }

  function removeEvent(index) {
    var removed = state.events[index];
    state.events.splice(index, 1);
    state.transitions = state.transitions.filter(function (t) {
      return t.event !== removed;
    });
    onDataChanged();
  }

  function addTransition() {
    if (!state.states.length || !state.events.length) return;
    var from = els.transFrom.value;
    var event = els.transEvent.value;
    var to = els.transTo.value;
    if (!from || !event || !to) return;
    var exists = state.transitions.some(function (t) {
      return t.from === from && t.event === event && t.to === to;
    });
    if (exists) {
      setStatus("That transition already exists.");
      return;
    }
    state.transitions.push({ from: from, event: event, to: to });
    onDataChanged();
  }

  function removeTransition(index) {
    state.transitions.splice(index, 1);
    onDataChanged();
  }

  function onDataChanged() {
    persistCurrent();
    renderAll();
  }

  // ---------- Rendering: builder lists ----------

  function renderStatesList() {
    els.statesList.innerHTML = "";
    state.states.forEach(function (s, i) {
      var li = document.createElement("li");
      li.className = "chip";
      var span = document.createElement("span");
      span.textContent = s;
      var termLabel = document.createElement("label");
      termLabel.className = "terminal-toggle";
      termLabel.title = "Terminal states are not expected to have outgoing transitions";
      var termBox = document.createElement("input");
      termBox.type = "checkbox";
      termBox.checked = isTerminal(s);
      termBox.setAttribute("aria-label", "Mark state " + s + " as terminal");
      termBox.addEventListener("change", function () {
        setTerminal(s, termBox.checked);
      });
      termLabel.appendChild(termBox);
      termLabel.appendChild(document.createTextNode(" terminal"));
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "×";
      btn.setAttribute("aria-label", "Remove state " + s);
      btn.addEventListener("click", function () {
        removeState(i);
      });
      li.appendChild(span);
      li.appendChild(termLabel);
      li.appendChild(btn);
      els.statesList.appendChild(li);
    });
  }

  function renderEventsList() {
    els.eventsList.innerHTML = "";
    state.events.forEach(function (ev, i) {
      var li = document.createElement("li");
      li.className = "chip";
      var span = document.createElement("span");
      span.textContent = ev;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "×";
      btn.setAttribute("aria-label", "Remove event " + ev);
      btn.addEventListener("click", function () {
        removeEvent(i);
      });
      li.appendChild(span);
      li.appendChild(btn);
      els.eventsList.appendChild(li);
    });
  }

  function renderTransSelects() {
    function fill(select, items, placeholder) {
      var prev = select.value;
      select.innerHTML = "";
      if (!items.length) {
        var opt = document.createElement("option");
        opt.value = "";
        opt.textContent = placeholder;
        select.appendChild(opt);
        select.disabled = true;
        return;
      }
      select.disabled = false;
      items.forEach(function (item) {
        var opt = document.createElement("option");
        opt.value = item;
        opt.textContent = item;
        select.appendChild(opt);
      });
      if (items.indexOf(prev) !== -1) select.value = prev;
    }
    fill(els.transFrom, state.states, "No states yet");
    fill(els.transEvent, state.events, "No events yet");
    fill(els.transTo, state.states, "No states yet");
    els.btnAddTrans.disabled = !(state.states.length && state.events.length);
  }

  function renderTransList() {
    els.transList.innerHTML = "";
    state.transitions.forEach(function (t, i) {
      var li = document.createElement("li");
      li.className = "chip";
      var span = document.createElement("span");
      span.textContent = t.from + " --(" + t.event + ")--> " + t.to;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "×";
      btn.setAttribute("aria-label", "Remove transition " + span.textContent);
      btn.addEventListener("click", function () {
        removeTransition(i);
      });
      li.appendChild(span);
      li.appendChild(btn);
      els.transList.appendChild(li);
    });
  }

  // ---------- Checklist computation ----------

  function buildChecklistItems() {
    var items = [];

    state.states.forEach(function (s) {
      items.push({ key: "state:" + s, label: "Define behavior and data for state: " + s, group: "States" });
    });

    state.events.forEach(function (ev) {
      items.push({ key: "event:" + ev, label: "Define handling for event: " + ev, group: "Events" });
    });

    state.transitions.forEach(function (t) {
      items.push({
        key: "trans:" + transKey(t),
        label: "Implement transition: " + t.from + " --(" + t.event + ")--> " + t.to,
        group: "Transitions"
      });
    });

    NAMING_CONVENTIONS.forEach(function (label, i) {
      items.push({ key: "naming:" + i, label: label, group: "Naming conventions" });
    });

    BEST_PRACTICES.forEach(function (label, i) {
      items.push({ key: "best:" + i, label: label, group: "Best practices" });
    });

    return items;
  }

  function computeAutoChecks() {
    var checks = [];
    var hasStates = state.states.length > 0;
    var hasEvents = state.events.length > 0;

    if (hasStates) {
      var reachable = {};
      reachable[state.states[0]] = true;
      state.transitions.forEach(function (t) {
        reachable[t.to] = true;
      });
      var unreachable = state.states.filter(function (s) {
        return !reachable[s];
      });
      if (unreachable.length) {
        checks.push({ ok: false, text: "Unreachable states (no incoming transitions): " + unreachable.join(", ") });
      } else {
        checks.push({ ok: true, text: "Every state is reachable by at least one transition (or is the first state)." });
      }

      var noOutgoing = state.states.filter(function (s) {
        if (isTerminal(s)) return false;
        return !state.transitions.some(function (t) {
          return t.from === s;
        });
      });
      if (noOutgoing.length) {
        checks.push({ ok: false, text: "States with no outgoing transitions (add one, or mark as terminal if intentional): " + noOutgoing.join(", ") });
      } else {
        checks.push({ ok: true, text: "Every non-terminal state has at least one outgoing transition." });
      }
    }

    if (hasEvents) {
      var unusedEvents = state.events.filter(function (ev) {
        return !state.transitions.some(function (t) {
          return t.event === ev;
        });
      });
      if (unusedEvents.length) {
        checks.push({ ok: false, text: "Events not used in any transition: " + unusedEvents.join(", ") });
      } else {
        checks.push({ ok: true, text: "Every defined event is used in at least one transition." });
      }
    }

    if (state.transitions.length) {
      var seen = {};
      var dupes = {};
      state.transitions.forEach(function (t) {
        var k = t.from + "|" + t.event;
        if (seen[k] && seen[k] !== t.to) {
          dupes[k] = true;
        }
        seen[k] = t.to;
      });
      var dupeKeys = Object.keys(dupes);
      if (dupeKeys.length) {
        checks.push({ ok: false, text: "Ambiguous transitions (same state/event pair, different targets): " + dupeKeys.map(function (k) { return k.replace("|", " on "); }).join(", ") });
      } else {
        checks.push({ ok: true, text: "No ambiguous transitions detected." });
      }
    }

    return checks;
  }

  function renderPreview() {
    var items = buildChecklistItems();
    var container = els.checklistOutput;
    container.innerHTML = "";

    var hasData = state.states.length || state.events.length || state.transitions.length;

    if (!hasData) {
      var p = document.createElement("p");
      p.className = "empty-msg";
      p.textContent = "Add states, events, and transitions to generate your checklist.";
      container.appendChild(p);
    } else {
      var groups = ["States", "Events", "Transitions", "Naming conventions", "Best practices"];
      groups.forEach(function (groupName) {
        var groupItems = items.filter(function (it) {
          return it.group === groupName;
        });
        if (!groupItems.length) return;

        var section = document.createElement("div");
        section.className = "checklist-section";
        var h3 = document.createElement("h3");
        h3.textContent = groupName;
        section.appendChild(h3);

        var ul = document.createElement("ul");
        ul.className = "check-list";
        groupItems.forEach(function (it) {
          var li = document.createElement("li");
          var isChecked = !!state.checked[it.key];
          li.className = "checklist-item" + (isChecked ? " checked" : "");

          var checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          var id = "chk-" + slugify(it.key);
          checkbox.id = id;
          checkbox.checked = isChecked;
          checkbox.addEventListener("change", function () {
            state.checked[it.key] = checkbox.checked;
            persistCurrent();
            li.className = "checklist-item" + (checkbox.checked ? " checked" : "");
          });

          var label = document.createElement("label");
          label.setAttribute("for", id);
          label.textContent = it.label;

          li.appendChild(checkbox);
          li.appendChild(label);
          ul.appendChild(li);
        });
        section.appendChild(ul);
        container.appendChild(section);
      });

      var checks = computeAutoChecks();
      if (checks.length) {
        var checkSection = document.createElement("div");
        checkSection.className = "checklist-section";
        var h3c = document.createElement("h3");
        h3c.textContent = "Automated checks";
        checkSection.appendChild(h3c);
        var ulc = document.createElement("ul");
        ulc.className = "check-list";
        checks.forEach(function (c) {
          var li = document.createElement("li");
          li.className = c.ok ? "checks-pass" : "checks-warn";
          li.textContent = (c.ok ? "✓ " : "⚠ ") + c.text;
          ulc.appendChild(li);
        });
        checkSection.appendChild(ulc);
        container.appendChild(checkSection);
      }
    }

    renderUnreachableGuide(container);
  }

  function createGuideNode(label, kind) {
    var node = document.createElement("span");
    node.className = "ug-node ug-node-" + kind;
    node.textContent = label;
    return node;
  }

  // Static "Unreachable States" reference section: explanation, a fixed
  // example diagram (with a pulsing highlight on the unreachable node), and
  // prevention tips. Shown regardless of the user's own data.
  function renderUnreachableGuide(container) {
    var section = document.createElement("div");
    section.className = "checklist-section unreachable-guide";

    var h3 = document.createElement("h3");
    h3.textContent = "Unreachable states: guide";
    section.appendChild(h3);

    var intro = document.createElement("p");
    intro.className = "guide-intro";
    intro.textContent = UNREACHABLE_GUIDE.intro;
    section.appendChild(intro);

    var diagram = document.createElement("div");
    diagram.className = "ug-diagram";
    diagram.setAttribute("role", "img");
    diagram.setAttribute("aria-label", UNREACHABLE_GUIDE.caption);

    var chain = document.createElement("div");
    chain.className = "ug-chain";
    var edge = document.createElement("span");
    edge.className = "ug-edge";
    edge.textContent = "--(start)-->";
    chain.appendChild(createGuideNode("Idle", "initial"));
    chain.appendChild(edge);
    chain.appendChild(createGuideNode("Running", "reachable"));
    diagram.appendChild(chain);
    diagram.appendChild(createGuideNode("Orphan", "unreachable"));
    section.appendChild(diagram);

    var caption = document.createElement("p");
    caption.className = "ug-caption";
    caption.textContent = UNREACHABLE_GUIDE.caption;
    section.appendChild(caption);

    var tipsHeading = document.createElement("p");
    tipsHeading.className = "ug-tips-heading";
    tipsHeading.textContent = "Prevention tips:";
    section.appendChild(tipsHeading);

    var tipsList = document.createElement("ul");
    tipsList.className = "ug-tips";
    UNREACHABLE_GUIDE.tips.forEach(function (tip) {
      var li = document.createElement("li");
      li.textContent = tip;
      tipsList.appendChild(li);
    });
    section.appendChild(tipsList);

    var fixesHeading = document.createElement("p");
    fixesHeading.className = "ug-fixes-heading";
    fixesHeading.textContent = "Fixing unreachable states:";
    section.appendChild(fixesHeading);

    var fixesList = document.createElement("ul");
    fixesList.className = "ug-fixes";
    UNREACHABLE_GUIDE.fixes.forEach(function (fix) {
      var li = document.createElement("li");
      li.textContent = fix;
      fixesList.appendChild(li);
    });
    section.appendChild(fixesList);

    container.appendChild(section);
  }

  function renderAll() {
    renderStatesList();
    renderEventsList();
    renderTransSelects();
    renderTransList();
    renderPreview();
  }

  // ---------- Save / Load / Delete / New ----------

  function handleSave() {
    var name = els.checklistName.value.trim();
    if (!name) {
      setStatus("Enter a checklist name before saving.");
      els.checklistName.focus();
      return;
    }
    state.name = name;
    var saved = getSaved();
    saved[name] = {
      name: name,
      states: state.states,
      terminal: state.terminal,
      events: state.events,
      transitions: state.transitions,
      checked: state.checked
    };
    if (setSaved(saved)) {
      refreshSavedSelect();
      els.savedSelect.value = name;
      persistCurrent();
      setStatus('Saved "' + name + '".');
    } else {
      setStatus("Could not save — storage may be full.");
    }
  }

  function handleLoad() {
    var name = els.savedSelect.value;
    if (!name) {
      setStatus("Choose a saved checklist to load.");
      return;
    }
    var saved = getSaved();
    var data = saved[name];
    if (!data) {
      setStatus("That checklist could not be found.");
      return;
    }
    state.name = data.name || name;
    state.states = Array.isArray(data.states) ? data.states.slice() : [];
    state.terminal = Array.isArray(data.terminal) ? data.terminal.slice() : [];
    state.events = Array.isArray(data.events) ? data.events.slice() : [];
    state.transitions = Array.isArray(data.transitions) ? data.transitions.slice() : [];
    state.checked = data.checked && typeof data.checked === "object" ? Object.assign({}, data.checked) : {};
    els.checklistName.value = state.name;
    persistCurrent();
    renderAll();
    setStatus('Loaded "' + name + '".');
  }

  function handleDelete() {
    var name = els.savedSelect.value;
    if (!name) {
      setStatus("Choose a saved checklist to delete.");
      return;
    }
    var saved = getSaved();
    delete saved[name];
    setSaved(saved);
    refreshSavedSelect();
    setStatus('Deleted "' + name + '".');
  }

  function handleNew() {
    state.name = "";
    state.states = [];
    state.terminal = [];
    state.events = [];
    state.transitions = [];
    state.checked = {};
    els.checklistName.value = "";
    els.savedSelect.value = "";
    persistCurrent();
    renderAll();
    setStatus("Started a new checklist.");
  }

  // ---------- Download ----------

  function buildUnreachableGuideHtml() {
    var tipsRows = UNREACHABLE_GUIDE.tips.map(function (tip) {
      return "<li>" + escapeHtml(tip) + "</li>";
    }).join("\n");
    var fixesRows = UNREACHABLE_GUIDE.fixes.map(function (fix) {
      return "<li>" + escapeHtml(fix) + "</li>";
    }).join("\n");
    return '<div class="checklist-section unreachable-guide">' +
      "<h3>Unreachable states: guide</h3>" +
      '<p class="guide-intro">' + escapeHtml(UNREACHABLE_GUIDE.intro) + "</p>" +
      '<div class="ug-diagram" role="img" aria-label="' + escapeHtml(UNREACHABLE_GUIDE.caption) + '">' +
      '<div class="ug-chain">' +
      '<span class="ug-node ug-node-initial">Idle</span>' +
      '<span class="ug-edge">--(start)--&gt;</span>' +
      '<span class="ug-node ug-node-reachable">Running</span>' +
      "</div>" +
      '<span class="ug-node ug-node-unreachable">Orphan</span>' +
      "</div>" +
      '<p class="ug-caption">' + escapeHtml(UNREACHABLE_GUIDE.caption) + "</p>" +
      '<p class="ug-tips-heading">Prevention tips:</p>' +
      '<ul class="ug-tips">' + tipsRows + "</ul>" +
      '<p class="ug-fixes-heading">Fixing unreachable states:</p>' +
      '<ul class="ug-fixes">' + fixesRows + "</ul>" +
      "</div>";
  }

  function buildDownloadHtml() {
    var title = state.name || "State Machine Checklist";
    var items = buildChecklistItems();
    var checks = computeAutoChecks();
    var groups = ["States", "Events", "Transitions", "Naming conventions", "Best practices"];

    var sectionsHtml = groups.map(function (groupName) {
      var groupItems = items.filter(function (it) { return it.group === groupName; });
      if (!groupItems.length) return "";
      var rows = groupItems.map(function (it) {
        var id = "chk-" + slugify(it.key);
        var checkedAttr = state.checked[it.key] ? " checked" : "";
        return '<li class="checklist-item"><input type="checkbox" id="' + id + '" data-key="' + escapeHtml(it.key) + '"' + checkedAttr + '>' +
          '<label for="' + id + '">' + escapeHtml(it.label) + "</label></li>";
      }).join("\n");
      return '<div class="checklist-section"><h3>' + escapeHtml(groupName) + '</h3><ul class="check-list">' + rows + "</ul></div>";
    }).join("\n");

    var checksHtml = "";
    if (checks.length) {
      var checkRows = checks.map(function (c) {
        return '<li class="' + (c.ok ? "checks-pass" : "checks-warn") + '">' + (c.ok ? "&#10003; " : "&#9888; ") + escapeHtml(c.text) + "</li>";
      }).join("\n");
      checksHtml = '<div class="checklist-section"><h3>Automated checks (at time of export)</h3><ul class="check-list">' + checkRows + "</ul></div>";
    }

    var guideHtml = buildUnreachableGuideHtml();

    var storageKey = "smc_export_" + slugify(title);

    return "<!DOCTYPE html>\n" +
      '<html lang="en">\n<head>\n<meta charset="UTF-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
      "<title>" + escapeHtml(title) + " — State Machine Checklist</title>\n" +
      "<style>\n" +
      // Always the dark palette, regardless of the theme active in the editor session.
      // --bg/--text are tuned slightly darker/brighter than the live editor's
      // dark theme in style.css for stronger contrast in exported, read-only pages.
      ":root{color-scheme:dark;--bg:#0a0c10;--panel-border:#2a2e38;--text:#f5f7fa;--text-dim:#9aa0ac;--accent:#5fd3a4;--warn:#e0b85f;--danger:#e0665f;}\n" +
      "html{background:var(--bg);}\n" +
      "body{background:var(--bg);color:var(--text);font-family:SFMono-Regular,Consolas,'Liberation Mono',Menlo,Courier,monospace;line-height:1.5;max-width:760px;margin:0 auto;padding:2rem 1.25rem;}\n" +
      "h1{font-size:1.5rem;} h3{font-size:0.9rem;color:var(--text-dim);text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid var(--panel-border);padding-bottom:0.3rem;}\n" +
      ".checklist-section{margin-top:1.25rem;} ul.check-list{list-style:none;margin:0;padding:0;}\n" +
      ".checklist-item{display:flex;gap:0.5rem;align-items:flex-start;padding:0.35rem 0;font-size:0.95rem;}\n" +
      ".checklist-item input{margin-top:0.2rem;accent-color:var(--accent);}\n" +
      ".checklist-item.checked label{color:var(--text-dim);text-decoration:line-through;}\n" +
      ".checks-pass{color:var(--accent);padding:0.3rem 0;font-size:0.85rem;} .checks-warn{color:var(--warn);padding:0.3rem 0;font-size:0.85rem;}\n" +
      ".guide-intro{font-size:0.85rem;color:var(--text-dim);margin:0 0 0.75rem;}\n" +
      ".ug-diagram{display:flex;flex-wrap:wrap;align-items:center;gap:1.25rem;padding:0.75rem 0;margin-bottom:0.5rem;}\n" +
      ".ug-chain{display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;}\n" +
      ".ug-node{display:inline-flex;align-items:center;padding:0.3rem 0.7rem;border-radius:999px;font-size:0.8rem;border:1px solid var(--panel-border);}\n" +
      ".ug-node-initial{border-color:var(--accent);color:var(--accent);}\n" +
      ".ug-node-reachable{border-color:var(--accent);color:var(--text);}\n" +
      ".ug-node-unreachable{border-color:var(--danger);color:var(--danger);animation:ug-pulse 1.6s ease-in-out infinite;}\n" +
      ".ug-edge{color:var(--text-dim);font-size:0.75rem;}\n" +
      ".ug-caption{color:var(--text-dim);font-size:0.8rem;margin:0.4rem 0 0.75rem;}\n" +
      ".ug-tips-heading{font-size:0.85rem;margin:0 0 0.3rem;color:var(--text-dim);}\n" +
      ".ug-tips{margin:0;padding-left:1.1rem;font-size:0.85rem;} .ug-tips li{margin-bottom:0.3rem;}\n" +
      ".ug-fixes-heading{font-size:0.85rem;margin:0.75rem 0 0.3rem;color:var(--text-dim);}\n" +
      ".ug-fixes{margin:0;padding-left:1.1rem;font-size:0.85rem;} .ug-fixes li{margin-bottom:0.3rem;}\n" +
      "@keyframes ug-pulse{0%,100%{box-shadow:0 0 0 0 rgba(224,102,95,0.55);}50%{box-shadow:0 0 0 6px rgba(224,102,95,0);}}\n" +
      "@media (prefers-reduced-motion: reduce){.ug-node-unreachable{animation:none;}}\n" +
      "footer{margin-top:2rem;color:var(--text-dim);font-size:0.85rem;text-align:center;border-top:1px solid var(--panel-border);padding-top:1rem;}\n" +
      "</style>\n</head>\n<body>\n" +
      "<h1>" + escapeHtml(title) + "</h1>\n" +
      "<p>Exported state machine checklist. Progress on this page is saved to this browser only.</p>\n" +
      sectionsHtml + "\n" + checksHtml + "\n" + guideHtml + "\n" +
      "<footer><p>Made by Eli</p></footer>\n" +
      "<script>\n" +
      "(function(){\n" +
      'var STORAGE_KEY = "' + storageKey + '";\n' +
      "var saved = {};\n" +
      "try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || \"{}\") || {}; } catch(e) { saved = {}; }\n" +
      'document.querySelectorAll(".checklist-item input[type=checkbox]").forEach(function(cb){\n' +
      "  var key = cb.getAttribute('data-key');\n" +
      "  if (Object.prototype.hasOwnProperty.call(saved, key)) { cb.checked = !!saved[key]; }\n" +
      "  var li = cb.closest('.checklist-item');\n" +
      "  if (cb.checked) li.classList.add('checked');\n" +
      "  cb.addEventListener('change', function(){\n" +
      "    saved[key] = cb.checked;\n" +
      "    li.classList.toggle('checked', cb.checked);\n" +
      "    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch(e) {}\n" +
      "  });\n" +
      "});\n" +
      "})();\n" +
      "</script>\n" +
      "</body>\n</html>\n";
  }

  function handleDownload() {
    var html = buildDownloadHtml();
    var blob = new Blob([html], { type: "text/html" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    var filename = slugify(state.name || "state-machine-checklist") + ".html";
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatus("Downloaded " + filename);
  }

  // ---------- Init ----------

  function attachEvents() {
    els.btnThemeToggle.addEventListener("click", toggleTheme);

    els.btnAddState.addEventListener("click", addState);
    els.stateInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); addState(); }
    });

    els.btnAddEvent.addEventListener("click", addEvent);
    els.eventInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); addEvent(); }
    });

    els.btnAddTrans.addEventListener("click", addTransition);

    els.btnSave.addEventListener("click", handleSave);
    els.btnLoad.addEventListener("click", handleLoad);
    els.btnDelete.addEventListener("click", handleDelete);
    els.btnNew.addEventListener("click", handleNew);
    els.btnDownload.addEventListener("click", handleDownload);
  }

  function init() {
    loadTheme();
    loadCurrent();
    els.checklistName.value = state.name || "";
    refreshSavedSelect();
    attachEvents();
    renderAll();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
