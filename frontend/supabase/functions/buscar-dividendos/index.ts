// Edge Function: buscar-dividendos (v1)
// Porta do caca_dividendos.py:
// - Custódia D+2 úteis a partir de OPERAÇÕES
// - Fundamentus primária + Status Invest fallback
// - Dedup por chave TICKER_DATA_PAGAMENTO_TIPO
// - Janela fixa 365 dias

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const JANELA_DIAS = 365

function jsonResponse(data: any, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

// ───────────────────────────────────────────────────────────
// TIPOS
// ───────────────────────────────────────────────────────────
interface Provento {
  data_ex: Date
  data_pagamento: Date
  valor_unitario: number
  tipo: 'RENDIMENTO' | 'JUROS'
}

interface Operacao {
  ticker: string
  data: string         // YYYY-MM-DD do pregão
  quantidade: number
  operacao: 'COMPRA' | 'VENDA'
  tipo_ativo?: string
  corretora_id?: number | null
}

interface Snapshot {
  data_liquidacao: Date  // após D+2 úteis
  qtde_acumulada: number
}

interface ResultadoTicker {
  ticker: string
  novos: number
  atualizados?: number
  ignorados_sem_custodia: number
  duplicados: number
  fonte: 'Investidor10' | 'Fundamentus' | 'StatusInvest' | 'nenhuma'
  erro?: string
}

// ───────────────────────────────────────────────────────────
// 1) D+2 dias úteis (idêntico ao desktop _adicionar_dias_uteis)
// ───────────────────────────────────────────────────────────
function adicionarDiasUteis(data: Date, dias: number): Date {
  let atual = new Date(data)
  atual.setHours(0, 0, 0, 0)
  let adicionados = 0
  while (adicionados < dias) {
    atual.setDate(atual.getDate() + 1)
    const dow = atual.getDay()  // 0=dom, 6=sáb
    if (dow !== 0 && dow !== 6) {
      adicionados += 1
    }
  }
  return atual
}

// Constrói snapshots de custódia por ticker e por corretora usando data de LIQUIDAÇÃO (D+2 úteis)
function construirHistoricoPosicoesPorCorretora(operacoes: Operacao[]): Map<string, Map<number | null, Snapshot[]>> {
  const opsPorTickerECorr = new Map<string, Map<number | null, { data_liq: Date; delta: number }[]>>()

  for (const op of operacoes) {
    const ticker = op.ticker.toUpperCase().trim()
    const qtde = Number(op.quantidade) || 0
    const tipo = (op.operacao || '').toUpperCase()
    const cId = op.corretora_id !== undefined ? op.corretora_id : null
    if (qtde <= 0) continue

    // Parse data YYYY-MM-DD como local
    const [y, m, d] = op.data.split('-').map(Number)
    if (!y || !m || !d) continue
    const dataPregao = new Date(y, m - 1, d)
    const dataLiq = adicionarDiasUteis(dataPregao, 2)

    if (!opsPorTickerECorr.has(ticker)) opsPorTickerECorr.set(ticker, new Map())
    const mapaCorr = opsPorTickerECorr.get(ticker)!
    if (!mapaCorr.has(cId)) mapaCorr.set(cId, [])
    const lista = mapaCorr.get(cId)!

    if (tipo === 'COMPRA') {
      lista.push({ data_liq: dataLiq, delta: +qtde })
    } else if (tipo === 'VENDA') {
      lista.push({ data_liq: dataLiq, delta: -qtde })
    }
  }

  const historico = new Map<string, Map<number | null, Snapshot[]>>()
  for (const [ticker, mapaCorr] of opsPorTickerECorr.entries()) {
    const mapaSnapshots = new Map<number | null, Snapshot[]>()
    for (const [cId, ops] of mapaCorr.entries()) {
      ops.sort((a, b) => a.data_liq.getTime() - b.data_liq.getTime())
      let acumulado = 0
      const snapshots: Snapshot[] = []
      for (const op of ops) {
        acumulado += op.delta
        snapshots.push({
          data_liquidacao: op.data_liq,
          qtde_acumulada: Math.max(acumulado, 0),
        })
      }
      mapaSnapshots.set(cId, snapshots)
    }
    historico.set(ticker, mapaSnapshots)
  }

  return historico
}

// Quantas cotas o usuário tinha em custódia em uma data EX específica
function qtdeEmCustodia(snapshots: Snapshot[], dataRef: Date): number {
  let qtde = 0
  const ref = dataRef.getTime()
  for (const snap of snapshots) {
    if (snap.data_liquidacao.getTime() <= ref) {
      qtde = snap.qtde_acumulada
    } else {
      break
    }
  }
  return qtde
}

// Normaliza tipo de provento para RENDIMENTO ou JUROS
function tipoParaDesc(tipoRaw: string): 'RENDIMENTO' | 'JUROS' {
  const t = (tipoRaw || '').toUpperCase()
  if (t.includes('JRS') || t.includes('JUROS') || t.includes('JCP') || t.includes('CAP PROPRIO')) {
    return 'JUROS'
  }
  return 'RENDIMENTO'
}

// Parse data BR DD/MM/YYYY → Date
function parseDataBR(s: string): Date | null {
  if (!s || s === '-') return null
  const parts = s.trim().split('/')
  if (parts.length !== 3) return null
  const [d, m, y] = parts.map(Number)
  if (!d || !m || !y) return null
  return new Date(y, m - 1, d)
}

// Parse valor BR "12,34" → 12.34
function parseValorBR(s: string): number {
  if (!s) return 0
  const limpo = s.trim().replace(/\./g, '').replace(',', '.')
  const n = parseFloat(limpo)
  return isFinite(n) ? n : 0
}

// ───────────────────────────────────────────────────────────
// 3.5) INVESTIDOR 10 — fonte primária de alta precisão (4 a 8 casas decimais)
// ───────────────────────────────────────────────────────────
async function buscarInvestidor10(
  ticker: string,
  ehFII: boolean,
): Promise<Provento[]> {
  const headers = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml',
    'Accept-Language': 'pt-BR,pt;q=0.9',
  }

  const endpoint = ehFII ? 'fiis' : 'acoes'
  const url = `https://investidor10.com.br/${endpoint}/${ticker.toLowerCase()}/`

  let html = ''
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) })
      if (r.ok) {
        html = await r.text()
        break
      }
      if (tentativa < 1) {
        await new Promise(rs => setTimeout(rs, 1000 * (tentativa + 1)))
      }
    } catch {
      if (tentativa < 1) {
        await new Promise(rs => setTimeout(rs, 1000 * (tentativa + 1)))
      }
    }
  }

  if (!html) return []

  const tableMatch = html.match(/<table[^>]*id="table-dividends-history"[^>]*>[\s\S]*?<\/table>/i) ||
                     html.match(/<table[^>]*>[\s\S]*?<\/table>/gi)

  if (!tableMatch) return []

  const proventos: Provento[] = []

  for (const table of tableMatch) {
    const rows = table.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []
    for (const row of rows) {
      const cols = (row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi) || []).map(c => c.replace(/<[^>]+>/g, '').trim())
      // Investidor10 FIIs e Ações: [Tipo, DataCom/EX, DataPagamento, Valor]
      if (cols.length >= 4) {
        const tipoRaw = cols[0]
        const dataExStr = cols[1]
        const dataPagStr = cols[2]
        const valorStr = cols[3]

        if (!dataPagStr || dataPagStr === '-' || !dataExStr || dataExStr === '-') continue

        const dataEx = parseDataBR(dataExStr)
        const dataPag = parseDataBR(dataPagStr)
        const valor = parseValorBR(valorStr)

        if (!dataEx || !dataPag || valor <= 0) continue

        proventos.push({
          data_ex: dataEx,
          data_pagamento: dataPag,
          valor_unitario: valor,
          tipo: tipoParaDesc(tipoRaw),
        })
      }
    }
    if (proventos.length > 0) break
  }

  return proventos
}

