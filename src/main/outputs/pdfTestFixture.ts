/** Small, searchable, two-page PDF with a real cross-reference table. */
export function pdfFixture(word = 'First'): Buffer {
  function stream(text: string): string {
    const content = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET\n`
    return `<< /Length ${content.length} >>\nstream\n${content}endstream`
  }
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    ...[6, 7].map((id) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 150] /Resources << /Font << /F1 5 0 R >> >> /Contents ${id} 0 R >>`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream(`${word} page`),
    stream('Second page')
  ]
  let result = '%PDF-1.7\n'
  const offsets = objects.map((object, i) => {
    const offset = result.length
    result += `${i + 1} 0 obj\n${object}\nendobj\n`
    return `${String(offset).padStart(10, '0')} 00000 n \n`
  })
  const start = result.length
  return Buffer.from(`${result}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
}
