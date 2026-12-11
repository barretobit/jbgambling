const STORAGE_KEY = "jbg.roulette.v1";
const TRIGGER_MIN = 4;
const TRIGGER_MAX = 8;
const TRIGGER_DEFAULT = 5;
const ABSENCE_OFFSET = 6; // dozen/column absence fires at streak trigger + 6
const SHOW_LAST = 30;
const RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];

// ---------- Roulette rules ----------

function getColor(n) {
  if (n === 0) return "Green";
  return RED.includes(n) ? "Red" : "Black";
}

function getColumn(n) {
  if (n === 0) return null; // 0 does not belong to any column
  const mod = n % 3;
  if (mod === 1) return 1;
  if (mod === 2) return 2;
  return 3; // mod === 0
}

function getDozen(n) {
  return n === 0 ? null : Math.floor((n - 1) / 12) + 1;
}

function describe(n) {
  return {
    number: n,
    color: getColor(n),
    dozen: getDozen(n),
    column: getColumn(n),
    isEven: n === 0 ? null : n % 2 === 0,
    isHigh: n === 0 ? null : n > 18,
  };
}

function isRouletteNumber(n) {
  return Number.isInteger(n) && n >= 0 && n <= 36;
}

// ---------- Bets ----------

// A bet is a list of positions with 1 unit on each. A winning position pays `pays` to 1.
const onDozen = (d) => ({ wins: (s) => s.dozen === d, pays: 2 });
const onColumn = (c) => ({ wins: (s) => s.column === c, pays: 2 });
const onColor = (color) => ({ wins: (s) => s.color === color, pays: 1 });
const onEven = (even) => ({ wins: (s) => s.isEven === even, pays: 1 });
const onHigh = (high) => ({ wins: (s) => s.isHigh === high, pays: 1 });

const ALL_SPINS = Array.from({ length: 37 }, (_, n) => describe(n));

// Units won or lost by a bet on one spin.
function betNet(bet, spin) {
  return bet.reduce((net, pos) => net + (pos.wins(spin) ? pos.pays : -1), 0);
}

// True chance that the bet wins, and its average net per spin.
function betOdds(bet) {
  const nets = ALL_SPINS.map((s) => betNet(bet, s));
  return {
    win: nets.filter((net) => net > 0).length / ALL_SPINS.length,
    expectedNet: nets.reduce((a, b) => a + b, 0) / ALL_SPINS.length,
  };
}

const GROUPS = [
  { prop: "dozen", label: "Dozen", prefix: "D", on: onDozen },
  { prop: "column", label: "Column", prefix: "C", on: onColumn },
];

const SIGNAL_TYPES = ["Dozen streak", "Color streak", "Odd/Even streak", "High/Low streak", "Dozen absence", "Column absence"];

// ---------- Signals ----------

// All three functions below read only the first `end` spins, so the scoreboard can replay history.

// Spins since each dozen or column (1, 2, 3) last hit.
function getAbsenceStreaks(spins, prop, end = spins.length) {
  const result = { 1: 0, 2: 0, 3: 0 };
  for (const k of [1, 2, 3]) {
    let count = 0;
    for (let i = end - 1; i >= 0 && spins[i][prop] !== k; i--) count++;
    result[k] = count;
  }
  return result;
}

function getStreak(spins, prop, end = spins.length) {
  if (end === 0) return null;
  const value = spins[end - 1][prop];
  let count = 0;
  for (let i = end - 1; i >= 0 && spins[i][prop] === value; i--) count++;
  return { value, count };
}

// Each signal: { type, text, bet }.
function getSignals(spins, trigger, end = spins.length) {
  const signals = [];
  if (end === 0) return signals;
  const add = (type, text, bet) => signals.push({ type, text, bet });

  // Dozen streak
  const dozen = getStreak(spins, "dozen", end);
  if (dozen.value !== null && dozen.count >= trigger) {
    const others = [1, 2, 3].filter((d) => d !== dozen.value);
    const text = `Dozen streak ${dozen.count}x D${dozen.value} → bet ${others.map((d) => `D${d}`).join(" + ")}`;
    add("Dozen streak", text, others.map((d) => onDozen(d)));
  }

  // Color streak
  const color = getStreak(spins, "color", end);
  if (color.value !== "Green" && color.count >= trigger) {
    const opposite = color.value === "Red" ? "Black" : "Red";
    add("Color streak", `Color streak ${color.count}x ${color.value} → bet ${opposite}`, [onColor(opposite)]);
  }

  // Odd/Even streak
  const even = getStreak(spins, "isEven", end);
  if (even.value !== null && even.count >= trigger) {
    const text = `Odd/Even streak ${even.count}x ${even.value ? "Even" : "Odd"} → bet ${even.value ? "Odd" : "Even"}`;
    add("Odd/Even streak", text, [onEven(!even.value)]);
  }

  // High/Low streak
  const high = getStreak(spins, "isHigh", end);
  if (high.value !== null && high.count >= trigger) {
    const text = `High/Low streak ${high.count}x ${high.value ? "19-36" : "1-18"} → bet ${high.value ? "1-18" : "19-36"}`;
    add("High/Low streak", text, [onHigh(!high.value)]);
  }

  // Dozen and column absence
  const absenceTrigger = trigger + ABSENCE_OFFSET;
  for (const { prop, label, prefix, on } of GROUPS) {
    const gaps = getAbsenceStreaks(spins, prop, end);
    for (const k of [1, 2, 3]) {
      if (gaps[k] >= absenceTrigger) {
        add(`${label} absence`, `${label} absence ${prefix}${k} ${gaps[k]} spins → bet ${prefix}${k}`, [on(k)]);
      }
    }
  }

  return signals;
}

