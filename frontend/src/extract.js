// Read lecture material in the browser, so large slide decks never have to be uploaded.
import * as pdfjs from 'pdfjs-dist'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import JSZip from 'jszip'

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc

const MAX_SCAN_PAGES = 40
const MAX_SIDE = 1600

// Draw to a canvas no larger than MAX_SIDE and encode as JPEG: small enough to send, sharp enough to read.
function toJpeg(canvas, quality = 0.78) {
  return new Promise(res => canvas.toBlob(b => res(b), 'image/jpeg', quality))
}

async function pdfText(buf, label) {
  const doc = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise
  const pages = [], scans = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    const text = content.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('')
    if (text.replace(/\s/g, '').length >= 40) { pages.push(`[${label} page ${i}]\n` + text); continue }
    // no text layer (scanned or image-only page): render it so the AI can read it
    if (scans.length >= MAX_SCAN_PAGES) continue
    const v = page.getViewport({ scale: 1 })
    const scale = Math.min(2, MAX_SIDE / Math.max(v.width, v.height))
    const vp = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    scans.push({ label: `${label} page ${i}`, blob: await toJpeg(canvas) })
    pages.push(`{{scan:${label} page ${i}}}`)
  }
  return { text: pages.join('\n\n'), scans }
}

async function imageScan(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale)
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
  return { text: `{{scan:${file.name}}}`, scans: [{ label: file.name, blob: await toJpeg(canvas) }] }
}

async function pptxText(buf) {
  const zip = await JSZip.loadAsync(buf)
  const num = p => +p.match(/(\d+)\.xml$/)[1]
  const slides = Object.keys(zip.files).filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a, b) => num(a) - num(b))
  const out = []
  for (const p of slides) {
    const xmlText = async path => {
      const f = zip.file(path)
      if (!f) return ''
      const xml = new DOMParser().parseFromString(await f.async('string'), 'application/xml')
      return [...xml.getElementsByTagName('a:p')]
        .map(par => [...par.getElementsByTagName('a:t')].map(t => t.textContent).join(''))
        .filter(Boolean).join('\n')
    }
    const notes = await xmlText(p.replace('slides/slide', 'notesSlides/notesSlide'))
    out.push(`[slide ${num(p)}]\n${await xmlText(p)}${notes ? '\n' + notes : ''}`)
  }
  return out.join('\n\n')
}

export const IMAGE_RE = /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i

// Returns { text, scans }: text from files that have it, plus page images that need reading
// (photos, scanned PDFs). {{scan:label}} markers keep scanned pages in their original order.
export async function extractMaterial(file) {
  const name = file.name.toLowerCase()
  if (IMAGE_RE.test(name) || file.type.startsWith('image/')) return imageScan(file)
  const buf = await file.arrayBuffer()
  if (name.endsWith('.pdf')) return pdfText(buf, file.name)
  if (name.endsWith('.pptx')) return { text: await pptxText(buf), scans: [] }
  if (name.endsWith('.txt') || name.endsWith('.md')) return { text: new TextDecoder().decode(buf), scans: [] }
  throw new Error('Unsupported file type. Upload a PDF, PPTX, TXT, Markdown file or photos.')
}
