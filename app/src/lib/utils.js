export function uuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  let out = ''
  for (let i = 0; i < 32; i++) {
    out += Math.floor(Math.random() * 16).toString(16)
    if (i === 7 || i === 11 || i === 15 || i === 19) out += '-'
  }
  return out
}

export function formatTime(ts) {
  const d = new Date(Number(ts) || Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatClock(ts) {
  const d = new Date(Number(ts) || Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function shortId(id) {
  const text = String(id || '')
  return text.length > 10 ? `${text.slice(0, 8)}…` : text
}
