// טקסט למסמך להורדה (ענת, 06.12.2026: "ביקשתי שתהפוך טקסט למסמך, שאוכל לצרף אותו").
// Word: קובץ docx אמיתי, נבנה כאן בדפדפן (zip בלי דחיסה, בלי חבילה חיצונית), מימין לשמאל.
// PDF: חלון הדפסה עם גופן עברי. "שמירה כ-PDF" שומרת קובץ שהעברית בו תקינה, מה שספריית PDF בדפדפן לא עושה בלי גופן מוטמע.

type Line = { kind: 'title' | 'head' | 'bullet' | 'text' | 'gap'; text: string }

// שורות הטקסט לפי תפקיד: כותרת (# או שורה שמסתיימת בנקודתיים), תבליט (- או •), טקסט, ושורה ריקה
function parse(title: string, body: string): Line[] {
  const out: Line[] = [{ kind: 'title', text: title.trim() || 'מסמך' }]
  for (const raw of body.replace(/\r/g, '').split('\n')) {
    const s = raw.replace(/\*\*/g, '').trim()
    if (!s) { if (out[out.length - 1].kind !== 'gap') out.push({ kind: 'gap', text: '' }); continue }
    if (/^#{1,6}\s/.test(s)) out.push({ kind: 'head', text: s.replace(/^#+\s*/, '') })
    else if (/^[-•*]\s+/.test(s)) out.push({ kind: 'bullet', text: s.replace(/^[-•*]\s+/, '') })
    else if (s.length <= 60 && /:$/.test(s)) out.push({ kind: 'head', text: s })
    else out.push({ kind: 'text', text: s })
  }
  return out
}

export const fileName = (title: string) => (title.trim() || 'מסמך').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').slice(0, 80).trim()

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function wordXml(lines: Line[]): string {
  const run = (text: string, size: number, bold: boolean) =>
    `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${bold ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:rtl/><w:lang w:bidi="he-IL"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`
  const para = (inner: string, after: number) => `<w:p><w:pPr><w:bidi/><w:spacing w:after="${after}" w:line="320" w:lineRule="auto"/></w:pPr>${inner}</w:p>`
  const body = lines.map((l) => {
    if (l.kind === 'title') return para(run(l.text, 36, true), 240)
    if (l.kind === 'head') return para(run(l.text, 26, true), 80)
    if (l.kind === 'bullet') return para(run(`• ${l.text}`, 24, false), 60)
    if (l.kind === 'gap') return para('', 0)
    return para(run(l.text, 24, false), 60)
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>`
}

// zip בשיטת אחסון (בלי דחיסה): מספיק ל-Word, ל-Google Docs ולכל מצרף מייל
const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
  return t
})()
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

function zip(files: { name: string; text: string }[]): Blob {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const data = enc.encode(f.text)
    const crc = crc32(data)
    const head = new DataView(new ArrayBuffer(30))
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true)
    head.setUint32(14, crc, true); head.setUint32(18, data.length, true); head.setUint32(22, data.length, true); head.setUint16(26, name.length, true)
    const dir = new DataView(new ArrayBuffer(46))
    dir.setUint32(0, 0x02014b50, true); dir.setUint16(4, 20, true); dir.setUint16(6, 20, true); dir.setUint16(8, 0x0800, true)
    dir.setUint32(16, crc, true); dir.setUint32(20, data.length, true); dir.setUint32(24, data.length, true); dir.setUint16(28, name.length, true); dir.setUint32(42, offset, true)
    parts.push(new Uint8Array(head.buffer), name, data)
    central.push(new Uint8Array(dir.buffer), name)
    offset += 30 + name.length + data.length
  }
  const size = central.reduce((s, p) => s + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true)
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
}

export function docxBlob(title: string, body: string): Blob {
  return zip([
    { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', text: wordXml(parse(title, body)) },
  ])
}

export function downloadDocx(title: string, body: string) {
  const url = URL.createObjectURL(docxBlob(title, body))
  const a = document.createElement('a')
  a.href = url
  a.download = `${fileName(title)}.docx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

// PDF: חלון עם המסמך מעוצב, וחלון ההדפסה נפתח לבד אחרי שהגופן נטען. מחזיר false אם הדפדפן חסם את החלון
export function printPdf(title: string, body: string): boolean {
  const w = window.open('', '_blank')
  if (!w) return false
  const html = parse(title, body).map((l) => {
    if (l.kind === 'title') return `<h1>${xml(l.text)}</h1>`
    if (l.kind === 'head') return `<h2>${xml(l.text)}</h2>`
    if (l.kind === 'bullet') return `<p class="b">• ${xml(l.text)}</p>`
    if (l.kind === 'gap') return '<div class="g"></div>'
    return `<p>${xml(l.text)}</p>`
  }).join('')
  w.document.write(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${xml(fileName(title))}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;700&display=swap">
<style>@page{size:A4;margin:22mm 20mm}body{font-family:Heebo,Arial,sans-serif;color:#111;font-size:12pt;line-height:1.6;max-width:720px;margin:24px auto;padding:0 16px}
h1{font-size:20pt;margin:0 0 14pt}h2{font-size:13pt;margin:10pt 0 3pt}p{margin:0 0 3pt}.b{padding-inline-start:10pt}.g{height:8pt}
@media print{body{margin:0;padding:0;max-width:none}}</style></head><body>${html}
<script>(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){setTimeout(function(){window.print()},250)})</script></body></html>`)
  w.document.close()
  return true
}
