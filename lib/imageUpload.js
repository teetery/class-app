// Getting a picture ready and sending it. A phone photo can be many megabytes; the browser shrinks it first (longest side
// 1400 px), which is plenty for a question and keeps pages fast. The server checks it again.

export async function prepareImage(file, maxSide = 1400) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('Choose a PNG, JPEG, GIF, or WebP picture.')
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * scale))
  const h = Math.max(1, Math.round(bmp.height * scale))
  const draw = (white) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')
    if (white) {
      ctx.fillStyle = '#fff' // a JPEG has no see-through parts
      ctx.fillRect(0, 0, w, h)
    }
    ctx.drawImage(bmp, 0, 0, w, h)
    return c
  }
  const blobOf = (canvas, type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q))
  // screenshots and charts stay PNG (crisp); photos, or anything still too big, become JPEG
  let blob = file.type === 'image/jpeg' ? await blobOf(draw(true), 'image/jpeg', 0.85) : await blobOf(draw(false), 'image/png')
  if (blob && blob.size > 1_800_000) blob = await blobOf(draw(true), 'image/jpeg', 0.8)
  if (!blob || blob.size > 1_900_000) throw new Error('That picture is still too large after shrinking it. Try a smaller one.')
  return blob
}

export async function uploadImage(blob) {
  const res = await fetch('/api/instructor/images', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob, credentials: 'same-origin' })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'The picture could not be uploaded.')
  return data.id
}
