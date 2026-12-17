// Inklet — мини-Paint в браузере. Эксперимент на Canvas.
// Холст всегда непрозрачный белый: ластик просто рисует белым,
// поэтому экспорт PNG всегда совпадает с тем, что видно на экране.

"use strict";

const byId = (id) => document.getElementById(id);

const canvas = byId("canvas");
const ctx = canvas.getContext("2d");
const canvasHint = byId("canvasHint");
const brushBtn = byId("brushBtn");
const eraserBtn = byId("eraserBtn");
const sizeSlider = byId("sizeSlider");
const sizeValue = byId("sizeValue");
const customLabel = byId("customLabel");
const customInput = byId("customColor");
const undoBtn = byId("undoBtn");
const clearBtn = byId("clearBtn");
const saveBtn = byId("saveBtn");
const statusLine = byId("statusLine");
const presetButtons = Array.from(document.querySelectorAll(".color-dot[data-color]"));
const PRESETS = ["#1B1726", "#5A4BFF", "#FF6B4A", "#FFC145", "#2EC4B6"];

// Логический размер холста. Реальный буфер умножаем на плотность экрана,
// чтобы линии были чёткими на retina. Больше 2 не берём — бережём память.
const LOGICAL_W = 1280;
const LOGICAL_H = 800;
const dpr = Math.min(window.devicePixelRatio || 1, 2);
canvas.width = LOGICAL_W * dpr;
canvas.height = LOGICAL_H * dpr;
ctx.scale(dpr, dpr); // дальше рисуем в логических координатах 1280×800

const MAX_SNAPSHOTS = 20;

const state = {
  tool: "brush",
  size: 12,
  color: "#5A4BFF",
  drawing: false,
  points: [],      // последние точки текущего штриха
  snapshots: [],   // снимки холста до каждого штриха (для отмены)
  restoring: false,
};

/* ---------- Тост ---------- */
let toastTimer = null;
function showToast(text) {
  const toast = byId("toast");
  toast.textContent = text;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1800);
}

/* ---------- Холст ---------- */

function fillWhite() {
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
}

// Перевод координат указателя в логические координаты холста
function toLogical(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (LOGICAL_W / rect.width),
    y: (e.clientY - rect.top) * (LOGICAL_H / rect.height),
  };
}

function applyStrokeStyle() {
  ctx.lineWidth = state.size;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const color = state.tool === "eraser" ? "#FFFFFF" : state.color;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
}

function drawDot(p) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, state.size / 2, 0, Math.PI * 2);
  ctx.fill();
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// Гладкий штрих: квадратичная кривая через середины отрезков.
// Так углы между сегментами скругляются и линия не «ломается».
function extendStroke(p) {
  const pts = state.points;
  pts.push(p);
  const n = pts.length;
  if (n < 3) {
    ctx.beginPath();
    ctx.moveTo(pts[n - 2].x, pts[n - 2].y);
    ctx.lineTo(pts[n - 1].x, pts[n - 1].y);
    ctx.stroke();
    return;
  }
  const p0 = pts[n - 3], p1 = pts[n - 2], p2 = pts[n - 1];
  const m1 = midpoint(p0, p1);
  const m2 = midpoint(p1, p2);
  ctx.beginPath();
  ctx.moveTo(m1.x, m1.y);
  ctx.quadraticCurveTo(p1.x, p1.y, m2.x, m2.y);
  ctx.stroke();
  if (pts.length > 3) pts.splice(0, pts.length - 3); // старые точки не нужны
}

function endStroke() {
  if (!state.drawing) return;
  // дорисовываем «хвост» от последней середины до последней точки
  const pts = state.points;
  const last = pts[pts.length - 1];
  const start = pts.length >= 2 ? midpoint(pts[pts.length - 2], last) : last;
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  state.drawing = false;
  state.points = [];
}

