// Not a real QR code, but the same size and look, so layouts are judged fairly.
export function QRCodeSVG({ value, size = 128, bgColor = '#fff', fgColor = '#000', marginSize = 0 }) {
  const n = 25
  const cell = size / n
  let seed = [...String(value)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
  const rects = []
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const finder = (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7)
      const ring = finder && (x % (n - 7) === 0 || y % (n - 7) === 0 || x % (n - 7) === 6 || y % (n - 7) === 6 || (x % (n - 7) > 1 && x % (n - 7) < 5 && y % (n - 7) > 1 && y % (n - 7) < 5))
      if (finder ? ring : rnd() > 0.55) rects.push(<rect key={x + '-' + y} x={x * cell} y={y * cell} width={cell} height={cell} fill={fgColor} />)
    }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} data-qr={value}>
      <rect width={size} height={size} fill={bgColor} />
      {rects}
    </svg>
  )
}