// ---------- Scoreboard ----------

// Replays every table at the current trigger: each signal is a 1-unit-per-position bet on the next spin.
function scoreSignals(tables, trigger) {
  const rows = new Map(SIGNAL_TYPES.map((type) => [type, { bets: 0, wins: 0, net: 0, odds: null }]));
  let expectedNet = 0;
  for (const table of tables) {
    const spins = table.numbers.map(describe);
    for (let t = 1; t < spins.length; t++) {
      for (const signal of getSignals(spins, trigger, t)) {
        const row = rows.get(signal.type);
        const net = betNet(signal.bet, spins[t]);
        const odds = betOdds(signal.bet);
        row.bets++;
        if (net > 0) row.wins++;
        row.net += net;
        row.odds = odds.win;
        expectedNet += odds.expectedNet;
      }
    }
  }
  return { rows, expectedNet };
}

// ---------- State (saved on this device) ----------

function clampTrigger(v) {
  return Number.isInteger(v) ? Math.min(TRIGGER_MAX, Math.max(TRIGGER_MIN, v)) : TRIGGER_DEFAULT;
}

function loadStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.tables) && saved.tables.length > 0) {
      const tables = saved.tables.map((t, i) => ({
        name: String(t.name || `T${i + 1}`),
        numbers: Array.isArray(t.numbers) ? t.numbers.filter(isRouletteNumber) : [],
      }));
      const active = Number.isInteger(saved.active) ? Math.min(Math.max(saved.active, 0), tables.length - 1) : 0;
      return { trigger: clampTrigger(saved.trigger), active, tables };
    }
  } catch {
    // Unreadable or blocked storage: start fresh.
  }
  return { trigger: TRIGGER_DEFAULT, active: 0, tables: [{ name: "T1", numbers: [] }] };
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Storage full or blocked (private mode): keep working in memory.
  }
}

const store = loadStore();
const activeTable = () => store.tables[store.active];

function update() {
  save();
  render();
}

// Haptics (Android Chrome; no-op elsewhere)
const buzz = (pattern) => navigator.vibrate?.(pattern);
const BUZZ_KEY = 8;
const BUZZ_ERROR = [30, 50, 30];
const BUZZ_SIGNAL = 120;

function addSpin(n) {
  activeTable().numbers.push(n);
  update();
  if (getSignals(activeTable().numbers.map(describe), store.trigger).length > 0) buzz(BUZZ_SIGNAL);
}

function undoSpin() {
  if (activeTable().numbers.pop() !== undefined) update();
}

function setTrigger(v) {
  store.trigger = clampTrigger(v);
  update();
}

function nextTableName() {
  let n = store.tables.length + 1;
  while (store.tables.some((t) => t.name === `T${n}`)) n++;
  return `T${n}`;
}

function askTableName(current) {
  const name = prompt("Table name", current);
  if (name === null) return null;
  return name.trim().slice(0, 12) || current;
}

function addTable() {
  const name = askTableName(nextTableName());
  if (name === null) return;
  store.tables.push({ name, numbers: [] });
  store.active = store.tables.length - 1;
  update();
}

function renameTable() {
  const name = askTableName(activeTable().name);
  if (name === null) return;
  activeTable().name = name;
  update();
}

function closeTable() {
  const table = activeTable();
  const spins = table.numbers.length;
  if (spins > 0 && !confirm(`Close ${table.name}? Its ${spins} spins will be deleted.`)) return;
  store.tables.splice(store.active, 1);
  if (store.tables.length === 0) store.tables.push({ name: "T1", numbers: [] });
  store.active = Math.min(store.active, store.tables.length - 1);
  update();
}

function selectTable(i) {
  store.active = i;
  update();
}

// ---------- View ----------

const $ = (id) => document.getElementById(id);
const entryBox = $("entry");
let typed = ""; // digits typed on the keypad, not yet entered

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (tag === "button") node.type = "button";
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function render() {
  const table = activeTable();
  const spins = table.numbers.map(describe);
  $("streakValue").textContent = store.trigger;
  $("promptLabel").textContent = `${table.name}>`;
  $("spinCount").textContent = spins.length;
  renderTabs();
  renderSignals(getSignals(spins, store.trigger));
  renderGaps(spins);
  renderSpins(spins);
  renderScoreboard();
}