canvas.addEventListener("pointerdown", (e) => {
  if (state.restoring) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  e.preventDefault();
  canvas.setPointerCapture(e.pointerId); // движения ловим даже за краем холста
  pushSnapshot();
  applyStrokeStyle();
  state.drawing = true;
  state.points = [];
  const p = toLogical(e);
  state.points.push(p);
  drawDot(p); // одиночный клик оставляет точку
  canvasHint.hidden = true;
});

canvas.addEventListener("pointermove", (e) => {
  if (!state.drawing) return;
  extendStroke(toLogical(e));
});

canvas.addEventListener("pointerup", endStroke);
canvas.addEventListener("pointercancel", endStroke);
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

/* ---------- Отмена ---------- */

function pushSnapshot() {
  // Храним снимки как PNG-строки: ImageData на retina занял бы сотни мегабайт
  state.snapshots.push(canvas.toDataURL("image/png"));
  if (state.snapshots.length > MAX_SNAPSHOTS) state.snapshots.shift();
  undoBtn.disabled = false;
}

function undo() {
  if (state.restoring || state.snapshots.length === 0) return;
  const dataUrl = state.snapshots.pop();
  state.restoring = true;
  const img = new Image();
  img.onload = () => {
    ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
    ctx.drawImage(img, 0, 0, LOGICAL_W, LOGICAL_H);
    state.restoring = false;
    undoBtn.disabled = state.snapshots.length === 0;
  };
  img.onerror = () => { state.restoring = false; };
  img.src = dataUrl;
}

/* ---------- Инструменты ---------- */

function updateStatus() {
  if (state.tool === "brush") {
    statusLine.textContent = "Кисть · " + state.size + " px · " + state.color;
  } else {
    statusLine.textContent = "Ластик · " + state.size + " px";
  }
}

function setTool(tool) {
  state.tool = tool;
  brushBtn.setAttribute("aria-pressed", String(tool === "brush"));
  eraserBtn.setAttribute("aria-pressed", String(tool === "eraser"));
  updateStatus();
}

function setSize(size) {
  state.size = Math.max(1, Math.min(64, size));
  sizeSlider.value = state.size;
  sizeValue.textContent = state.size + " px";
  updateStatus();
}

function setColor(hex) {
  state.color = hex.toUpperCase();
  presetButtons.forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.color === state.color));
  });
  const isCustom = !PRESETS.includes(state.color);
  customLabel.classList.toggle("active", isCustom);
  if (isCustom) {
    customInput.value = state.color;
    customLabel.style.background = state.color;
  }
  updateStatus();
}

brushBtn.addEventListener("click", () => setTool("brush"));
eraserBtn.addEventListener("click", () => setTool("eraser"));
sizeSlider.addEventListener("input", () => setSize(Number(sizeSlider.value)));
presetButtons.forEach((btn) => {
  btn.addEventListener("click", () => setColor(btn.dataset.color));
});
customInput.addEventListener("input", () => setColor(customInput.value));

undoBtn.addEventListener("click", undo);

clearBtn.addEventListener("click", () => {
  pushSnapshot(); // очистку тоже можно отменить
  fillWhite();
  showToast("Холст очищен");
});

saveBtn.addEventListener("click", () => {
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = "inklet.png";
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast("Готово — PNG сохранён");
});

/* ---------- Горячие клавиши ---------- */
document.addEventListener("keydown", (e) => {
  const target = e.target;
  if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === "KeyZ") {
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return; // браузерные сочетания не трогаем
  // e.code не зависит от раскладки: B и E работают и в русской раскладке
  if (e.code === "KeyB") setTool("brush");
  else if (e.code === "KeyE") setTool("eraser");
  else if (e.code === "BracketLeft") setSize(state.size - 2);
  else if (e.code === "BracketRight") setSize(state.size + 2);
});

/* ---------- Старт ---------- */
fillWhite();
setTool("brush");
setSize(12);
setColor("#5A4BFF");