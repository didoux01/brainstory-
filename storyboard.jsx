import { useState, useRef, useEffect } from "react";
import {
  Pencil, Eraser, Undo2, Trash2, Minus, Plus,
  ChevronUp, ChevronDown, Film, PenLine, PencilRuler, Clock, ArrowRight,
  Layers, Eye, EyeOff, Ghost, Upload, Download, ImageDown, Check, Lasso, Clapperboard,
} from "lucide-react";

/* ---------- palette ---------- */
const C = {
  studio: "#F2EBD9", panel: "#E6DCCA", card: "#F2EBD9", spine: "#D8CCBA",
  line: "#A89880", lineSoft: "#C4B8A4", ink: "#0D0D0D", inkDim: "#1C1814",
  inkFaint: "#3D3228", blue: "#1A6EBF", blueDeep: "#155A9E", paper: "#FBFAF6",
};

const PEN_COLORS = [
  { hex: "#1F1F1F", name: "Encre" },
  { hex: "#E03E3E", name: "Rouge" },
  { hex: "#2F6FB0", name: "Bleu" },
  { hex: "#2FA15A", name: "Vert" },
  { hex: "#F5C400", name: "Jaune" },
];
const PRESET_SIZES = [2, 4, 8, 14, 24, 40];

/* ---------- timing model ---------- */
const FPS = 24;
const SEC_PER_WORD = 0.38;
const BREATH = 0.7;
const AMBIANCES = [
  { key: "action", label: "Action / rapide", factor: 0.85, hold: 1.0 },
  { key: "normal", label: "Normal", factor: 1.0, hold: 1.5 },
  { key: "posed", label: "Posé", factor: 1.25, hold: 2.5 },
  { key: "contempl", label: "Contemplatif", factor: 1.6, hold: 4.0 },
];
const countWords = (s) => (String(s || "").trim().match(/\S+/g) || []).length;
const ambOf = (k) => AMBIANCES.find((a) => a.key === k) || AMBIANCES[1];
function estimate(frame) {
  const amb = ambOf(frame.ambiance);
  const words = countWords(frame.dialogue);
  const speech = words > 0 ? words * SEC_PER_WORD + BREATH : 0;
  const base = Math.max(amb.hold, speech);
  const seconds = base * amb.factor;
  return { words, speech, base, amb, seconds, frames: Math.round(seconds * FPS) };
}
const fmt = (s) => (Math.round(s * 10) / 10).toFixed(1);
function frameSeconds(f) {
  if (f.durationMode === "manual" && String(f.durationManual).trim()) {
    const m = parseFloat(String(f.durationManual).replace(",", "."));
    if (!isNaN(m)) return m;
  }
  return estimate(f).seconds;
}
function totalSeconds(frames) { return frames.reduce((s, f) => s + frameSeconds(f), 0); }
function tc(sec) { const m = Math.floor(sec / 60), s = Math.round(sec % 60); return `${m}:${String(s).padStart(2, "0")}`; }
function effectiveDuration(frame) {
  if (frame.durationMode === "manual" && frame.durationManual.trim()) return frame.durationManual.trim();
  return `≈ ${fmt(estimate(frame).seconds)} s`;
}

/* ---------- persistence (window.storage si dispo) ---------- */
const STORE = (typeof window !== "undefined" && window.storage) ? window.storage : null;
const pickMeta = (f) => ({ action: f.action, dialogue: f.dialogue, sound: f.sound, camera: f.camera, ambiance: f.ambiance, durationMode: f.durationMode, durationManual: f.durationManual });
const normalizeFrame = (f, i) => ({
  id: f.id ?? (Date.now() + i), action: "", dialogue: "", sound: "", camera: "",
  ambiance: "normal", durationMode: "auto", durationManual: "", imageData: null, layers: null, ...f,
});
async function storageLoad() {
  if (!STORE) return null;
  let idx;
  try { idx = await STORE.get("sb:index", false); } catch { return null; }
  if (!idx) return null;
  let parsed; try { parsed = JSON.parse(idx.value); } catch { return null; }
  const order = parsed.order || [];
  const frames = [];
  for (const id of order) {
    let meta = {}, art = {};
    try { const m = await STORE.get("sb:meta:" + id, false); if (m) meta = JSON.parse(m.value); } catch {}
    try { const a = await STORE.get("sb:art:" + id, false); if (a) art = JSON.parse(a.value); } catch {}
    frames.push(normalizeFrame({ id, ...meta, ...art }, 0));
  }
  return { project: parsed.project || "Séquence sans titre", frames };
}

