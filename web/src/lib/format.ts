/** Number and text formatting. Everything shown on the site passes through these helpers. */
import type { Interval } from "../data/types";

const nf = new Intl.NumberFormat("en-US");

/** Integer with thousands separators, "1,940". */
export function int(n: number): string {
  if (!Number.isFinite(n)) return n === Infinity ? "more than a billion" : "n/a";
  return nf.format(Math.round(n));
}

/** Number with fixed decimals and separators. */
export function num(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return "n/a";
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

/** Decimals that keep a small percentage readable: 14.4%, 0.18%, 0.012%. */
function pctDigits(p: number, base: number): number {
  const a = Math.abs(p * 100);
  if (a === 0 || a >= 10) return base;
  if (a >= 1) return base;
  if (a >= 0.1) return Math.max(base, 2);
  return Math.max(base, 3);
}

/** A fraction as a percentage, "14.4%". */
export function pct(p: number, digits = 1): string {
  if (!Number.isFinite(p)) return "n/a";
  if (p === 0) return "0%";
  if (p === 1) return "100%";
  const d = pctDigits(p, digits);
  return `${(p * 100).toFixed(d)}%`;
}

/** A whole-number percentage for counts like precision, "90%". */
export function pct0(p: number): string {
  if (!Number.isFinite(p)) return "n/a";
  return `${Math.round(p * 100)}%`;
}

/** "9.7 to 20.8%" for an interval's bounds. */
export function pctRange(lo: number, hi: number, digits = 1): string {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return "n/a";
  const d = Math.max(pctDigits(lo, digits), pctDigits(hi, digits));
  const f = (x: number) => (x === 0 ? "0" : x === 1 ? "100" : (x * 100).toFixed(d));
  return `${f(lo)} to ${f(hi)}%`;
}

/** "14.4% (9.7 to 20.8%)". */
export function interval(i: Interval, digits = 1): string {
  return `${pct(i.rate, digits)} (${pctRange(i.ciLow, i.ciHigh, digits)})`;
}

/** Label for an interval method, "Wilson", "Clopper-Pearson". */
export function methodLabel(method: string): string {
  const m = method.toLowerCase();
  if (m.includes("clopper")) return "Clopper-Pearson";
  if (m.includes("wilson")) return "Wilson";
  if (m.includes("boot")) return "bootstrap";
  return method;
}

/** Hours, "1,940 h", "61.2 h", "0.39 h", "14 min". */
export function hours(h: number): string {
  if (!Number.isFinite(h)) return "n/a";
  if (h >= 100) return `${int(h)} h`;
  if (h >= 10) return `${num(h, 1)} h`;
  if (h >= 1) return `${num(h, 2)} h`;
  const min = h * 60;
  if (min >= 1) return `${num(min, min >= 10 ? 0 : 1)} min`;
  return `${num(h * 3600, 0)} s`;
}

/** Seconds, "89.8 s" or "2 min 14 s". */
export function seconds(s: number): string {
  if (!Number.isFinite(s)) return "n/a";
  if (s < 120) return `${num(s, 1)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s - m * 60)} s`;
}

/** Kappa with two decimals, "0.71", or "n/a" when undefined. */
export function kappa(k: number): string {
  return Number.isFinite(k) ? k.toFixed(2) : "n/a";
}

/** A p-value, "0.038", "1.2e-7", "< 1e-12". */
export function pValue(p: number): string {
  if (!Number.isFinite(p)) return "n/a";
  if (p >= 0.995) return "1";
  if (p >= 0.001) return p.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  if (p < 1e-12) return "below 1e-12";
  const [m, e] = p.toExponential(1).split("e");
  return `${m}e${Number(e)}`;
}

/** Number with a unit for a planted-defect size, "5 cm", "1.5x", "30 frames". */
export function sizeWithUnit(size: number, unit: string): string {
  if (unit === "m") {
    if (size < 1) return `${+(size * 100).toFixed(1)} cm`;
    return `${+size.toFixed(2)} m`;
  }
  if (unit === "x" || unit === "×") return `${+size.toFixed(2)}x`;
  if (unit === "frames") return `${size} ${size === 1 ? "frame" : "frames"}`;
  return `${+size.toFixed(3)} ${unit}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "18 Dec 2026", or "18 Dec 2026, 17:32 UTC" when the value has a time. */
export function date(iso: string, withTime = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const hasTime = /T\d\d:\d\d/.test(iso);
  if (!withTime || !hasTime) return day;
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${day}, ${hh}:${mm} UTC`;
}

/** Plural helper, "1 episode", "22 episodes". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${int(n)} ${n === 1 ? one : many}`;
}

/** "22 of 153". */
export function ofN(k: number, n: number): string {
  return `${int(k)} of ${int(n)}`;
}

/** First letter upper case. */
export function capital(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