// ───────────────────────────────────────────────────────────
// 4) FUNDAMENTUS — fonte primária (mesma lógica do desktop)
// ───────────────────────────────────────────────────────────
async function buscarFundamentus(
  ticker: string,
  ehFII: boolean,
): Promise<Provento[]> {
  const headers = {
    'User-Agent': UA,
    'Referer': 'https://www.fundamentus.com.br/',
    'Accept': 'text/html,application/xhtml+xml',
    'Accept-Language': 'pt-BR,pt;q=0.9',
  }

  const url = ehFII
    ? `https://www.fundamentus.com.br/fii_proventos.php?papel=${ticker.toUpperCase()}`
    : `https://www.fundamentus.com.br/proventos.php?papel=${ticker.toUpperCase()}&tipo=2`

  let html = ''
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) })
      if (r.ok) {
        html = await r.text()
        break
      }
      if (tentativa < 1) {
        await new Promise(rs => setTimeout(rs, 1500 * (tentativa + 1)))
      }
    } catch {
      if (tentativa < 1) {
        await new Promise(rs => setTimeout(rs, 1500 * (tentativa + 1)))
      }
    }
  }

  if (!html) return []

  // Extrai todos os <td>...</td>
  const tdMatches = html.matchAll(/<td[^>]*>([^<]+)<\/td>/g)
  const campos: string[] = []
  for (const m of tdMatches) {
    campos.push(m[1].trim())
  }

  if (campos.length === 0) return []

  const proventos: Provento[] = []
  const passo = ehFII ? 4 : 5

  for (let i = 0; i <= campos.length - passo; i += passo) {
    try {
      let dataExStr: string
      let dataPagStr: string
      let valorStr: string
      let tipoRaw: string

      if (ehFII) {
        // FII: data_ex | tipo | data_pagamento | valor
        dataExStr  = campos[i].trim()
        tipoRaw    = campos[i + 1].trim()
        dataPagStr = campos[i + 2].trim().split(/\s+/)[0]
        valorStr   = campos[i + 3].trim()
      } else {
        // Ação: data_ex | valor | tipo | data_pagamento | _
        dataExStr  = campos[i].trim()
        valorStr   = campos[i + 1].trim()
        tipoRaw    = campos[i + 2].trim()
        dataPagStr = campos[i + 3].trim().split(/\s+/)[0]
      }

      if (!dataPagStr || dataPagStr === '-') continue

      const dataEx = parseDataBR(dataExStr)
      const dataPag = parseDataBR(dataPagStr)
      const valor = parseValorBR(valorStr)

      if (!dataEx || !dataPag || valor <= 0) continue

      proventos.push({
        data_ex: dataEx,
        data_pagamento: dataPag,
        valor_unitario: valor,
        tipo: tipoParaDesc(tipoRaw),
      })
    } catch {
      continue
    }
  }

  return proventos
}