/* ---------- canvas helpers (planche contact) ---------- */
function loadImg(src) {
  return new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
}
function wrapText(ctx, text, maxW, maxLines) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = []; let line = "";
  for (const w of words) {
    const t = line ? line + " " + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; if (lines.length === maxLines - 1) break; }
    else line = t;
  }
  if (line) lines.push(line);
  if (words.length && lines.length === maxLines) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(last + "…").width > maxW && last.length) last = last.slice(0, -1);
    lines[maxLines - 1] = last + "…";
  }
  return lines;
}

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@400;500;600;700&family=DM+Mono:wght@400;500;600&display=swap');
.sb-root *{box-sizing:border-box;}
.sb-root{font-family:'DM Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased;letter-spacing:.01em;}
.sb-mono{font-family:'DM Mono',ui-monospace,monospace;}
.sb-title{background:transparent;border:none;outline:none;color:${C.ink};font-family:'Bebas Neue',sans-serif;font-size:22px;font-weight:400;letter-spacing:.08em;min-width:60px;}
.sb-title:focus{color:#fff;}
.sb-card{transition:border-color .18s ease;}
.sb-card:hover{border-color:#8A7A62;}
.sb-thumb{transition:transform .18s ease,box-shadow .18s ease;cursor:pointer;}
.sb-thumb:hover{transform:translateY(-2px);box-shadow:0 10px 24px rgba(0,0,0,.45);}
.sb-thumb:hover .sb-hint{opacity:1;}
.sb-hint{opacity:0;transition:opacity .15s;}
.sb-summary{transition:background .15s,border-color .15s;cursor:pointer;text-align:left;border:none;width:100%;background:transparent;font-family:inherit;}
.sb-summary:hover{background:#E2D8C4;}
.sb-summary:hover .sb-open-hint{opacity:1;}
.sb-open-hint{opacity:0;transition:opacity .15s;}
.sb-iconbtn{transition:background .15s,color .15s;cursor:pointer;}
.sb-iconbtn:hover{background:#D8CCBA;color:${C.ink};}
.sb-iconbtn:disabled{opacity:.3;cursor:not-allowed;}
.sb-iconbtn:disabled:hover{background:transparent;}
.sb-add{transition:background .15s,transform .08s;cursor:pointer;}
.sb-add:hover{background:#6FD3E8;}
.sb-add:active{transform:translateY(1px);}
.sb-tool{transition:background .14s,color .14s;cursor:pointer;}
.sb-tool:hover{background:#2A2D38;}
.sb-swatch{transition:transform .12s;cursor:pointer;}
.sb-swatch:hover{transform:scale(1.14);}
.sb-bigarea{width:100%;background:${C.studio};border:1px solid ${C.line};border-radius:8px;color:${C.ink};font-family:'DM Sans',sans-serif;font-size:14px;line-height:1.55;padding:11px 12px;outline:none;resize:vertical;}
.sb-bigarea:focus{border-color:${C.blue};}
.sb-bigarea::placeholder{color:#9A9080;}
.sb-biginput{width:100%;background:${C.studio};border:1px solid ${C.line};border-radius:8px;color:${C.ink};font-family:'DM Sans',sans-serif;font-size:14px;padding:10px 12px;outline:none;}
.sb-biginput:focus{border-color:${C.blue};}
.sb-chip{transition:all .14s;cursor:pointer;}
.sb-chip:hover{border-color:#8A7A62;}
.sb-seg{transition:all .14s;cursor:pointer;}
.sb-layer{transition:background .14s,border-color .14s;cursor:pointer;}
.sb-layer:hover{background:#262934;}
.sb-range{-webkit-appearance:none;appearance:none;width:100%;height:4px;border-radius:3px;background:#D8D6D0;outline:none;cursor:pointer;}
.sb-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:13px;height:13px;border-radius:50%;background:${C.blue};border:2px solid ${C.panel};cursor:pointer;}
.sb-range::-moz-range-thumb{width:13px;height:13px;border-radius:50%;background:${C.blue};border:none;cursor:pointer;}
.sb-overlay{animation:sbfade .2s ease;}
@keyframes sbfade{from{opacity:0}to{opacity:1}}
.sb-pop{animation:sbpop .22s cubic-bezier(.2,.8,.2,1);}
@keyframes sbpop{from{opacity:0;transform:scale(.985)}to{opacity:1;transform:scale(1)}}
.sb-scroll::-webkit-scrollbar{width:11px;}
.sb-scroll::-webkit-scrollbar-thumb{background:#2E313C;border-radius:8px;border:3px solid #F2EBD9;}
.sb-scroll::-webkit-scrollbar-track{background:transparent;}
@media (prefers-reduced-motion:reduce){.sb-root *{animation:none!important;transition:none!important;}}
`;

let _id = 100;
const newFrame = () => ({
  id: ++_id, action: "", dialogue: "", sound: "", camera: "",
  ambiance: "normal", durationMode: "auto", durationManual: "", imageData: null, layers: null,
});

/* ============================================================ */
export default function StoryboardApp() {
  const [project, setProject] = useState("Séquence sans titre");
  const [frames, setFrames] = useState([newFrame(), newFrame(), newFrame()]);
  const [drawId, setDrawId] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [saveState, setSaveState] = useState("idle"); // idle | saving | saved
  const [busy, setBusy] = useState(false);
  const [anim, setAnim] = useState(null); // null | string (statut)

  const framesRef = useRef(frames); framesRef.current = frames;
  const projectRef = useRef(project); projectRef.current = project;
  const fileRef = useRef(null);
  const saveTimer = useRef(null);
  const dirtyMeta = useRef(new Set());
  const dirtyIndex = useRef(false);

  /* load saved project */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = await storageLoad();
      if (loaded && !cancelled && loaded.frames.length) {
        loaded.frames.forEach((f) => { _id = Math.max(_id, f.id || 0); });
        setFrames(loaded.frames); setProject(loaded.project); setSaveState("saved");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const scheduleSave = () => {
    if (!STORE) return;
    setSaveState("saving");
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        const tasks = [];
        if (dirtyIndex.current) {
          tasks.push(STORE.set("sb:index", JSON.stringify({ project: projectRef.current, order: framesRef.current.map((f) => f.id) }), false));
          dirtyIndex.current = false;
        }
        for (const id of dirtyMeta.current) {
          const f = framesRef.current.find((x) => x.id === id);
          if (f) tasks.push(STORE.set("sb:meta:" + id, JSON.stringify(pickMeta(f)), false));
        }
        dirtyMeta.current.clear();
        await Promise.all(tasks);
        setSaveState("saved");
      } catch { setSaveState("idle"); }
    }, 700);
  };
  const persistArt = async (f) => {
    if (!STORE) return;
    setSaveState("saving");
    try {
      await STORE.set("sb:art:" + f.id, JSON.stringify({ imageData: f.imageData, layers: f.layers }), false);
      await STORE.set("sb:index", JSON.stringify({ project: projectRef.current, order: framesRef.current.map((x) => x.id) }), false);
      setSaveState("saved");
    } catch { setSaveState("idle"); }
  };

  const findIdx = (id) => frames.findIndex((f) => f.id === id);
  const drawIdx = findIdx(drawId);
  const drawFrame = drawIdx >= 0 ? frames[drawIdx] : null;
  const detailIdx = findIdx(detailId);
  const detailFrame = detailIdx >= 0 ? frames[detailIdx] : null;

  const update = (id, field, val) => {
    setFrames((fs) => fs.map((f) => (f.id === id ? { ...f, [field]: val } : f)));
    dirtyMeta.current.add(id); scheduleSave();
  };
  const setProjectName = (v) => { setProject(v); dirtyIndex.current = true; scheduleSave(); };
  const addFrame = () => { setFrames((fs) => [...fs, newFrame()]); dirtyIndex.current = true; scheduleSave(); };
  const removeFrame = (id) => {
    setFrames((fs) => fs.filter((f) => f.id !== id));
    if (STORE) { try { STORE.delete("sb:meta:" + id, false); STORE.delete("sb:art:" + id, false); } catch {} }
    dirtyIndex.current = true; scheduleSave();
  };
  const move = (id, dir) => {
    setFrames((fs) => { const i = fs.findIndex((f) => f.id === id); const j = i + dir; if (j < 0 || j >= fs.length) return fs; const c = [...fs]; [c[i], c[j]] = [c[j], c[i]]; return c; });
    dirtyIndex.current = true; scheduleSave();
  };
  const saveDrawing = (id, payload) => {
    setFrames((fs) => fs.map((f) => (f.id === id ? { ...f, layers: payload.layers, imageData: payload.imageData } : f)));
    setDrawId(null);
    const base = framesRef.current.find((x) => x.id === id) || {};
    persistArt({ ...base, id, layers: payload.layers, imageData: payload.imageData });
  };

  /* ---- export / import ---- */
  const exportJSON = () => {
    const data = { app: "storyboard", version: 1, project, frames };
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = (project || "storyboard").replace(/\s+/g, "_") + ".json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };
  const importJSON = (e) => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const d = JSON.parse(r.result);
        if (Array.isArray(d.frames)) {
          const fr = d.frames.map(normalizeFrame);
          fr.forEach((f) => { _id = Math.max(_id, f.id || 0); });
          setFrames(fr); setProject(d.project || "Séquence importée");
          dirtyIndex.current = true; fr.forEach((f) => dirtyMeta.current.add(f.id));
          if (STORE) fr.forEach((f) => { try { STORE.set("sb:art:" + f.id, JSON.stringify({ imageData: f.imageData, layers: f.layers }), false); } catch {} });
          scheduleSave();
        }
      } catch {}
      e.target.value = "";
    };
    r.readAsText(file);
  };
  const exportSheet = async () => {
    setBusy(true);
    try {
      const Wd = 1320, pad = 36, shotW = 66, thumbW = 360, thumbH = Math.round(thumbW * 9 / 16);
      const gap = 22, headerH = 132, rowH = thumbH + 16;
      const imgs = await Promise.all(frames.map((f) => (f.imageData ? loadImg(f.imageData) : Promise.resolve(null))));
      const totalH = headerH + frames.length * (rowH + gap) + pad;
      const cv = document.createElement("canvas"); cv.width = Wd; cv.height = totalH;
      const ctx = cv.getContext("2d");
      const SANS = '"Helvetica Neue", Arial, sans-serif', MONO = '"Courier New", monospace';
      ctx.fillStyle = "#FBFAF6"; ctx.fillRect(0, 0, Wd, totalH);
      ctx.fillStyle = "#16171D"; ctx.fillRect(0, 0, Wd, 6);
      // header
      ctx.fillStyle = "#16171D"; ctx.font = "700 30px " + SANS; ctx.textBaseline = "alphabetic";
      ctx.fillText(project || "Storyboard", pad, 64);
      ctx.fillStyle = "#6B7180"; ctx.font = "500 15px " + MONO;
      const exportAnimatic = async () => {
    if (typeof MediaRecorder === "undefined") { setAnim("Vidéo non supportée par ce navigateur"); setTimeout(() => setAnim(null), 3000); return; }
    if (!frames.length) return;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const VW = 1280, IMGH = 720, SUBH = 168, VH = IMGH + SUBH;
    const cv = document.createElement("canvas"); cv.width = VW; cv.height = VH;
    const ctx = cv.getContext("2d");
    const SANS = '"Helvetica Neue", Arial, sans-serif', MONO = '"Courier New", monospace';

    setAnim("Préparation…");
    const imgs = await Promise.all(frames.map((f) => (f.imageData ? loadImg(f.imageData) : Promise.resolve(null))));

    // choix du format
    const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
    const mime = types.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || "";
    const ext = mime.indexOf("mp4") >= 0 ? "mp4" : "webm";

    const drawPanel = (i) => {
      const f = frames[i];
      ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, VW, IMGH);
      if (imgs[i]) {
        // contain
        const iw = imgs[i].width, ih = imgs[i].height;
        const s = Math.min(VW / iw, IMGH / ih);
        const w = iw * s, h = ih * s, ox = (VW - w) / 2, oy = (IMGH - h) / 2;
        ctx.drawImage(imgs[i], ox, oy, w, h);
      }
      // numéro de plan
      ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.font = "700 22px " + MONO; ctx.textAlign = "left";
      ctx.fillText("PLAN " + String(i + 1).padStart(3, "0"), 22, 38);
      // bande sous-titres
      ctx.fillStyle = "#0D0D0D"; ctx.fillRect(0, IMGH, VW, SUBH);
      const dlg = (f.dialogue || "").trim();
      if (dlg) {
        ctx.fillStyle = "#FFFFFF"; ctx.font = "500 30px " + SANS; ctx.textAlign = "center";
        const lines = wrapText(ctx, dlg, VW - 160, 3);
        const lh = 38, startY = IMGH + SUBH / 2 - ((lines.length - 1) * lh) / 2 + 10;
        lines.forEach((l, k) => ctx.fillText(l, VW / 2, startY + k * lh));
      }
      ctx.textAlign = "left";
    };

    try {
      const stream = cv.captureStream(12);
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2500000 } : undefined);
      const chunks = [];
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
      const stopped = new Promise((res) => { rec.onstop = res; });
      rec.start(200);
      drawPanel(0); await sleep(120);
      for (let i = 0; i < frames.length; i++) {
        setAnim(`Rendu ${i + 1}/${frames.length}`);
        drawPanel(i);
        await sleep(Math.max(400, Math.round(frameSeconds(frames[i]) * 1000)));
      }
      rec.stop();
      await stopped;
      const blob = new Blob(chunks, { type: mime || "video/webm" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = (project || "storyboard").replace(/\s+/g, "_") + "_animatic." + ext; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setAnim("Terminé ✓"); setTimeout(() => setAnim(null), 2500);
    } catch (err) {
      setAnim("Échec du rendu"); setTimeout(() => setAnim(null), 3000);
    }
  };

  const totS = totalSeconds(frames);
      ctx.fillText(`${frames.length} PLANS  ·  DUREE TOTALE ${tc(totS)} (~${Math.round(totS)} s)  ·  ${new Date().toLocaleDateString("fr-FR")}`, pad, 92);
      ctx.strokeStyle = "#D9D3C6"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pad, headerH - 18); ctx.lineTo(Wd - pad, headerH - 18); ctx.stroke();
      // rows
      let y = headerH;
      frames.forEach((f, i) => {
        ctx.fillStyle = "#39A9C4"; ctx.font = "700 22px " + MONO;
        ctx.fillText(String(i + 1).padStart(3, "0"), pad, y + 26);
        const tx = pad + shotW, ty = y;
        ctx.fillStyle = "#FFFFFF"; ctx.fillRect(tx, ty, thumbW, thumbH);
        if (imgs[i]) ctx.drawImage(imgs[i], tx, ty, thumbW, thumbH);
        ctx.strokeStyle = "#CFC9BC"; ctx.lineWidth = 1; ctx.strokeRect(tx + 0.5, ty + 0.5, thumbW, thumbH);
        const cx = tx + thumbW + 26, cw = Wd - cx - pad;
        let ly = y + 6;
        const field = (label, val, lines) => {
          ctx.fillStyle = "#9A8F78"; ctx.font = "700 10px " + MONO; ctx.fillText(label.toUpperCase(), cx, ly + 9);
          ctx.fillStyle = val ? "#1F2128" : "#B8B1A2"; ctx.font = "400 14px " + SANS;
          const ls = wrapText(ctx, val || "—", cw, lines);
          ls.forEach((l, k) => ctx.fillText(l, cx, ly + 26 + k * 19));
          ly += 18 + Math.max(1, ls.length) * 19 + 6;
        };
        field("Action", f.action, 2);
        field("Dialogue", f.dialogue, 1);
        field("Son", f.sound, 1);
        ctx.fillStyle = "#9A8F78"; ctx.font = "700 10px " + MONO; ctx.fillText("CAMERA", cx, ly + 9);
        ctx.fillStyle = f.camera ? "#1F2128" : "#B8B1A2"; ctx.font = "400 14px " + SANS;
        ctx.fillText(wrapText(ctx, f.camera || "—", cw - 150, 1)[0], cx, ly + 26);
        ctx.fillStyle = "#39A9C4"; ctx.font = "700 14px " + MONO; ctx.textAlign = "right";
        ctx.fillText(effectiveDuration(f), Wd - pad, ly + 26); ctx.textAlign = "left";
        y += rowH + gap;
      });
      const url = cv.toDataURL("image/png");
      const a = document.createElement("a"); a.href = url; a.download = (project || "storyboard").replace(/\s+/g, "_") + "_planche.png"; a.click();
    } finally { setBusy(false); }
  };

  const exportAnimatic = async () => {
    if (typeof MediaRecorder === "undefined") { setAnim("Vidéo non supportée par ce navigateur"); setTimeout(() => setAnim(null), 3000); return; }
    if (!frames.length) return;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const VW = 1280, IMGH = 720, SUBH = 168, VH = IMGH + SUBH;
    const cv = document.createElement("canvas"); cv.width = VW; cv.height = VH;
    const ctx = cv.getContext("2d");
    const SANS = '"Helvetica Neue", Arial, sans-serif', MONO = '"Courier New", monospace';

    setAnim("Préparation…");
    const imgs = await Promise.all(frames.map((f) => (f.imageData ? loadImg(f.imageData) : Promise.resolve(null))));

    // choix du format
    const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
    const mime = types.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || "";
    const ext = mime.indexOf("mp4") >= 0 ? "mp4" : "webm";

    const drawPanel = (i) => {
      const f = frames[i];
      ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, VW, IMGH);
      if (imgs[i]) {
        // contain
        const iw = imgs[i].width, ih = imgs[i].height;
        const s = Math.min(VW / iw, IMGH / ih);
        const w = iw * s, h = ih * s, ox = (VW - w) / 2, oy = (IMGH - h) / 2;
        ctx.drawImage(imgs[i], ox, oy, w, h);
      }
      // numéro de plan
      ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.font = "700 22px " + MONO; ctx.textAlign = "left";
      ctx.fillText("PLAN " + String(i + 1).padStart(3, "0"), 22, 38);
      // bande sous-titres
      ctx.fillStyle = "#0D0D0D"; ctx.fillRect(0, IMGH, VW, SUBH);
      const dlg = (f.dialogue || "").trim();
      if (dlg) {
        ctx.fillStyle = "#FFFFFF"; ctx.font = "500 30px " + SANS; ctx.textAlign = "center";
        const lines = wrapText(ctx, dlg, VW - 160, 3);
        const lh = 38, startY = IMGH + SUBH / 2 - ((lines.length - 1) * lh) / 2 + 10;
        lines.forEach((l, k) => ctx.fillText(l, VW / 2, startY + k * lh));
      }
      ctx.textAlign = "left";
    };

    try {
      const stream = cv.captureStream(12);
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2500000 } : undefined);
      const chunks = [];
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
      const stopped = new Promise((res) => { rec.onstop = res; });
      rec.start(200);
      drawPanel(0); await sleep(120);
      for (let i = 0; i < frames.length; i++) {
        setAnim(`Rendu ${i + 1}/${frames.length}`);
        drawPanel(i);
        await sleep(Math.max(400, Math.round(frameSeconds(frames[i]) * 1000)));
      }
      rec.stop();
      await stopped;
      const blob = new Blob(chunks, { type: mime || "video/webm" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = (project || "storyboard").replace(/\s+/g, "_") + "_animatic." + ext; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setAnim("Terminé ✓"); setTimeout(() => setAnim(null), 2500);
    } catch (err) {
      setAnim("Échec du rendu"); setTimeout(() => setAnim(null), 3000);
    }
  };

  const totS = totalSeconds(frames);

  return (
    <div className="sb-root" style={{ background: C.studio, color: C.ink, minHeight: "100vh", width: "100%" }}>
      <style>{CSS}</style>
      <input ref={fileRef} type="file" accept="application/json" onChange={importJSON} style={{ display: "none" }} />

      <header style={{ position: "sticky", top: 0, zIndex: 10, display: "flex", alignItems: "center", gap: 14, padding: "12px 20px", background: C.panel, borderBottom: `1px solid ${C.line}`, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <BrainStoryLogo color={C.ink} scale={0.72} />
        </div>
        <div style={{ width: 1, height: 18, background: C.line }} />
        <input className="sb-title" value={project} onChange={(e) => setProjectName(e.target.value)} aria-label="Nom de la séquence" />
        <div style={{ flex: 1 }} />

        {anim && (
          <span className="sb-mono" style={{ fontSize: 11, color: C.blue, fontWeight: 600 }}>{anim}</span>
        )}
        {STORE && !anim && (
          <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: saveState === "saved" ? "#5BB98C" : C.inkFaint }}>
            {saveState === "saved" && <Check size={13} />}
            {saveState === "saving" ? "Enregistrement…" : saveState === "saved" ? "Enregistré" : ""}
          </span>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
          <IconBtn title="Importer un projet (.json)" onClick={() => fileRef.current && fileRef.current.click()}><Upload size={16} /></IconBtn>
          <IconBtn title="Exporter le projet (.json)" onClick={exportJSON}><Download size={16} /></IconBtn>
          <IconBtn title="Exporter la planche contact (.png)" onClick={exportSheet} disabled={busy || frames.length === 0}><ImageDown size={16} /></IconBtn>
          <IconBtn title="Exporter l'animatic (vidéo avec timing + dialogues)" onClick={exportAnimatic} disabled={anim !== null || frames.length === 0}><Clapperboard size={16} /></IconBtn>
        </div>
        <div style={{ width: 1, height: 18, background: C.line }} />
        <span className="sb-mono" style={{ fontSize: 11, color: C.inkFaint, letterSpacing: 1 }}>
          {frames.length} PLAN{frames.length > 1 ? "S" : ""} · ≈ {tc(totS)}
        </span>
        <button className="sb-add" onClick={addFrame}
          style={{ display: "flex", alignItems: "center", gap: 6, background: C.blue, color: "#FFFFFF", border: "none", padding: "8px 16px", borderRadius: 7, fontSize: 16, fontFamily: "'Bebas Neue', sans-serif", letterSpacing: 2 }}>
          <Plus size={15} strokeWidth={2.5} /> Ajouter un plan
        </button>
      </header>

      <main style={{ maxWidth: 940, margin: "0 auto", padding: "24px 22px 80px" }}>
        {frames.length === 0 ? (
          <Empty onAdd={addFrame} />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {frames.map((f, i) => (
              <FrameCard key={f.id} frame={f} shot={i + 1} isFirst={i === 0} isLast={i === frames.length - 1}
                onDraw={() => setDrawId(f.id)} onDetail={() => setDetailId(f.id)}
                onDelete={() => removeFrame(f.id)} onMove={(d) => move(f.id, d)} />
            ))}
            {/* crédit logo en bas, suit les plans */}
            <div style={{ display: "flex", justifyContent: "flex-end", paddingTop: 18, paddingRight: 8, paddingBottom: 8, opacity: 0.9 }}>
              <BrainStoryLogo color="#B8A882" scale={0.9} />
            </div>
          </div>
        )}
      </main>

      {drawFrame && (
        <DrawingEditor frame={drawFrame} shot={drawIdx + 1}
          prevImage={drawIdx > 0 ? frames[drawIdx - 1].imageData : null}
          nextImage={drawIdx < frames.length - 1 ? frames[drawIdx + 1].imageData : null}
          onDone={(payload) => saveDrawing(drawFrame.id, payload)} />
      )}
      {detailFrame && (
        <DetailEditor frame={detailFrame} shot={detailIdx + 1}
          onChange={(field, v) => update(detailFrame.id, field, v)}
          onClose={() => setDetailId(null)}
          onDraw={() => { setDetailId(null); setDrawId(detailFrame.id); }} />
      )}
    </div>
  );
}

/* ============================================================ */
function Empty({ onAdd }) {
  return (
    <div style={{ border: `1px dashed ${C.line}`, borderRadius: 12, padding: "56px 24px", textAlign: "center", color: C.inkDim }}>
      <PenLine size={26} color={C.inkFaint} style={{ marginBottom: 12 }} />
      <p style={{ margin: "0 0 4px", fontSize: 15, color: C.ink, fontWeight: 600 }}>Aucun plan pour l’instant</p>
      <p style={{ margin: "0 0 18px", fontSize: 13 }}>Ajoute ton premier plan pour commencer à blocker la séquence.</p>
      <button className="sb-add" onClick={onAdd}
        style={{ background: C.blue, color: "#FFFFFF", border: "none", padding: "9px 15px", borderRadius: 7, fontSize: 13, fontWeight: 600, fontFamily: "inherit" }}>
        Ajouter un plan
      </button>
    </div>
  );
}

/* ============================================================ */
function FrameCard({ frame, shot, isFirst, isLast, onDraw, onDetail, onDelete, onMove }) {
  const num = String(shot).padStart(3, "0");
  return (
    <div className="sb-card" style={{ display: "flex", background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, overflow: "hidden" }}>
      <div style={{ width: 58, flexShrink: 0, background: C.spine, borderRight: `1px solid ${C.line}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", padding: "12px 0" }}>
        <Peg />
        <div style={{ textAlign: "center" }}>
          <div className="sb-mono" style={{ fontSize: 7.5, letterSpacing: 3, color: C.inkFaint }}>PLAN</div>
          <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 26, fontWeight: 400, color: C.blue, lineHeight: 1, letterSpacing: 2 }}>{num}</div>
        </div>
        <Peg />
      </div>

      <div style={{ flexShrink: 0, padding: 14 }}>
        <div className="sb-thumb" onClick={onDraw} role="button" tabIndex={0}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onDraw()}
          style={{ width: 232, aspectRatio: "16 / 9", background: C.paper, borderRadius: 5, border: `1px solid ${C.line}`, position: "relative", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
          {frame.imageData ? (
            <img src={frame.imageData} alt={`Plan ${num}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            <div style={{ textAlign: "center", color: "#AAAAAA" }}><PenLine size={18} style={{ marginBottom: 4 }} /><div style={{ fontSize: 11 }}>Cliquer pour dessiner</div></div>
          )}
          <div className="sb-hint" style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: "4px 7px", fontSize: 10, color: "#fff", background: "linear-gradient(transparent,rgba(0,0,0,.6))", textAlign: "right", fontWeight: 600 }}>
            {frame.imageData ? "Modifier le dessin" : "Dessiner"}
          </div>
        </div>
      </div>

      <button className="sb-summary" onClick={onDetail}
        style={{ flex: 1, minWidth: 0, padding: "14px 14px 14px 6px", display: "flex", flexDirection: "column", gap: 9, position: "relative", borderRadius: 8 }}>
        <span className="sb-open-hint" style={{ position: "absolute", top: 10, right: 10, display: "flex", alignItems: "center", gap: 4, fontSize: 10.5, color: C.blue, fontWeight: 600 }}>
          Ouvrir la fiche <ArrowRight size={12} />
        </span>
        <SummaryField label="Action" value={frame.action} clamp={2} />
        <div style={{ display: "flex", gap: 18 }}>
          <SummaryField label="Dialogue" value={frame.dialogue} clamp={1} flex />
          <SummaryField label="Son" value={frame.sound} clamp={1} flex />
        </div>
        <div style={{ display: "flex", gap: 18, alignItems: "flex-end" }}>
          <SummaryField label="Caméra" value={frame.camera} clamp={1} flex />
          <div style={{ width: 130 }}>
            <Caption>Durée</Caption>
            <div className="sb-mono" style={{ fontSize: 13, color: C.blue, marginTop: 2, fontWeight: 600 }}>{effectiveDuration(frame)}</div>
          </div>
        </div>
      </button>

      <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", gap: 2, padding: 8, borderLeft: `1px solid ${C.lineSoft}` }}>
        <IconBtn title="Monter" onClick={() => onMove(-1)} disabled={isFirst}><ChevronUp size={16} /></IconBtn>
        <IconBtn title="Descendre" onClick={() => onMove(1)} disabled={isLast}><ChevronDown size={16} /></IconBtn>
        <div style={{ flex: 1 }} />
        <IconBtn title="Supprimer le plan" onClick={onDelete} danger><Trash2 size={15} /></IconBtn>
      </div>
    </div>
  );
}

function Peg() { return <div style={{ width: 9, height: 9, borderRadius: "50%", background: C.studio, boxShadow: `inset 0 0 0 1px ${C.line}` }} />; }
function Caption({ children }) { return <span className="sb-mono" style={{ fontSize: 9.5, letterSpacing: 1.5, color: C.inkFaint, textTransform: "uppercase" }}>{children}</span>; }
function SummaryField({ label, value, clamp = 1, flex }) {
  const has = value && value.trim();
  return (
    <div style={{ flex: flex ? 1 : undefined, minWidth: 0 }}>
      <Caption>{label}</Caption>
      <div style={{ marginTop: 2, fontSize: 13, lineHeight: 1.45, color: has ? C.ink : "#BBBBBB", display: "-webkit-box", WebkitLineClamp: clamp, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{has ? value : "—"}</div>
    </div>
  );
}
function IconBtn({ children, title, onClick, disabled, danger }) {
  return (
    <button className="sb-iconbtn" title={title} onClick={onClick} disabled={disabled}
      style={{ width: 30, height: 30, display: "grid", placeItems: "center", background: "transparent", border: "none", borderRadius: 6, color: danger ? "#C46" : C.inkDim }}>{children}</button>
  );
}

/* ============================================================ */
function DetailEditor({ frame, shot, onChange, onClose, onDraw }) {
  const num = String(shot).padStart(3, "0");
  const est = estimate(frame);
  const manual = frame.durationMode === "manual";
  useEffect(() => {
    const h = (e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  const Label = ({ children }) => (<div className="sb-mono" style={{ fontSize: 10, letterSpacing: 1.5, color: "#FFFFFF", textTransform: "uppercase", marginBottom: 7 }}>{children}</div>);
  return (
    <div className="sb-overlay" style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(10,11,15,.72)", backdropFilter: "blur(4px)", display: "flex", flexDirection: "column" }}>
      <div className="sb-pop" style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 22px", borderBottom: `1px solid ${C.line}`, background: C.panel }}>
        <PencilRuler size={16} color={C.blue} />
        <span className="sb-mono" style={{ fontSize: 13, fontWeight: 600, color: C.blue, letterSpacing: 1 }}>PLAN {num}</span>
        <span style={{ fontSize: 12, color: "#FFFFFF" }}>Fiche du plan · Esc pour revenir</span>
        <div style={{ flex: 1 }} />
        <button className="sb-add" onClick={onClose} style={{ background: C.blue, color: "#FFFFFF", border: "none", padding: "8px 18px", borderRadius: 7, fontSize: 17, fontFamily: "'Bebas Neue', sans-serif", letterSpacing: 2 }}>Terminé</button>
      </div>
      <div className="sb-pop sb-scroll" style={{ flex: 1, overflow: "auto", padding: 24 }}>
        <div style={{ maxWidth: 1000, margin: "0 auto", display: "flex", flexWrap: "wrap", gap: 22, alignItems: "flex-start" }}>
          <div style={{ flex: "1 1 420px", minWidth: 300, display: "flex", flexDirection: "column", gap: 20 }}>
            <div onClick={onDraw} className="sb-thumb"
              style={{ width: "100%", aspectRatio: "16 / 9", background: C.paper, borderRadius: 8, border: `1px solid ${C.line}`, overflow: "hidden", position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
              {frame.imageData ? (<img src={frame.imageData} alt={`Plan ${num}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />)
                : (<div style={{ textAlign: "center", color: "#AAAAAA" }}><PenLine size={20} style={{ marginBottom: 5 }} /><div style={{ fontSize: 12 }}>Cliquer pour dessiner</div></div>)}
              <div className="sb-hint" style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: "5px 9px", fontSize: 11, color: "#fff", background: "linear-gradient(transparent,rgba(0,0,0,.6))", textAlign: "right", fontWeight: 600 }}>
                {frame.imageData ? "Modifier le dessin" : "Dessiner"}
              </div>
            </div>
            <div><Label>Action</Label><textarea className="sb-bigarea" style={{ minHeight: 120 }} value={frame.action} onChange={(e) => onChange("action", e.target.value)} placeholder="Décris ce qui se passe : mise en scène, mouvement des personnages, déroulé de l’action…" /></div>
            <div><Label>Caméra</Label><input className="sb-biginput" value={frame.camera} onChange={(e) => onChange("camera", e.target.value)} placeholder="Cadre et mouvement : plan large, gros plan, travelling, zoom, fixe…" /></div>
          </div>
          <div style={{ flex: "1 1 420px", minWidth: 300, display: "flex", flexDirection: "column", gap: 20 }}>
            <div><Label>Dialogue — répliques des personnages</Label><textarea className="sb-bigarea" style={{ minHeight: 100 }} value={frame.dialogue} onChange={(e) => onChange("dialogue", e.target.value)} placeholder="Les paroles prononcées dans le plan. C’est ce texte qui nourrit l’estimation de durée." /></div>
            <div><Label>Son — bruitage, musique, ambiance</Label><textarea className="sb-bigarea" style={{ minHeight: 80 }} value={frame.sound} onChange={(e) => onChange("sound", e.target.value)} placeholder="Effets, musique, son d’ambiance, silences…" /></div>
            <div><Label>Rythme du plan</Label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {AMBIANCES.map((a) => { const sel = frame.ambiance === a.key; return (
                  <button key={a.key} className="sb-chip" onClick={() => onChange("ambiance", a.key)}
                    style={{ padding: "8px 15px", borderRadius: 6, fontSize: 13, fontFamily: "inherit", cursor: "pointer", border: `2px solid ${sel ? C.blue : C.ink}`, background: sel ? C.blue : C.ink, color: sel ? "#FFFFFF" : "#FFFFFF", fontWeight: 600, letterSpacing: ".03em" }}>{a.label}</button>); })}
              </div>
            </div>
            <div style={{ background: C.studio, border: `1px solid ${C.line}`, borderRadius: 10, padding: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 12 }}>
                <Clock size={14} color={C.blue} />
                <span className="sb-mono" style={{ fontSize: 10, letterSpacing: 1.5, color: C.ink, textTransform: "uppercase" }}>Durée estimée</span>
                <div style={{ flex: 1 }} />
                <Segmented value={frame.durationMode} onChange={(v) => onChange("durationMode", v)} />
              </div>
              {!manual ? (
                <>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
                    <span className="sb-mono" style={{ fontSize: 34, fontWeight: 600, color: C.ink, lineHeight: 1 }}>{fmt(est.seconds)}</span>
                    <span style={{ fontSize: 15, color: C.inkDim }}>secondes</span>
                    <span className="sb-mono" style={{ fontSize: 12, color: C.ink, marginLeft: "auto" }}>{est.frames} i @ {FPS} i/s</span>
                  </div>
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.lineSoft}`, fontSize: 12, color: C.inkDim, lineHeight: 1.7 }}>
                    {est.words > 0 ? <div>Parole : {est.words} mot{est.words > 1 ? "s" : ""} ≈ {fmt(est.speech)} s (débit + respiration)</div> : <div>Aucun dialogue — durée fondée sur la tenue du plan</div>}
                    <div>Tenue « {est.amb.label} » : minimum {fmt(est.amb.hold)} s · facteur ×{est.amb.factor}</div>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <input className="sb-biginput sb-mono" style={{ maxWidth: 160 }} value={frame.durationManual} onChange={(e) => onChange("durationManual", e.target.value)} placeholder="ex. 3.5 s / 84 i" />
                  </div>
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.lineSoft}`, display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: C.inkDim }}>
                    Estimation auto : <span className="sb-mono" style={{ color: C.ink }}>{fmt(est.seconds)} s</span>
                    <button onClick={() => onChange("durationManual", `${fmt(est.seconds)} s`)} style={{ marginLeft: "auto", background: "transparent", border: `1px solid ${C.line}`, color: C.blue, borderRadius: 6, padding: "5px 10px", fontSize: 11.5, cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}>Utiliser l’estimation</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Segmented({ value, onChange }) {
  const opts = [["auto", "Auto"], ["manual", "Manuel"]];
  return (
    <div style={{ display: "flex", background: C.panel, border: `1px solid ${C.line}`, borderRadius: 7, padding: 2, gap: 2 }}>
      {opts.map(([k, lbl]) => { const sel = value === k; return (
        <button key={k} className="sb-seg" onClick={() => onChange(k)} style={{ padding: "4px 11px", borderRadius: 5, border: "none", fontSize: 11.5, fontWeight: 600, fontFamily: "inherit", cursor: "pointer", background: sel ? C.blue : "transparent", color: sel ? "#FFFFFF" : C.inkDim }}>{lbl}</button>); })}
    </div>
  );
}

/* ============================================================ */
const NLAYERS = 3;
const defaultLayers = () => [
  { name: "Calque 1", opacity: 1, visible: true },
  { name: "Calque 2", opacity: 1, visible: true },
  { name: "Calque 3", opacity: 1, visible: true },
];

function DrawingEditor({ frame, shot, prevImage, nextImage, onDone }) {
  const canvasRefs = useRef([]);
  const ctxRefs = useRef([]);
  const lassoRef = useRef(null);   // canvas overlay preview lasso
  const inputRef = useRef(null);
  const drawing = useRef(false);
  const lassoPoints = useRef([]);  // points du tracé lasso en cours
  const perLayer = useRef([[], [], []]);
  const order = useRef([]);

  const [layers, setLayers] = useState(() => {
    if (frame.layers && frame.layers.length)
      return frame.layers.slice(0, NLAYERS).map((L, i) => ({ name: L.name || `Calque ${i + 1}`, opacity: L.opacity ?? 1, visible: L.visible ?? true }));
    return defaultLayers();
  });
  const [active, setActive] = useState(() => (frame.layers && frame.layers.length ? Math.min(frame.layers.length, NLAYERS) - 1 : NLAYERS - 1));
  const [tool, setTool] = useState("pen");
  const [color, setColor] = useState(PEN_COLORS[0].hex);
  const [sizeIdx, setSizeIdx] = useState(2);
  const [canUndo, setCanUndo] = useState(false);
  const [onion, setOnion] = useState(false);

  const size = PRESET_SIZES[sizeIdx];
  const num = String(shot).padStart(3, "0");
  const W = 1280, H = 720;
  const hasNeighbor = !!prevImage || !!nextImage;

  useEffect(() => {
    for (let i = 0; i < NLAYERS; i++) {
      const cv = canvasRefs.current[i];
      cv.width = W; cv.height = H;
      const ctx = cv.getContext("2d");
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctxRefs.current[i] = ctx;
      perLayer.current[i] = [ctx.getImageData(0, 0, W, H)];
    }
    const seedFrom = (i, src) => { const img = new Image(); img.onload = () => { ctxRefs.current[i].drawImage(img, 0, 0, W, H); perLayer.current[i] = [ctxRefs.current[i].getImageData(0, 0, W, H)]; }; img.src = src; };
    if (frame.layers && frame.layers.length) { frame.layers.slice(0, NLAYERS).forEach((L, i) => { if (L.data) seedFrom(i, L.data); }); }
    else if (frame.imageData) { seedFrom(0, frame.imageData); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pushHistory = (idx) => {
    perLayer.current[idx].push(ctxRefs.current[idx].getImageData(0, 0, W, H));
    if (perLayer.current[idx].length > 50) perLayer.current[idx].splice(1, 1);
    order.current.push(idx);
    if (order.current.length > 150) order.current.shift();
    setCanUndo(order.current.length > 0);
  };
  const restore = (idx, data) => { const ctx = ctxRefs.current[idx]; ctx.clearRect(0, 0, W, H); ctx.putImageData(data, 0, 0); };
  const undo = () => {
    if (order.current.length === 0) return;
    const idx = order.current.pop(); const h = perLayer.current[idx];
    if (h.length > 1) h.pop();
    restore(idx, h[h.length - 1]); setCanUndo(order.current.length > 0);
  };
  const clearLayer = () => { ctxRefs.current[active].clearRect(0, 0, W, H); pushHistory(active); };

  const done = () => {
    const saved = layers.map((L, i) => ({ name: L.name, opacity: L.opacity, visible: L.visible, data: canvasRefs.current[i].toDataURL() }));
    const tmp = document.createElement("canvas"); tmp.width = W; tmp.height = H;
    const tctx = tmp.getContext("2d");
    layers.forEach((L, i) => { if (L.visible) { tctx.globalAlpha = L.opacity; tctx.drawImage(canvasRefs.current[i], 0, 0); } });
    tctx.globalAlpha = 1;
    onDone({ layers: saved, imageData: tmp.toDataURL("image/png") });
  };

  const exportJPEG = () => {
    const tmp = document.createElement("canvas"); tmp.width = W; tmp.height = H;
    const tctx = tmp.getContext("2d");
    // fond blanc pour le JPEG (pas de transparence)
    tctx.fillStyle = "#FFFFFF"; tctx.fillRect(0, 0, W, H);
    layers.forEach((L, i) => { if (L.visible) { tctx.globalAlpha = L.opacity; tctx.drawImage(canvasRefs.current[i], 0, 0); } });
    tctx.globalAlpha = 1;
    const url = tmp.toDataURL("image/jpeg", 0.92);
    const a = document.createElement("a");
    a.href = url; a.download = `plan_${String(shot).padStart(3,"0")}.jpg`; a.click();
  };

  const undoRef = useRef(undo); undoRef.current = undo;
  const doneRef = useRef(done); doneRef.current = done;
  useEffect(() => {
    const h = (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) { e.preventDefault(); undoRef.current(); }
      else if (e.key === "Escape") { e.preventDefault(); doneRef.current(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const getPos = (e) => { const r = inputRef.current.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }; };
  const styleStroke = () => {
    const ctx = ctxRefs.current[active]; ctx.lineWidth = size;
    if (tool === "eraser") { ctx.globalCompositeOperation = "destination-out"; ctx.strokeStyle = "rgba(0,0,0,1)"; }
    else { ctx.globalCompositeOperation = "source-over"; ctx.strokeStyle = color; }
  };

  /* ---- lasso helpers ---- */
  const drawLassoPreview = (pts) => {
    const lc = lassoRef.current; if (!lc) return;
    const lctx = lc.getContext("2d");
    lctx.clearRect(0, 0, W, H);
    if (pts.length < 2) return;
    lctx.beginPath(); lctx.moveTo(pts[0].x, pts[0].y);
    pts.forEach(p => lctx.lineTo(p.x, p.y));
    lctx.closePath();
    lctx.strokeStyle = "rgba(30,110,191,.85)"; lctx.lineWidth = 2;
    lctx.setLineDash([6, 4]); lctx.stroke(); lctx.setLineDash([]);
    lctx.fillStyle = "rgba(30,110,191,.12)"; lctx.fill();
  };
  const commitLasso = (pts) => {
    const lc = lassoRef.current; if (lc) { const lctx = lc.getContext("2d"); lctx.clearRect(0, 0, W, H); }
    if (pts.length < 3) return;
    const ctx = ctxRefs.current[active];
    ctx.globalCompositeOperation = "source-over";
    ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    pts.forEach(p => ctx.lineTo(p.x, p.y));
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
    pushHistory(active);
  };

  const down = (e) => {
    e.preventDefault(); if (!ctxRefs.current[active]) return;
    drawing.current = true;
    try { inputRef.current.setPointerCapture(e.pointerId); } catch {}
    const { x, y } = getPos(e);
    if (tool === "lasso") {
      lassoPoints.current = [{ x, y }];
      drawLassoPreview(lassoPoints.current);
    } else {
      const ctx = ctxRefs.current[active];
      styleStroke(); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.05, y + 0.05); ctx.stroke();
    }
  };
  const moveP = (e) => {
    if (!drawing.current) return;
    const { x, y } = getPos(e);
    if (tool === "lasso") {
      lassoPoints.current.push({ x, y });
      drawLassoPreview(lassoPoints.current);
    } else {
      const ctx = ctxRefs.current[active]; ctx.lineTo(x, y); ctx.stroke();
    }
  };
  const up = (e) => {
    if (!drawing.current) return; drawing.current = false;
    try { inputRef.current.releasePointerCapture(e.pointerId); } catch {}
    if (tool === "lasso") { commitLasso(lassoPoints.current); lassoPoints.current = []; }
    else { pushHistory(active); }
  };

  const setLayer = (i, patch) => setLayers((ls) => ls.map((L, idx) => (idx === i ? { ...L, ...patch } : L)));
  const panelOrder = [...Array(NLAYERS).keys()].reverse();

  return (
    <div className="sb-overlay" style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(10,11,15,.72)", backdropFilter: "blur(4px)", display: "flex", flexDirection: "column" }}>
      <div className="sb-pop" style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 22px", borderBottom: `1px solid ${C.line}`, background: C.panel }}>
        <Pencil size={15} color={C.blue} />
        <span className="sb-mono" style={{ fontSize: 13, fontWeight: 600, color: C.blue, letterSpacing: 1 }}>PLAN {num}</span>
        <span style={{ fontSize: 12, color: C.inkFaint }}>Dessin sur <span style={{ color: C.ink, fontWeight: 600 }}>{layers[active].name}</span> · Ctrl/⌘+Z · Esc</span>
        <div style={{ flex: 1 }} />
        <button onClick={exportJPEG}
          style={{ display: "flex", alignItems: "center", gap: 6, background: "transparent", color: C.inkDim, border: `1px solid ${C.line}`, padding: "7px 14px", borderRadius: 7, fontSize: 17, fontFamily: "'Bebas Neue', sans-serif", letterSpacing: 2, cursor: "pointer" }}>
          <ImageDown size={15} /> Export JPEG
        </button>
        <button className="sb-add" onClick={done} style={{ background: C.blue, color: "#FFFFFF", border: "none", padding: "8px 18px", borderRadius: 7, fontSize: 17, fontFamily: "'Bebas Neue', sans-serif", letterSpacing: 2 }}>Terminé</button>
      </div>

      <div className="sb-pop" style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <div className="sb-scroll" style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, overflow: "auto" }}>
          <div style={{ width: "min(960px, 100%)", aspectRatio: "16 / 9", background: C.paper, borderRadius: 6, boxShadow: "0 24px 70px rgba(0,0,0,.55)", position: "relative", overflow: "hidden" }}>
            {onion && prevImage && (<img src={prevImage} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0.34, pointerEvents: "none", mixBlendMode: "multiply" }} />)}
            {onion && nextImage && (<img src={nextImage} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0.24, pointerEvents: "none", mixBlendMode: "multiply" }} />)}
            {layers.map((L, i) => (
              <canvas key={i} ref={(el) => (canvasRefs.current[i] = el)}
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", opacity: L.visible ? L.opacity : 0 }} />
            ))}
            {onion && (
              <>
                {prevImage && <span style={{ position: "absolute", top: 8, left: 10, fontSize: 11, fontWeight: 700, color: "#E03E3E", fontFamily: "monospace", pointerEvents: "none" }}>−1</span>}
                {nextImage && <span style={{ position: "absolute", top: 8, right: 10, fontSize: 11, fontWeight: 700, color: "#2F6FB0", fontFamily: "monospace", pointerEvents: "none" }}>+1</span>}
              </>
            )}
            <canvas ref={lassoRef} width={W} height={H}
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />
            <div ref={inputRef} onPointerDown={down} onPointerMove={moveP} onPointerUp={up} onPointerLeave={up}
              style={{ position: "absolute", inset: 0, touchAction: "none", cursor: tool === "lasso" ? "crosshair" : "crosshair" }} />
          </div>
        </div>

        <div className="sb-scroll" style={{ width: 168, flexShrink: 0, borderLeft: `1px solid ${C.line}`, background: C.panel, padding: 10, overflow: "auto" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 9 }}>
            <Layers size={13} color={C.blue} />
            <span className="sb-mono" style={{ fontSize: 9.5, letterSpacing: 1.5, color: C.inkFaint, textTransform: "uppercase" }}>Calques</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {panelOrder.map((i) => {
              const L = layers[i]; const sel = active === i;
              return (
                <div key={i} className="sb-layer" onClick={() => setActive(i)}
                  style={{ border: `1px solid ${sel ? C.blue : C.line}`, background: sel ? "rgba(94,200,224,.10)" : C.studio, borderRadius: 7, padding: "7px 8px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <button onClick={(e) => { e.stopPropagation(); setLayer(i, { visible: !L.visible }); }} title={L.visible ? "Masquer" : "Afficher"} className="sb-iconbtn"
                      style={{ width: 20, height: 20, display: "grid", placeItems: "center", background: "transparent", border: "none", borderRadius: 4, color: L.visible ? C.inkDim : C.inkFaint, cursor: "pointer", flexShrink: 0 }}>
                      {L.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>
                    <span style={{ fontSize: 12, fontWeight: sel ? 600 : 500, color: sel ? C.ink : C.inkDim, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{L.name}</span>
                    {sel && <span style={{ fontSize: 8, fontWeight: 700, color: C.blue, flexShrink: 0 }}>&#9679;</span>}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 6 }}>
                    <input className="sb-range" type="range" min={0} max={100} value={Math.round(L.opacity * 100)}
                      onClick={(e) => e.stopPropagation()} onChange={(e) => setLayer(i, { opacity: Number(e.target.value) / 100 })} aria-label={`Opacité ${L.name}`} />
                    <span className="sb-mono" style={{ fontSize: 9.5, color: C.inkFaint, width: 26, textAlign: "right", flexShrink: 0 }}>{Math.round(L.opacity * 100)}%</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "center", padding: "0 16px 22px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, background: C.panel, border: `1px solid ${C.line}`, borderRadius: 12, padding: 7, boxShadow: "0 10px 30px rgba(0,0,0,.4)" }}>
          <Tool active={tool === "pen"} title="Stylo" onClick={() => setTool("pen")}><Pencil size={17} /></Tool>
          <Tool active={tool === "eraser"} title="Gomme" onClick={() => setTool("eraser")}><Eraser size={17} /></Tool>
          <Tool active={tool === "lasso"} title="Lasso — remplissage de forme" onClick={() => setTool("lasso")}><Lasso size={17} /></Tool>
          <Sep />
          {PEN_COLORS.map((c) => { const sel = tool === "pen" && color === c.hex; return (
            <button key={c.hex} className="sb-swatch" title={c.name} onClick={() => { setColor(c.hex); setTool("pen"); }}
              style={{ width: 26, height: 26, borderRadius: "50%", background: c.hex, border: "2px solid " + (c.hex === "#1F1F1F" ? "#444" : "rgba(255,255,255,.15)"), boxShadow: sel ? `0 0 0 2px ${C.panel}, 0 0 0 4px ${C.blue}` : "none" }} aria-label={c.name} />); })}
          <Sep />
          <Tool title="Pinceau plus fin" onClick={() => setSizeIdx((i) => Math.max(0, i - 1))} disabled={sizeIdx === 0}><Minus size={16} /></Tool>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 44 }}>
            <div style={{ width: 30, height: 24, display: "grid", placeItems: "center" }}>
              <div style={{ width: Math.min(24, 4 + size / 2), height: Math.min(24, 4 + size / 2), borderRadius: "50%", background: tool === "eraser" ? C.inkDim : color }} />
            </div>
            <span className="sb-mono" style={{ fontSize: 9.5, color: C.inkFaint }}>{size}px</span>
          </div>
          <Tool title="Pinceau plus épais" onClick={() => setSizeIdx((i) => Math.min(PRESET_SIZES.length - 1, i + 1))} disabled={sizeIdx === PRESET_SIZES.length - 1}><Plus size={16} /></Tool>
          <Sep />
          <Tool active={onion} title={hasNeighbor ? "Pelure d’oignon (plans voisins)" : "Aucun plan voisin"} onClick={() => setOnion((v) => !v)} disabled={!hasNeighbor}><Ghost size={17} /></Tool>
          <Tool title="Annuler (Ctrl/⌘+Z)" onClick={undo} disabled={!canUndo}><Undo2 size={17} /></Tool>
          <Tool title="Effacer le calque actif (annulable)" onClick={clearLayer} danger><Trash2 size={16} /></Tool>
        </div>
      </div>
    </div>
  );
}


/* ============================================================ */
function BrainStoryLogo({ color = "#0D0D0D", scale = 1 }) {
  return (
    <svg
      viewBox="0 0 180 54"
      width={180 * scale} height={54 * scale}
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: "block", overflow: "visible" }}
    >
      {/* BRAIN - lettres épaisses grafik, légèrement inclinées */}
      <text
        x="2" y="36"
        fontFamily="'Bebas Neue', sans-serif"
        fontSize="40"
        fontWeight="400"
        letterSpacing="3"
        fill={color}
        transform="skewX(-4)"
        style={{ paintOrder: "stroke fill" }}
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
      >BRAIN</text>
      {/* story - plus petit, aligné à droite, léger espacement */}
      <text
        x="178" y="51"
        fontFamily="'Bebas Neue', sans-serif"
        fontSize="15"
        fontWeight="400"
        letterSpacing="6"
        fill={color}
        textAnchor="end"
        opacity="0.85"
      >STORY</text>
      {/* trait décoratif sous BRAIN */}
      <line x1="2" y1="39" x2="128" y2="39" stroke={color} strokeWidth="2.2" opacity="0.35" />
    </svg>
  );
}

function Tool({ children, active, title, onClick, disabled, danger }) {
  return (
    <button className="sb-tool sb-iconbtn" title={title} onClick={onClick} disabled={disabled}
      style={{ width: 38, height: 38, display: "grid", placeItems: "center", borderRadius: 9, border: "none", background: active ? "rgba(94,200,224,.16)" : "transparent", color: active ? C.blue : danger ? "#D65A66" : C.inkDim }}>{children}</button>
  );
}
function Sep() { return <div style={{ width: 1, height: 24, background: C.line, margin: "0 3px" }} />; }
