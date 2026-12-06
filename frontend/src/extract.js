// Read lecture material in the browser, so large slide decks never have to be uploaded.
import * as pdfjs from 'pdfjs-dist'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import JSZip from 'jszip'

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc

async function pdfText(buf) {
  const doc = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise
  const pages = []
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent()
    pages.push(`[page ${i}]\n` + content.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join(''))
  }
  return pages.join('\n\n')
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

export async function extractText(file) {
  const name = file.name.toLowerCase()
  const buf = await file.arrayBuffer()
  if (name.endsWith('.pdf')) return pdfText(buf)
  if (name.endsWith('.pptx')) return pptxText(buf)
  if (name.endsWith('.txt') || name.endsWith('.md')) return new TextDecoder().decode(buf)
  throw new Error('Unsupported file type. Upload a PDF, PPTX, TXT or MD file.')
}
