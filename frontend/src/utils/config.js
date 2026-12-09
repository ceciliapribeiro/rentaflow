const KEY_DIAS_DIVIDENDOS = 'rentaflow.config.diasBuscaDividendos'
export const DEFAULT_DIAS_DIVIDENDOS = 365

export function getDiasBuscaDividendos() {
  try {
    const raw = localStorage.getItem(KEY_DIAS_DIVIDENDOS)
    if (!raw) return DEFAULT_DIAS_DIVIDENDOS
    const n = parseInt(raw, 10)
    if (!Number.isFinite(n) || n < 1) return DEFAULT_DIAS_DIVIDENDOS
    return Math.min(3650, n)
  } catch {
    return DEFAULT_DIAS_DIVIDENDOS
  }
}

export function setDiasBuscaDividendos(dias) {
  const n = Math.min(3650, Math.max(1, parseInt(dias, 10) || DEFAULT_DIAS_DIVIDENDOS))
  try {
    localStorage.setItem(KEY_DIAS_DIVIDENDOS, String(n))
  } catch {
    // ignore storage errors
  }
  return n
}
