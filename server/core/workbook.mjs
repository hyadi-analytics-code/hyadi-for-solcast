// A small .xlsx writer: typed cells, one Excel table per sheet. Text is stored as text, so it can never run as a formula.
import { deflateRawSync } from "node:zlib";

export const MAX_ROWS = 1_048_575; // Excel's limit, less the header

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = (buf) => { let c = ~0; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };

function zip(files) {
  const parts = [], directory = [];
  let position = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), packed = deflateRawSync(data), path = Buffer.from(name);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(8, 4); common.writeUInt16LE(0x21, 8); // 1 Jan 1980
    common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(path.length, 22);
    parts.push(Buffer.from("PK\x03\x04", "latin1"), common, path, packed);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(position, 10);
    directory.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), common, tail, path);
    position += 30 + path.length + packed.length;
  }
  const index = Buffer.concat(directory), count = Object.keys(files).length, end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(index.length, 12); end.writeUInt32LE(position, 16);
  return Buffer.concat([...parts, index, end]);
}

const xml = (v) => String(v).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").slice(0, 32_767).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const letter = (n) => (n >= 26 ? letter(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + (n % 26));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";

function cell(ref, v, style = 0) {
  if (v === undefined || v === null || v === "" || (typeof v === "number" && !Number.isFinite(v))) return "";
  if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
  if (typeof v === "boolean") return `<c r="${ref}" t="b"><v>${+v}</v></c>`;
  if (v instanceof Date) return `<c r="${ref}" s="1"><v>${v.getTime() / 86_400_000 + 25_569}</v></c>`;
  if (v.day) return `<c r="${ref}" s="3"><v>${Date.parse(`${v.day}T00:00:00Z`) / 86_400_000 + 25_569}</v></c>`; // a date without a time
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
}

// sheets: [{ name, columns, rows }], where rows are objects keyed by column
export function workbook(sheets) {
  const files = {}, types = [], sheetTags = [], sheetRels = [];
  sheets.forEach(({ name, columns, rows }, i) => {
    if (rows.length > MAX_ROWS) throw new Error(`${name} has ${rows.length} rows, more than an Excel sheet can hold. Use the csv format.`);
    const n = i + 1, range = `A1:${letter(columns.length - 1)}${rows.length + 1}`, hasTable = rows.length > 0;
    const body = [columns, ...rows.map((r) => columns.map((c) => r[c]))].map((values, r) => `<row r="${r + 1}">${values.map((v, c) => cell(letter(c) + (r + 1), v, r ? 0 : 2)).join("")}</row>`);
    const widths = columns.map((c, k) => {
      const longest = rows.slice(0, 200).reduce((w, r) => Math.max(w, r[c] instanceof Date || r[c]?.day ? 16 : String(r[c] ?? "").length), c.length + 3);
      return `<col min="${k + 1}" max="${k + 1}" width="${Math.min(longest + 2, 70)}" customWidth="1"/>`;
    });
    files[`xl/worksheets/sheet${n}.xml`] = `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.join("")}</cols><sheetData>${body.join("")}</sheetData>${hasTable ? '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>' : ""}</worksheet>`;
    types.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    if (hasTable) {
      files[`xl/worksheets/_rels/sheet${n}.xml.rels`] = `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/table" Target="../tables/table${n}.xml"/></Relationships>`;
      files[`xl/tables/table${n}.xml`] = `${HEAD}<table xmlns="${MAIN}" id="${n}" name="${xml(name)}" displayName="${xml(name)}" ref="${range}"><autoFilter ref="${range}"/><tableColumns count="${columns.length}">${columns.map((c, k) => `<tableColumn id="${k + 1}" name="${xml(c)}"/>`).join("")}</tableColumns><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>`;
      types.push(`<Override PartName="/xl/tables/table${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`);
    }
    sheetTags.push(`<sheet name="${xml(name)}" sheetId="${n}" r:id="rId${n}"/>`);
    sheetRels.push(`<Relationship Id="rId${n}" Type="${REL}/worksheet" Target="worksheets/sheet${n}.xml"/>`);
  });
  const styleId = sheets.length + 1;
  files["xl/workbook.xml"] = `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheetTags.join("")}</sheets></workbook>`;
  files["xl/_rels/workbook.xml.rels"] = `${HEAD}<Relationships xmlns="${PKG}/relationships">${sheetRels.join("")}<Relationship Id="rId${styleId}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`;
  files["xl/styles.xml"] = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf numFmtId="164" xfId="0" applyNumberFormat="1"/><xf fontId="1" xfId="0" applyFont="1"/><xf numFmtId="165" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  files["_rels/.rels"] = `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const contentTypes = `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${types.join("")}</Types>`;
  return zip({ "[Content_Types].xml": contentTypes, ...files });
}