// ───────────────────────────────────────────────────────────
// 5) STATUS INVEST — fallback (JSON API)
// ───────────────────────────────────────────────────────────
async function buscarStatusInvestProventos(
  ticker: string,
  ehFII: boolean,
): Promise<Provento[]> {
  const headers = { 'User-Agent': UA }

  const buscarUrl = async (url: string): Promise<any[]> => {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) })
        if (r.status === 429 || r.status === 503) {
          if (tentativa < 1) {
            await new Promise(rs => setTimeout(rs, 2000 * (tentativa + 1)))
          }
          continue
        }
        if (r.ok) {
          const j = await r.json().catch(() => ({}))
          return j?.assetEarningsModels || []
        }
      } catch {
        if (tentativa < 1) {
          await new Promise(rs => setTimeout(rs, 1500 * (tentativa + 1)))
        }
      }
    }
    return []
  }

  const url = ehFII
    ? `https://statusinvest.com.br/fii/companytickerprovents?ticker=${ticker.toLowerCase()}&chartProventsType=2`
    : `https://statusinvest.com.br/acao/companytickerprovents?ticker=${ticker.toLowerCase()}&chartProventsType=1`

  let modelos = await buscarUrl(url)

  // Para ações, tenta também chartProventsType=2 se vier vazio
  if (modelos.length === 0 && !ehFII) {
    modelos = await buscarUrl(url.replace('chartProventsType=1', 'chartProventsType=2'))
  }

  const proventos: Provento[] = []
  for (const item of modelos) {
    if (!item?.pd || item.pd === '-') continue
    if (!item?.ed || item.ed === '-') continue
    try {
      const dataEx = parseDataBR(item.ed)
      const dataPag = parseDataBR(item.pd)
      const valor = Number(item.v) || 0
      if (!dataEx || !dataPag || valor <= 0) continue
      proventos.push({
        data_ex: dataEx,
        data_pagamento: dataPag,
        valor_unitario: valor,
        tipo: tipoParaDesc(item.et || 'Rendimento'),
      })
    } catch {
      continue
    }
  }

  return proventos
}

