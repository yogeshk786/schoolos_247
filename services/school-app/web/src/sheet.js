/*
 * Opens the file an office gets out of its ERP and gives back its sheets as rows of plain text.
 * "Excel" from an ERP is one of several things: a real .xlsx, a CSV, or a web page or XML saved with the ending .xls.
 * What the file is, is told from what is inside it, not from its name.
 */
import readXlsxFile from "read-excel-file/browser";

const MOST = 1_900_000; // the server takes 2 MB

const day = (d) => (Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10));
function words(v) {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return day(v);
  // 4500.300000000001 is how a computer keeps 4500.3
  if (typeof v === "number") return String(Number.isInteger(v) ? v : Number(v.toPrecision(12)));
  return String(v).replace(/[\u00a0\s]+/g, " ").trim();
}
/* Text in every cell, without the empty cells and rows at the end. */
function tidy(rows) {
  const out = rows.map((r) => { const cells = r.map(words); while (cells.length && !cells.at(-1)) cells.pop(); return cells; });
  while (out.length && !out.at(-1).length) out.pop();
  return out;
}

/* A CSV: quotes may hold commas, quotes and new lines. The separator is whichever is used most at the top. */
export function readCsv(text) {
  const top = text.slice(0, 5000);
  const sep = ["\t", ";", ","].reduce((a, b) => (top.split(b).length > top.split(a).length ? b : a), ",");
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/* A web page saved as .xls. Every row of every table, in order; a cell that is wide or tall leaves its place empty next to and below it. */
function readHtml(text) {
  const page = new DOMParser().parseFromString(text, "text/html");
  const rows = [];
  for (const table of page.querySelectorAll("table")) {
    if (table.querySelector("table")) continue; // only there to lay out the page
    const held = []; // how many more rows each column is taken by a tall cell above
    for (const tr of table.rows) {
      const row = [];
      for (const td of tr.cells) {
        while (held[row.length] > 0) { held[row.length]--; row.push(""); }
        for (let i = 0; i < Math.min(td.colSpan || 1, 200); i++) { held[row.length] = Math.max(0, Math.min(td.rowSpan || 1, 200) - 1); row.push(i ? "" : td.textContent); }
      }
      for (let i = row.length; i < held.length; i++) if (held[i] > 0) { held[i]--; row[i] = ""; }
      rows.push(Array.from(row, (c) => c ?? ""));
    }
  }
  return rows;
}

/* The XML that Excel 2003 wrote, which some ERPs still give. */
function readXml(text) {
  const page = new DOMParser().parseFromString(text, "text/xml");
  const own = (el, name) => el.getAttribute(`ss:${name}`) || "";
  return [...page.getElementsByTagName("Worksheet")].map((sheet, n) => ({
    name: own(sheet, "Name") || `Sheet ${n + 1}`,
    rows: [...sheet.getElementsByTagName("Row")].map((r) => {
      const row = [];
      for (const c of r.getElementsByTagName("Cell")) {
        const at = Number(own(c, "Index"));
        while (at && row.length < Math.min(at - 1, 200)) row.push("");
        const data = c.getElementsByTagName("Data")[0];
        const value = data?.textContent || "";
        row.push(data && own(data, "Type") === "DateTime" ? value.slice(0, 10) : value);
        for (let i = 0; i < Math.min(Number(own(c, "MergeAcross")) || 0, 200); i++) row.push("");
      }
      return row;
    }),
  }));
}

function textOf(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/* Returns [{ name, table }], leaving out empty sheets. */
export async function readFile(file) {
  if (file.size > 15_000_000) throw new Error("This file is larger than 15 MB. Save it class by class and upload each one.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const starts = (...codes) => codes.every((c, i) => bytes[i] === c);
  let sheets;
  if (starts(0x50, 0x4b)) {
    try { sheets = (await readXlsxFile(file)).map((s) => ({ name: s.sheet, rows: s.data })); } catch { throw new Error("This file could not be opened. If it has a password, remove the password in Excel, save it, and try again."); }
  } else if (starts(0xd0, 0xcf, 0x11, 0xe0)) {
    throw new Error("This is an older Excel file (.xls), or one with a password. Open it in Excel, choose File, then Save As, then Excel Workbook (.xlsx), and upload the new file.");
  } else if (starts(0x25, 0x50, 0x44, 0x46)) {
    throw new Error("This is a PDF. In your ERP, choose Excel or CSV when you download the report.");
  } else {
    const text = textOf(bytes).replace(/^\uFEFF/, "");
    if (text.includes("\u0000")) throw new Error("This is not an Excel or CSV file.");
    if (/^\s*<\?xml[\s\S]{0,600}<(\w+:)?Workbook/i.test(text)) sheets = readXml(text);
    else if (/^\s*</.test(text)) sheets = [{ name: "", rows: readHtml(text) }];
    else sheets = [{ name: "", rows: readCsv(text) }];
  }
  const full = sheets.map((s) => ({ name: s.name, table: tidy(s.rows) })).filter((s) => s.table.length);
  if (!full.length) throw new Error("We found no rows in this file.");
  return full;
}

/* The server refuses more than this in one go. Said here in words the office can act on. */
export function checkSize(table) {
  if (new Blob([JSON.stringify(table)]).size > MOST) throw new Error("This file is too large to read in one go. Save it class by class and upload each one.");
}

/* Gives the browser a small file to keep. */
export function saveCsv(name, rows) {
  const cell = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((r) => r.map((v) => cell(String(v))).join(",")).join("\r\n")], { type: "text/csv" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