function renderTabs() {
  const nodes = [];
  store.tables.forEach((table, i) => {
    const isActive = i === store.active;
    const tab = el("button", isActive ? "tab active" : "tab", table.name);
    const signals = getSignals(table.numbers.map(describe), store.trigger).length;
    if (signals > 0) tab.append(el("span", "badge", signals));
    if (isActive) {
      tab.title = "Tap to rename";
      tab.addEventListener("click", renameTable);
    } else {
      tab.addEventListener("click", () => selectTable(i));
    }
    nodes.push(tab);
  });

  const add = el("button", "tab tab-add", "+");
  add.setAttribute("aria-label", "Add table");
  add.addEventListener("click", addTable);
  nodes.push(add);

  // Close sits apart at the far right, so it is not mistaken for "+".
  const close = el("button", "tab tab-x", "×");
  close.setAttribute("aria-label", `Close ${activeTable().name}`);
  close.addEventListener("click", closeTable);
  nodes.push(close);
  $("tabs").replaceChildren(...nodes);
}

function renderSignals(signals) {
  const items = signals.length > 0 ? signals.map((s) => el("li", null, s.text)) : [el("li", "none", "No strong signal yet.")];
  $("signals").replaceChildren(...items);
}

function renderGaps(spins) {
  const absenceTrigger = store.trigger + ABSENCE_OFFSET;
  const cells = [];
  for (const { prop, label, prefix } of GROUPS) {
    const gaps = getAbsenceStreaks(spins, prop);
    cells.push(el("span", "label", label.toLowerCase()));
    for (const k of [1, 2, 3]) {
      cells.push(el("span", gaps[k] >= absenceTrigger ? "hot" : null, `${prefix}${k} ${gaps[k]}`));
    }
  }
  $("gaps").replaceChildren(...cells);
}

function renderSpins(spins) {
  const recent = spins.slice(-SHOW_LAST).reverse();
  const chips =
    recent.length > 0
      ? recent.map((s, i) => el("span", `n ${s.color.toLowerCase()}${i === 0 ? " last" : ""}`, s.number))
      : [el("span", "empty blink", "waiting for first spin")];
  $("spins").replaceChildren(...chips);
}

const pct = (x) => (100 * x).toFixed(1);
const signed = (x, digits = 0) => (x > 0 ? "+" : "") + x.toFixed(digits);

function renderScoreboard() {
  const { rows, expectedNet } = scoreSignals(store.tables, store.trigger);
  const cells = [el("span", "head", "signal"), ...["bets", "won%", "odds%", "net"].map((h) => el("span", "head num", h))];
  let bets = 0;
  let net = 0;
  for (const [type, row] of rows) {
    bets += row.bets;
    net += row.net;
    const fired = row.bets > 0;
    cells.push(
      el("span", null, type),
      el("span", "num", row.bets),
      el("span", "num", fired ? pct(row.wins / row.bets) : "-"),
      el("span", "num", fired ? pct(row.odds) : "-"),
      el("span", fired && row.net < 0 ? "num neg" : "num", fired ? signed(row.net) : "-"),
    );
  }
  cells.push(
    el("span", "total", "total"),
    el("span", "total num", bets),
    el("span", "total"),
    el("span", "total"),
    el("span", net < 0 ? "total num neg" : "total num", `${signed(net)}u`),
  );
  $("score").replaceChildren(...cells);
  $("scoreNote").textContent =
    `expected at true odds: ${signed(expectedNet, 1)}u · trigger ${store.trigger}\n` +
    "won% noise: about ±10 pts at 100 bets, ±3 at 1,000";
}

function flashError() {
  buzz(BUZZ_ERROR);
  entryBox.classList.add("error");
  setTimeout(() => entryBox.classList.remove("error"), 300);
}

// ---------- Input ----------

function submitEntry() {
  const value = typed;
  typed = "";
  $("entryValue").textContent = "";
  if (value === "") return;
  if (value === "-1") return undoSpin(); // Remove the last spin
  const n = Number(value);
  if (/^\d{1,2}$/.test(value) && isRouletteNumber(n)) addSpin(n);
  else flashError();
}

// key: a digit, "-", "Backspace" or "Enter".
function pressKey(key) {
  if (key === "Enter") return submitEntry();
  if (key === "Backspace") typed = typed.slice(0, -1);
  else if (typed.length < 2) typed += key;
  $("entryValue").textContent = typed;
}

$("keypad").addEventListener("click", (e) => {
  const pad = e.target.closest("[data-key]");
  if (!pad) return;
  buzz(BUZZ_KEY);
  pressKey(pad.dataset.key);
});

// Physical keyboard (desktop)
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[0-9-]$/.test(e.key) || e.key === "Backspace" || e.key === "Enter") {
    e.preventDefault();
    pressKey(e.key);
  }
});

$("undoBtn").addEventListener("click", undoSpin);
$("triggerDown").addEventListener("click", () => setTrigger(store.trigger - 1));
$("triggerUp").addEventListener("click", () => setTrigger(store.trigger + 1));

render();

// Offline support and app install (needs HTTPS or localhost)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