// ───────────────────────────────────────────────────────────
// 6) COMBINADOR — Investidor 10 (alta precisão) → Status Invest → Fundamentus
// ───────────────────────────────────────────────────────────
async function buscarProventos(
  ticker: string,
  ehFII: boolean,
): Promise<{ proventos: Provento[]; fonte: 'Investidor10' | 'StatusInvest' | 'Fundamentus' | 'nenhuma' }> {
  // 1) Tenta Investidor 10 primeiro (valores com até 8 casas decimais sem arredondamento)
  const i10 = await buscarInvestidor10(ticker, ehFII)
  if (i10.length > 0) {
    return { proventos: i10, fonte: 'Investidor10' }
  }

  // 2) Tenta Status Invest
  const statusInvest = await buscarStatusInvestProventos(ticker, ehFII)
  if (statusInvest.length > 0) {
    return { proventos: statusInvest, fonte: 'StatusInvest' }
  }

  // 3) Fallback para Fundamentus
  const fundamentus = await buscarFundamentus(ticker, ehFII)
  if (fundamentus.length > 0) {
    return { proventos: fundamentus, fonte: 'Fundamentus' }
  }

  // Fallback especial: se o ativo foi renomeado recentemente (ex: RAIZ55 -> RAIZ4)
  if (ticker === 'RAIZ55') {
    const provsAntigos = await buscarProventos('RAIZ4', ehFII)
    if (provsAntigos.proventos.length > 0) {
      return provsAntigos
    }
  }

  return { proventos: [], fonte: 'nenhuma' }
}

// ───────────────────────────────────────────────────────────
// 7) Detecta se é FII (consulta tabela ativos primeiro, fallback heurístico)
// ───────────────────────────────────────────────────────────
async function detectarFII(
  supabase: any,
  ticker: string,
): Promise<boolean> {
  // Heurística rápida primeiro
  const heuristica = ticker.length === 6 && ticker.endsWith('11')

  try {
    const { data } = await supabase
      .from('ativos').select('tipo')
      .eq('ticker', ticker).maybeSingle()
    if (data?.tipo) {
      const t = String(data.tipo).toUpperCase()
      return t === 'FII' || t === 'FIAGRO'
    }
  } catch {
    /* segue com heurística */
  }
  return heuristica
}

// ───────────────────────────────────────────────────────────
// 8) Processa um ticker: busca + filtra por custódia + dedup
// ───────────────────────────────────────────────────────────
interface RegistroExistente {
  data_pagamento: string  // YYYY-MM-DD
  tipo_provento: string   // RENDIMENTO ou JUROS
}

