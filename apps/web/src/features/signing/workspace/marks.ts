// Adopted marks are sent as PNG data URLs ≤ 1 MB and ≤ 2000×1000 px (SubmitSigningRequest.AdoptedMark).
const MAX_W = 2000
const MAX_H = 1000

function load(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not read that signature image.'))
    img.src = src
  })
}

/** Downscale a mark to the API's size limits, keeping its aspect ratio. */
export async function fitMark(dataUrl: string): Promise<string> {
  const img = await load(dataUrl)
  const k = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight)
  let out = dataUrl
  if (k < 1) {
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.naturalWidth * k))
    c.height = Math.max(1, Math.round(img.naturalHeight * k))
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    out = c.toDataURL('image/png')
  }
  if (out.length > 1_330_000) throw new Error('That signature image is too large. Try drawing or typing it instead.')
  return out
}
