// קובץ מצורף לשיחה: תמונה, PDF או טקסט. התמונה מוקטנת בדפדפן לפני השליחה,
// כי צילום נייד עובר את מגבלת 5MB של Claude, וזו הסיבה שקריאת תמונה נכשלה (06.12.2026)
export interface Attachment {
  name: string
  kind: 'image' | 'pdf' | 'text'
  mime: string
  data: string // base64 בלי הקידומת, או הטקסט עצמו בקובץ טקסט
  preview?: string // כתובת תצוגה מקדימה לתמונה
}

const MAX_SIDE = 1800
const MAX_PDF = 9 * 1024 * 1024
const TEXT = /\.(txt|eml|md|csv|ics|vcf|json)$/i
export const ACCEPT = 'image/*,application/pdf,.txt,.eml,.md,.csv,.ics,.vcf'

const b64 = (blob: Blob) => new Promise<string>((ok, bad) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1] ?? '')
  r.onerror = () => bad(new Error('קריאת הקובץ נכשלה'))
  r.readAsDataURL(blob)
})

async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => null)
  if (!bmp) throw new Error('הדפדפן לא מצליח לפתוח את התמונה. אם זה HEIC מאייפון, אפשר לצלם מסך שלה ולצרף.')
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k)
  c.height = Math.round(bmp.height * k)
  const g = c.getContext('2d')!
  g.fillStyle = '#FFFFFF'
  g.fillRect(0, 0, c.width, c.height)
  g.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return await new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('הקטנת התמונה נכשלה'))), 'image/jpeg', 0.86))
}

export async function prepareAttachment(file: File): Promise<Attachment> {
  const name = file.name || 'קובץ'
  if (file.type.startsWith('image/')) {
    const blob = await shrink(file)
    return { name, kind: 'image', mime: 'image/jpeg', data: await b64(blob), preview: URL.createObjectURL(blob) }
  }
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PDF) throw new Error('ה-PDF גדול מ-9MB. אפשר לצרף רק את העמודים הרלוונטיים, או צילום מסך שלהם.')
    return { name, kind: 'pdf', mime: file.type, data: await b64(file) }
  }
  if (file.type.startsWith('text/') || file.type === 'message/rfc822' || TEXT.test(name)) {
    return { name, kind: 'text', mime: 'text/plain', data: (await file.text()).slice(0, 20000) }
  }
  throw new Error('אפשר לצרף תמונה, PDF או קובץ טקסט (גם מייל שמור ו-vcf).')
}