async function processarTicker(
  supabase: any,
  userId: string,
  ticker: string,
  snapshotsPorCorretora: Map<number | null, Snapshot[]>,
  mapaExistentesPorTicker: Map<string, { porChaveUnica: Map<string, any>; porChaveCorr: Map<string, any> }>,
  inicioBusca: Date,
  hojeLimite: Date,
  defaultCorretoraId: number | null = null,
  mapaCorretoras: Map<number, string> = new Map(),
): Promise<ResultadoTicker> {
  const resultado: ResultadoTicker = {
    ticker,
    novos: 0,
    atualizados: 0,
    ignorados_sem_custodia: 0,
    duplicados: 0,
    fonte: 'nenhuma',
  }

  const ehFii = await detectarFII(supabase, ticker)

  try {
    const { proventos, fonte } = await buscarProventos(ticker, ehFii)
    resultado.fonte = fonte

    if (proventos.length === 0) {
      resultado.erro = 'Sem proventos retornados pelas fontes'
      return resultado
    }

    const infoExistentes = mapaExistentesPorTicker.get(ticker) || {
      porChaveUnica: new Map<string, any>(),
      porChaveCorr: new Map<string, any>(),
    }
    const { porChaveUnica, porChaveCorr } = infoExistentes
    const novosRegistros: any[] = []

    for (const prov of proventos) {
      // Filtra pela janela (365 dias)
      if (prov.data_pagamento < inicioBusca || prov.data_pagamento > hojeLimite) {
        continue
      }

      // Avalia a custódia em cada corretora na data EX
      const custodias: { corretoraId: number | null; qtde: number }[] = []
      let totalCustodia = 0

      if (snapshotsPorCorretora) {
        for (const [cId, snaps] of snapshotsPorCorretora.entries()) {
          const q = qtdeEmCustodia(snaps, prov.data_ex)
          if (q > 0) {
            custodias.push({ corretoraId: cId, qtde: q })
            totalCustodia += q
          }
        }
      }

      if (totalCustodia <= 0) {
        resultado.ignorados_sem_custodia += 1
        continue
      }

      // Formata data como YYYY-MM-DD
      const yyyy = prov.data_pagamento.getFullYear()
      const mm = String(prov.data_pagamento.getMonth() + 1).padStart(2, '0')
      const dd = String(prov.data_pagamento.getDate()).padStart(2, '0')
      const dataPagISO = `${yyyy}-${mm}-${dd}`
      const dataExISO = `${prov.data_ex.getFullYear()}-${String(prov.data_ex.getMonth() + 1).padStart(2, '0')}-${String(prov.data_ex.getDate()).padStart(2, '0')}`

      // Consolida custódias caso mais de uma entrada aponte para a mesma corretora (ex.: null -> defaultCorretoraId)
      const custodiasConsolidadas = new Map<number | null, number>()
      for (const item of custodias) {
        const targetCorrId = item.corretoraId || defaultCorretoraId
        custodiasConsolidadas.set(
          targetCorrId,
          (custodiasConsolidadas.get(targetCorrId) || 0) + item.qtde
        )
      }
      const listaCustodias = Array.from(custodiasConsolidadas.entries()).map(([corretoraId, qtde]) => ({
        corretoraId,
        qtde,
      }))

      for (let idx = 0; idx < listaCustodias.length; idx++) {
        const item = listaCustodias[idx]
        const targetCorrId = item.corretoraId
        const corrKey = targetCorrId ? String(targetCorrId) : 'null'
        const nomeCorretora = targetCorrId ? (mapaCorretoras.get(Number(targetCorrId)) || '') : ''

        const chaveCorr = `${dataPagISO}_${prov.tipo.toUpperCase()}_${corrKey}`
        const regExistente = porChaveCorr.get(chaveCorr)

        if (regExistente) {
          // Se já existe para essa corretora, verifica se o valor unitário pode ser calibrado com a alta precisão
          const unitExistente = Number(regExistente.valor_unitario) || 0
          if (Math.abs(unitExistente - prov.valor_unitario) > 0.0001 && prov.valor_unitario > 0 && regExistente.id) {
            const qtdeExistente = Number(regExistente.quantidade) || item.qtde
            const novoValor = Math.round(qtdeExistente * prov.valor_unitario * 100) / 100
            await supabase.from('dividendos').update({
              valor_unitario: prov.valor_unitario,
              valor: novoValor,
              fonte,
            }).eq('id', regExistente.id)
            resultado.atualizados = (resultado.atualizados || 0) + 1
          } else {
            resultado.duplicados += 1
          }
          continue
        }

        // Escolhe um tipo_provento que não colida com a unique constraint (user_id, ticker, data_pagamento, tipo_provento)
        const candidatosTipo: string[] = []
        if (!(listaCustodias.length > 1 && idx > 0 && nomeCorretora)) {
          candidatosTipo.push(prov.tipo)
        }
        if (nomeCorretora) {
          candidatosTipo.push(`${prov.tipo} (${nomeCorretora})`)
        }
        candidatosTipo.push(`${prov.tipo} (C${corrKey})`)

        const tipoFinal = candidatosTipo.find(
          tp => !porChaveUnica.has(`${dataPagISO}_${tp.toUpperCase()}`)
        )

        if (!tipoFinal) {
          resultado.duplicados += 1
          continue
        }

        const valorTotal = Math.round(item.qtde * prov.valor_unitario * 100) / 100

        novosRegistros.push({
          user_id: userId,
          ticker,
          ano: yyyy,
          data_pagamento: dataPagISO,
          data_ex: dataExISO,
          valor: valorTotal,
          valor_unitario: prov.valor_unitario,
          quantidade: item.qtde,
          tipo_provento: tipoFinal,
          fonte,
          corretora_id: targetCorrId,
        })

        const regStub = { valor_unitario: prov.valor_unitario, quantidade: item.qtde }
        porChaveUnica.set(`${dataPagISO}_${tipoFinal.toUpperCase()}`, regStub)
        porChaveCorr.set(chaveCorr, regStub)
      }
    }

    if (novosRegistros.length > 0) {
      const { error } = await supabase.from('dividendos').insert(novosRegistros)
      if (error) {
        // Fallback linha a linha para que 1 registro problemático não bloqueie os demais meses
        let inseridos = 0
        const errosLinha: string[] = []
        for (const reg of novosRegistros) {
          const { error: errItem } = await supabase.from('dividendos').insert(reg)
          if (errItem) {
            errosLinha.push(errItem.message)
          } else {
            inseridos += 1
          }
        }
        resultado.novos = inseridos
        if (errosLinha.length > 0 && inseridos === 0) {
          resultado.erro = `Erro ao gravar: ${errosLinha[0]}`
        }
      } else {
        resultado.novos = novosRegistros.length
      }
    }

    return resultado
  } catch (e) {
    resultado.erro = String(e).slice(0, 150)
    return resultado
  }
}

