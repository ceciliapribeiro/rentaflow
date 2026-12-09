const KEY_DIAS_DIVIDENDOS = 'rentaflow.config.diasBuscaDividendos'
const KEY_CONFIG_IA = 'rentaflow.config.ia'
export const DEFAULT_DIAS_DIVIDENDOS = 365

export const PROVEDORES_IA = [
  {
    id: 'gemini',
    nome: 'Google Gemini',
    modeloPadrao: 'gemini-3.5-flash-lite',
    placeholderKey: 'AIza...',
  },
  {
    id: 'openai',
    nome: 'OpenAI (ChatGPT)',
    modeloPadrao: 'gpt-4o-mini',
    placeholderKey: 'sk-...',
  },
  {
    id: 'groq',
    nome: 'Groq',
    modeloPadrao: 'llama-3.3-70b-versatile',
    placeholderKey: 'gsk_...',
  },
  {
    id: 'openrouter',
    nome: 'OpenRouter',
    modeloPadrao: 'google/gemini-2.5-flash',
    placeholderKey: 'sk-or-...',
  },
]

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

const MODELOS_GEMINI_LEGADOS = new Set([
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
])

export function getConfigIA() {
  try {
    const raw = localStorage.getItem(KEY_CONFIG_IA)
    const parsed = raw ? JSON.parse(raw) : {}
    const provedorId = PROVEDORES_IA.some(p => p.id === parsed?.provedor)
      ? parsed.provedor
      : 'gemini'
    const info = PROVEDORES_IA.find(p => p.id === provedorId)
    let modelo = typeof parsed?.modelo === 'string' && parsed.modelo.trim()
      ? parsed.modelo.trim()
      : info.modeloPadrao
    if (provedorId === 'gemini' && MODELOS_GEMINI_LEGADOS.has(modelo)) {
      modelo = info.modeloPadrao
    }
    return {
      provedor: provedorId,
      apiKey: typeof parsed?.apiKey === 'string' ? parsed.apiKey.trim() : '',
      modelo,
    }
  } catch {
    return {
      provedor: 'gemini',
      apiKey: '',
      modelo: 'gemini-3.5-flash-lite',
    }
  }
}

export function setConfigIA({ provedor, apiKey, modelo }) {
  const provedorId = PROVEDORES_IA.some(p => p.id === provedor) ? provedor : 'gemini'
  const info = PROVEDORES_IA.find(p => p.id === provedorId)
  const dados = {
    provedor: provedorId,
    apiKey: String(apiKey || '').trim(),
    modelo: String(modelo || '').trim() || info.modeloPadrao,
  }
  try {
    localStorage.setItem(KEY_CONFIG_IA, JSON.stringify(dados))
  } catch {
    // ignore storage errors
  }
  return dados
}

export function clearConfigIA() {
  try {
    localStorage.removeItem(KEY_CONFIG_IA)
  } catch {
    // ignore storage errors
  }
}