// ───────────────────────────────────────────────────────────
// 9) HANDLER HTTP
// ───────────────────────────────────────────────────────────
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ erro: 'Use POST' }, 405)
  }

  try {
    const body = await req.json().catch(() => ({}))
    const userId: string = body?.user_id

    if (!userId) {
      return jsonResponse({ erro: 'Envie user_id' }, 400)
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // 1) Carrega operações do usuário
    const { data: opsRaw, error: errOps } = await supabase
      .from('operacoes')
      .select('ticker, data, quantidade, operacao, corretora_id')
      .eq('user_id', userId)
      .order('data', { ascending: true })

    if (errOps) {
      return jsonResponse({ erro: `Erro ao ler operações: ${errOps.message}` }, 500)
    }

    const operacoes: Operacao[] = (opsRaw || [])
      .filter((o: any) => o.ticker && o.data && o.quantidade && o.operacao)
      .map((o: any) => ({
        ticker: o.ticker,
        data: o.data,
        quantidade: Number(o.quantidade),
        operacao: o.operacao,
        corretora_id: o.corretora_id || null,
      }))

    if (operacoes.length === 0) {
      return jsonResponse({
        erro: 'Nenhuma operação cadastrada. Importe operações primeiro.',
      }, 400)
    }

    // 2) Constrói histórico de custódia por corretora (D+2 úteis)
    const historico = construirHistoricoPosicoesPorCorretora(operacoes)
    const tickers = Array.from(historico.keys()).sort()

    // 3) Carrega TODOS os dividendos já registrados (paginado para evitar limite de 1000 linhas)
    const divsRaw: any[] = []
    for (let from = 0; ; from += 1000) {
      const { data: pagina, error: errDivs } = await supabase
        .from('dividendos')
        .select('id, ticker, data_pagamento, tipo_provento, corretora_id, valor_unitario, quantidade, valor')
        .eq('user_id', userId)
        .order('data_pagamento', { ascending: false })
        .range(from, from + 999)
      if (errDivs || !pagina || pagina.length === 0) break
      divsRaw.push(...pagina)
      if (pagina.length < 1000) break
    }

    const mapaExistentesPorTicker = new Map<
      string,
      { porChaveUnica: Map<string, any>; porChaveCorr: Map<string, any> }
    >()
    for (const d of divsRaw) {
      const tk = String(d.ticker).toUpperCase()
      if (!mapaExistentesPorTicker.has(tk)) {
        mapaExistentesPorTicker.set(tk, {
          porChaveUnica: new Map(),
          porChaveCorr: new Map(),
        })
      }
      const maps = mapaExistentesPorTicker.get(tk)!
      const dataISO = String(d.data_pagamento).slice(0, 10)
      const tipo = String(d.tipo_provento || 'RENDIMENTO').toUpperCase()
      const baseTipo = tipo.replace(/\s*\([^)]*\)/g, '').trim()
      const corr = d.corretora_id ? String(d.corretora_id) : 'null'
      maps.porChaveUnica.set(`${dataISO}_${tipo}`, d)
      maps.porChaveCorr.set(`${dataISO}_${baseTipo}_${corr}`, d)
    }

    // 4) Janela de busca configurável (padrão: últimos 365 dias, 1 a 3650)
    const janelaRaw = Number(body?.janela_dias)
    const janelaDias = Number.isFinite(janelaRaw) && janelaRaw >= 1
      ? Math.min(3650, Math.round(janelaRaw))
      : JANELA_DIAS
    const hojeLimite = new Date()
    hojeLimite.setHours(23, 59, 59, 999)
    const inicioBusca = new Date(hojeLimite)
    inicioBusca.setDate(inicioBusca.getDate() - janelaDias)

    // 4.5) Identifica as corretoras do usuário e corretora padrão
    let defaultCorretoraId: number | null = null
    const mapaCorretoras = new Map<number, string>()
    try {
      const { data: corretorasUser } = await supabase
        .from('corretoras')
        .select('id, nome')
        .eq('user_id', userId)

      if (corretorasUser && corretorasUser.length > 0) {
        for (const c of corretorasUser) {
          if (c.id && c.nome) {
            mapaCorretoras.set(Number(c.id), String(c.nome))
          }
        }
        const rico = corretorasUser.find((c: any) =>
          c.nome && c.nome.toLowerCase().includes('rico')
        )
        defaultCorretoraId = rico ? rico.id : corretorasUser[0].id
      }
    } catch {
      /* segue com null se houver falha */
    }

    // 5) Processa tickers em paralelo (5 de cada vez)
    const resultados: ResultadoTicker[] = []
    const PARALELO = 5

    for (let i = 0; i < tickers.length; i += PARALELO) {
      const lote = tickers.slice(i, i + PARALELO)
      const r = await Promise.all(
        lote.map((t) =>
          processarTicker(
            supabase, userId, t,
            historico.get(t)!,
            mapaExistentesPorTicker,
            inicioBusca, hojeLimite,
            defaultCorretoraId,
            mapaCorretoras,
          )
        )
      )
      resultados.push(...r)

      // Sleep curto entre lotes para respeitar rate limits
      if (i + PARALELO < tickers.length) {
        await new Promise((rs) => setTimeout(rs, 250))
      }
    }

    // 6) Estatísticas finais
    const totalNovos = resultados.reduce((s, r) => s + r.novos, 0)
    const totalAtualizados = resultados.reduce((s, r) => s + (r.atualizados || 0), 0)
    const totalIgnorados = resultados.reduce((s, r) => s + r.ignorados_sem_custodia, 0)
    const totalDuplicados = resultados.reduce((s, r) => s + r.duplicados, 0)
    const tickersComErro = resultados.filter((r) => r.erro).length

    const fontes = {
      investidor10: resultados.filter((r) => r.fonte === 'Investidor10').length,
      fundamentus: resultados.filter((r) => r.fonte === 'Fundamentus').length,
      statusinvest: resultados.filter((r) => r.fonte === 'StatusInvest').length,
      nenhuma: resultados.filter((r) => r.fonte === 'nenhuma').length,
    }

    return jsonResponse({
      tickers_processados: resultados.length,
      novos_dividendos: totalNovos,
      atualizados_precisao: totalAtualizados,
      ignorados_sem_custodia: totalIgnorados,
      duplicados: totalDuplicados,
      erros: tickersComErro,
      janela_dias: janelaDias,
      data_inicio: inicioBusca.toISOString().slice(0, 10),
      data_fim: hojeLimite.toISOString().slice(0, 10),
      fontes,
      detalhes: resultados,
    })
  } catch (e) {
    return jsonResponse({ erro: String(e) }, 500)
  }
})
