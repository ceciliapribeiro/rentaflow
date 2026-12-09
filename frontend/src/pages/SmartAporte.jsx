import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import {
  ArrowLeft, TrendingUp, AlertTriangle, ShoppingCart,
  TrendingDown, Calculator, BarChart3, Building2, Sparkles, Settings, RefreshCw,
} from 'lucide-react'
import { calcularSmartAporte } from '../utils/smartAporte'
import { calcularPosicoes, inferirTipo } from '../utils/calcularPosicoes'
import { formatBRL } from '../utils/formatters'
import { getConfigIA, PROVEDORES_IA } from '../utils/config'
import { analisarCarteiraComIA } from '../utils/analisarCarteiraIA'
import { useCorretora } from '../contexts/CorretoraContext'
import { useAuth } from '../contexts/AuthContext'
import Header from '../components/Header'
import BarraFiltroCorretora from '../components/BarraFiltroCorretora'
import SortableTh from '../components/SortableTh'

const STORAGE_KEY_METAS = 'rentaflow.smartAporte.metasClasse'
const formatPct = (v) => `${((Number(v) || 0) * 100).toFixed(1)}%`
const formatNomeClasse = (tipo) => (tipo === 'Acao' ? 'Ação' : tipo)

export default function SmartAporte() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const {
    corretoras,
    corretoraSelecionada,
    setCorretoraSelecionada,
    corretoraAtiva,
  } = useCorretora()
  const [valorAporte, setValorAporte] = useState('1000')
  const [loading, setLoading] = useState(true)
  const [calculando, setCalculando] = useState(false)
  const [carteira, setCarteira] = useState([])
  const [ativosBase, setAtivosBase] = useState([])
  const [operacoes, setOperacoes] = useState([])
  const [resultado, setResultado] = useState(null)
  const [erro, setErro] = useState(null)
  const [tab, setTab] = useState('compras')
  const [analiseIA, setAnaliseIA] = useState(null)
  const [analisandoIA, setAnalisandoIA] = useState(false)
  const [erroIA, setErroIA] = useState(null)

  const configIA = getConfigIA()
  const infoProvedorIA = PROVEDORES_IA.find(p => p.id === configIA.provedor) || PROVEDORES_IA[0]

  const [sortCompras, setSortCompras] = useState({ key: 'valor', direction: 'desc' })
  const [sortAnalise, setSortAnalise] = useState({ key: 'score_compra', direction: 'desc' })

  const handleSortCompras = (key) => {
    setSortCompras(prev => {
      if (prev?.key === key) {
        return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
      }
      return { key, direction: ['ticker', 'tipo'].includes(key) ? 'asc' : 'desc' }
    })
  }

  const handleSortAnalise = (key) => {
    setSortAnalise(prev => {
      if (prev?.key === key) {
        return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
      }
      return { key, direction: ['ticker', 'tipo'].includes(key) ? 'asc' : 'desc' }
    })
  }

  const comprasOrdenadas = useMemo(() => {
    if (!resultado?.compras) return []
    if (!sortCompras) return resultado.compras
    return [...resultado.compras].sort((a, b) => {
      if (['ticker', 'tipo'].includes(sortCompras.key)) {
        return sortCompras.direction === 'asc'
          ? String(a[sortCompras.key] || '').localeCompare(String(b[sortCompras.key] || ''))
          : String(b[sortCompras.key] || '').localeCompare(String(a[sortCompras.key] || ''))
      }
      const valA = Number(a[sortCompras.key]) || 0
      const valB = Number(b[sortCompras.key]) || 0
      return sortCompras.direction === 'asc' ? valA - valB : valB - valA
    })
  }, [resultado?.compras, sortCompras])

  const ativosAnaliseOrdenados = useMemo(() => {
    if (!resultado?.ativos) return []
    if (!sortAnalise) return resultado.ativos
    return [...resultado.ativos].sort((a, b) => {
      if (['ticker', 'tipo'].includes(sortAnalise.key)) {
        return sortAnalise.direction === 'asc'
          ? String(a[sortAnalise.key] || '').localeCompare(String(b[sortAnalise.key] || ''))
          : String(b[sortAnalise.key] || '').localeCompare(String(a[sortAnalise.key] || ''))
      }
      const valA = Number(a[sortAnalise.key]) || 0
      const valB = Number(b[sortAnalise.key]) || 0
      return sortAnalise.direction === 'asc' ? valA - valB : valB - valA
    })
  }, [resultado?.ativos, sortAnalise])

  const [todasOperacoesBrutas, setTodasOperacoesBrutas] = useState([])
  const [carteiraBruta, setCarteiraBruta] = useState([])
  const [dividendos, setDividendos] = useState([])

  const [usarMetas, setUsarMetas] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_METAS) || 'null')
      return Boolean(saved?.usar)
    } catch {
      return false
    }
  })

  const [metasClasse, setMetasClasse] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_METAS) || 'null')
      return saved?.metas && typeof saved.metas === 'object' ? saved.metas : null
    } catch {
      return null
    }
  })

  useEffect(() => {
    carregarDados()
  }, [])

  const carregarDados = async () => {
    setLoading(true)
    setErro(null)
    try {
      const [carteiraRes, operacoesRes, dividendosRes] = await Promise.all([
        supabase.from('carteira').select('ticker, qtde_ideal'),
        supabase
          .from('operacoes')
          .select('ticker, quantidade, preco_unitario, operacao, corretora_id, data')
          .order('data', { ascending: true }),
        supabase.from('dividendos').select('ticker, valor, quantidade, data_pagamento'),
      ])

      if (carteiraRes.error) throw carteiraRes.error
      if (operacoesRes.error) throw operacoesRes.error
      if (dividendosRes.error) throw dividendosRes.error

      const cartRows = carteiraRes.data || []
      const opsRows = operacoesRes.data || []

      const tickersSet = new Set()
      cartRows.forEach(c => { if (c.ticker) tickersSet.add(c.ticker) })
      opsRows.forEach(op => { if (op.ticker) tickersSet.add(op.ticker) })
      const todosTickers = Array.from(tickersSet)

      let ativosRows = []
      if (todosTickers.length > 0) {
        const ativosRes = await supabase
          .from('ativos')
          .select('ticker, tipo, razao_social, preco, dy, pvp')
          .in('ticker', todosTickers)
        if (ativosRes.error) throw ativosRes.error
        ativosRows = ativosRes.data || []
      }

      setCarteiraBruta(cartRows)
      setAtivosBase(ativosRows)
      setTodasOperacoesBrutas(opsRows)
      setDividendos(dividendosRes.data || [])
    } catch (err) {
      setErro('Erro ao carregar dados: ' + err.message)
    } finally {
      setLoading(false)
    }
  }

  const opsVisao = useMemo(() => {
    return corretoraSelecionada === 'todas'
      ? todasOperacoesBrutas
      : todasOperacoesBrutas.filter(op => String(op.corretora_id) === String(corretoraSelecionada))
  }, [todasOperacoesBrutas, corretoraSelecionada])

  // Atualiza operações e carteira com base no filtro de corretora
  useEffect(() => {
    // 1. Consolida o saldo atual de cada ticker usando custo médio ponderado ordenado
    const posicoes = calcularPosicoes(opsVisao)

    // 2. Filtra operações dos ativos ativos
    const operacoesAtivas = opsVisao.filter(op => {
      const saldoArredondado = Math.round(((posicoes[op.ticker]?.qtde) || 0) * 1000) / 1000
      return saldoArredondado > 0
    })

    // 3. Considera todos os ativos com saldo positivo nas operações (independente da tabela carteira)
    const tickersAtivos = Object.keys(posicoes).filter(
      t => Math.round(posicoes[t].qtde * 1000) / 1000 > 0
    )
    const cart = tickersAtivos.map(ticker => {
      const existente = carteiraBruta.find(c => c.ticker === ticker)
      return existente || { ticker, qtde_ideal: 0 }
    })

    setCarteira(cart)
    setOperacoes(operacoesAtivas)
    setResultado(null)
    setAnaliseIA(null)
    setErroIA(null)
  }, [opsVisao, carteiraBruta])

  const { ativosConsideradosVisao, excluidosVisao } = useMemo(() => {
    const posicoes = calcularPosicoes(opsVisao)
    const baseMap = {}
    for (const a of ativosBase) {
      baseMap[a.ticker] = a
    }

    const considerados = []
    const excluidos = []

    for (const [ticker, pos] of Object.entries(posicoes)) {
      if (pos.qtde <= 0) continue
      const base = baseMap[ticker] || {}
      const preco = Number(base.preco) || 0
      if (preco <= 0) {
        excluidos.push({ ticker, motivo: 'sem cotação' })
        continue
      }
      considerados.push({
        ticker,
        tipo: inferirTipo(ticker, base.tipo),
        valor_atual: pos.qtde * preco,
      })
    }

    return { ativosConsideradosVisao: considerados, excluidosVisao: excluidos }
  }, [opsVisao, ativosBase])

  const pesosAtuaisPorClasse = useMemo(() => {
    const total = ativosConsideradosVisao.reduce((s, a) => s + a.valor_atual, 0)
    const mapa = {}
    for (const a of ativosConsideradosVisao) {
      mapa[a.tipo] = (mapa[a.tipo] || 0) + a.valor_atual
    }
    return Object.entries(mapa)
      .map(([tipo, valor]) => ({
        tipo,
        valor,
        pct: total > 0 ? (valor / total) * 100 : 0,
      }))
      .sort((a, b) => b.pct - a.pct)
  }, [ativosConsideradosVisao])

  useEffect(() => {
    if (metasClasse === null && pesosAtuaisPorClasse.length > 0) {
      const iniciais = {}
      for (const c of pesosAtuaisPorClasse) {
        iniciais[c.tipo] = Math.round(c.pct)
      }
      setMetasClasse(iniciais)
    }
  }, [metasClasse, pesosAtuaisPorClasse])

  useEffect(() => {
    if (metasClasse === null) return
    try {
      localStorage.setItem(STORAGE_KEY_METAS, JSON.stringify({ usar: usarMetas, metas: metasClasse }))
    } catch {
      // ignora erro de armazenamento local
    }
  }, [usarMetas, metasClasse])

  const somaMetasClasse = useMemo(() => {
    return pesosAtuaisPorClasse.reduce((s, c) => s + Math.max(0, Number(metasClasse?.[c.tipo]) || 0), 0)
  }, [pesosAtuaisPorClasse, metasClasse])

  const rendaPorCota = useMemo(() => {
    const porTicker = {}
    for (const d of dividendos) {
      if (!d.ticker || !d.data_pagamento) continue
      const dataStr = String(d.data_pagamento).slice(0, 10)
      if (!porTicker[d.ticker]) {
        porTicker[d.ticker] = { ultimaData: dataStr, rows: [d] }
      } else if (dataStr > porTicker[d.ticker].ultimaData) {
        porTicker[d.ticker] = { ultimaData: dataStr, rows: [d] }
      } else if (dataStr === porTicker[d.ticker].ultimaData) {
        porTicker[d.ticker].rows.push(d)
      }
    }

    const hojeMs = Date.now()
    const baseMap = {}
    for (const a of ativosBase) {
      baseMap[a.ticker] = a
    }

    const mapa = {}
    const todosTickers = new Set([...Object.keys(baseMap), ...Object.keys(porTicker)])
    for (const ticker of todosTickers) {
      const base = baseMap[ticker] || {}
      const tipo = inferirTipo(ticker, base.tipo)
      const preco = Number(base.preco) || 0
      const dy = Number(base.dy) || 0
      const estimativaDy = preco > 0 && dy > 0 ? (preco * (dy / 100)) / 12 : 0

      let ultimaRenda = 0
      let diffDias = Infinity
      const infoDiv = porTicker[ticker]
      if (infoDiv) {
        let sumVal = 0
        let sumQtde = 0
        for (const r of infoDiv.rows) {
          sumVal += Number(r.valor) || 0
          sumQtde += Number(r.quantidade) || 0
        }
        if (sumQtde > 0 && sumVal > 0) {
          ultimaRenda = sumVal / sumQtde
        }
        const dataMs = new Date(`${infoDiv.ultimaData}T00:00:00`).getTime()
        if (!Number.isNaN(dataMs)) {
          diffDias = (hojeMs - dataMs) / (1000 * 60 * 60 * 24)
        }
      }

      if (tipo === 'FII') {
        mapa[ticker] = ultimaRenda > 0 && diffDias <= 100 ? ultimaRenda : estimativaDy
      } else {
        mapa[ticker] = estimativaDy > 0 ? estimativaDy : ultimaRenda
      }
    }

    return mapa
  }, [dividendos, ativosBase])

  const excluidosExibir = useMemo(() => {
    if (!resultado) return excluidosVisao
    const naoCadastrados = excluidosVisao.filter(e => e.motivo === 'não cadastrado na carteira')
    return [...(resultado.excluidos || []), ...naoCadastrados]
  }, [resultado, excluidosVisao])

const handleCalcular = async () => {
    const valor = parseFloat(String(valorAporte).replace(',', '.'))
    if (!valor || valor <= 0) {
      setErro('Informe um valor de aporte válido.')
      return
    }
    
    setErro(null)
    setCalculando(true)

    try {
      // 1. Roda o cálculo matemático
      const r = calcularSmartAporte({
        carteira,
        ativosBase,
        operacoes,
        valorAporte: valor,
        metasClasse: usarMetas ? metasClasse : null,
        rendaPorCota,
      })

      if (r.erro) {
        setErro(r.erro)
        setCalculando(false)
        return
      }

      // 2. Grava a sugestão de qtde_ideal no Supabase apenas na visão consolidada
      if (corretoraSelecionada === 'todas') {
        const carteiraSet = new Set(carteiraBruta.map(c => c.ticker))
        const promessasDeUpdate = r.ativos.map(ativo => {
          if (carteiraSet.has(ativo.ticker)) {
            return supabase
              .from('carteira')
              .update({ qtde_ideal: ativo.qtde_ideal_calculada })
              .eq('ticker', ativo.ticker)
          }
          if (user?.id) {
            return supabase
              .from('carteira')
              .upsert(
                { user_id: user.id, ticker: ativo.ticker, qtde_ideal: ativo.qtde_ideal_calculada, peso_ideal: 0 },
                { onConflict: 'user_id,ticker' }
              )
          }
          return Promise.resolve()
        })

        // Aguarda todos os updates terminarem
        await Promise.all(promessasDeUpdate)
      }

      // 3. Atualiza a tela com o resultado
      setResultado(r)
      setAnaliseIA(null)
      setErroIA(null)
      
    } catch (err) {
      setErro('Erro ao gravar as quantidades ideais no banco: ' + err.message)
    } finally {
      setCalculando(false)
    }
  }

  const handleAnalisarIA = async () => {
    if (!resultado) return
    const cfg = getConfigIA()
    setAnalisandoIA(true)
    setErroIA(null)
    try {
      const corretoraNome = corretoraSelecionada === 'todas'
        ? 'Todas as Corretoras (Consolidado)'
        : (corretoraAtiva?.nome || 'Corretora Selecionada')
      const res = await analisarCarteiraComIA({
        resultado,
        corretoraNome,
        configIA: cfg,
      })
      setAnaliseIA(res)
    } catch (err) {
      setErroIA(err.message || 'Erro ao gerar análise com IA.')
    } finally {
      setAnalisandoIA(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        Carregando dados da carteira...
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <Header
        titulo="Smart Aporte"
        subtitulo={
          corretoraSelecionada === 'todas'
            ? 'Boleta de compra inteligente baseada em DY, P/VP e rebalanceamento consolidado'
            : `Boleta inteligente para a carteira na corretora: ${corretoraAtiva?.nome || 'Corretora Selecionada'}`
        }
      />

      <main className="max-w-7xl mx-auto px-4 py-6">
        {/* BARRA DE FILTRO POR CORRETORA (PILLS + BANNER) */}
        <BarraFiltroCorretora
          titulo="Filtrar por Corretora:"
          descricaoBanner="ativos e operações para o Smart Aporte"
          labelConsolidado="Todas as Corretoras"
        />

        <div className="bg-white rounded-xl shadow-sm border p-6 mb-6">
          <div className="flex items-end gap-4 flex-wrap">
            <div className="flex-1 min-w-[200px]">
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Valor do aporte (R$)
              </label>
              <input
                type="text"
                value={valorAporte}
                onChange={(e) => setValorAporte(e.target.value)}
                placeholder="1000.00"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 text-base font-semibold text-gray-800"
              />
            </div>
            <button
              onClick={handleCalcular}
              disabled={calculando || ativosBase.length === 0}
              className="px-6 py-2.5 bg-green-700 text-white rounded-lg hover:bg-green-600 disabled:opacity-50 flex items-center gap-2 font-medium shadow-sm transition-all"
            >
              <Calculator size={18} />
              {calculando ? 'Calculando...' : 'Calcular boleta'}
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-4 text-sm text-gray-500">
            <span><strong>{ativosConsideradosVisao.length}</strong> ativos considerados</span>
            <span>•</span>
            <span><strong>{excluidosVisao.length}</strong> fora do cálculo</span>
            <span>•</span>
            <span><strong>{operacoes.length}</strong> operações {corretoraSelecionada !== 'todas' ? `na ${corretoraAtiva?.nome}` : 'totais'}</span>
          </div>
        </div>

        {pesosAtuaisPorClasse.length > 0 && (
          <div className="bg-white rounded-xl shadow-sm border p-5 mb-6">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-semibold text-gray-800">Metas por classe</h3>
                <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={usarMetas}
                    onChange={(e) => setUsarMetas(e.target.checked)}
                    className="rounded border-gray-300 text-green-600 focus:ring-green-500"
                  />
                  Usar metas por classe
                </label>
              </div>
              {usarMetas && (
                <span className={`text-xs font-medium ${
                  Math.abs(somaMetasClasse - 100) > 0.01 ? 'text-orange-600' : 'text-green-700'
                }`}>
                  {Math.abs(somaMetasClasse - 100) > 0.01
                    ? `Soma: ${somaMetasClasse}% — será normalizado`
                    : 'Soma: 100%'}
                </span>
              )}
            </div>

            <div className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 ${!usarMetas ? 'opacity-60' : ''}`}>
              {pesosAtuaisPorClasse.map(c => (
                <div key={c.tipo} className="border rounded-lg p-3 bg-gray-50">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold text-gray-700">{formatNomeClasse(c.tipo)}</span>
                    <span className="text-[11px] text-gray-500">atual {c.pct.toFixed(1).replace('.', ',')}%</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="1"
                      disabled={!usarMetas}
                      value={metasClasse?.[c.tipo] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value === '' ? '' : Math.max(0, Number(e.target.value))
                        setMetasClasse(prev => ({ ...(prev || {}), [c.tipo]: val }))
                      }}
                      className="w-full px-2 py-1 border border-gray-300 rounded text-sm font-medium bg-white disabled:bg-gray-100"
                    />
                    <span className="text-xs text-gray-500">%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {excluidosExibir.length > 0 && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-4 mb-6 flex items-start gap-3">
            <AlertTriangle className="text-yellow-600 flex-shrink-0 mt-0.5" size={18} />
            <div className="text-yellow-800 text-sm">
              <strong>Fora do cálculo:</strong>{' '}
              {excluidosExibir.map(e => `${e.ticker} (${e.motivo})`).join(', ')}
            </div>
          </div>
        )}

        {erro && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-6 flex items-start gap-3">
            <AlertTriangle className="text-red-500 flex-shrink-0" size={20} />
            <div className="text-red-700 text-sm">{erro}</div>
          </div>
        )}

        {resultado && resultado.stats && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
              <CardStats
                label="Patrimônio atual"
                valor={formatBRL(resultado.stats.patrimonio_atual)}
                cor="text-gray-800"
              />
              <CardStats
                label="Aporte"
                valor={formatBRL(resultado.stats.valor_aporte)}
                cor="text-blue-700"
              />
              <CardStats
                label="Alocado"
                valor={formatBRL(resultado.stats.valor_alocado)}
                cor="text-green-700"
              />
              <CardStats
                label="Sobra"
                valor={formatBRL(resultado.stats.valor_restante)}
                cor="text-yellow-700"
              />
              <CardStats
                label="Renda mensal extra"
                valor={resultado.stats.renda_mensal_extra > 0 ? `${formatBRL(resultado.stats.renda_mensal_extra)}/mês` : '—'}
                cor="text-emerald-700"
              />
            </div>

            {corretoraSelecionada !== 'todas' ? (
              <p className="text-xs text-gray-500 mb-6">
                Quantidades ideais não foram salvas (visão filtrada por corretora). Use &apos;Todas as Corretoras&apos; para gravar alvos.
              </p>
            ) : (
              <div className="mb-6" />
            )}

            {resultado.stats.classes && resultado.stats.classes.length > 0 && (
              <div className="bg-white rounded-xl shadow-sm border p-5 mb-6">
                <h3 className="text-sm font-semibold text-gray-800 mb-3">Distribuição por classe</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-gray-500 text-left">
                        <th className="py-1.5 px-2">Classe</th>
                        <th className="py-1.5 px-2 text-right">Atual</th>
                        <th className="py-1.5 px-2 text-right">Meta</th>
                        <th className="py-1.5 px-2 text-right">Após aporte</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resultado.stats.classes.map(cl => (
                        <tr key={cl.tipo} className="border-b last:border-b-0">
                          <td className="py-1.5 px-2 font-medium text-gray-800">{formatNomeClasse(cl.tipo)}</td>
                          <td className="py-1.5 px-2 text-right text-gray-600">{formatPct(cl.peso_real)}</td>
                          <td className="py-1.5 px-2 text-right text-gray-600">{formatPct(cl.peso_meta)}</td>
                          <td className="py-1.5 px-2 text-right font-semibold text-green-700">{formatPct(cl.peso_pos_aporte)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="bg-white rounded-xl shadow-sm border mb-6">
              <div className="border-b flex overflow-x-auto">
                <button
                  onClick={() => setTab('compras')}
                  className={`px-6 py-3 text-sm font-medium border-b-2 whitespace-nowrap ${
                    tab === 'compras'
                      ? 'text-green-700 border-green-600'
                      : 'text-gray-500 border-transparent hover:text-gray-700'
                  }`}
                >
                  <ShoppingCart size={16} className="inline mr-2" />
                  Compras sugeridas ({resultado.compras.length})
                </button>
                <button
                  onClick={() => setTab('vendas')}
                  className={`px-6 py-3 text-sm font-medium border-b-2 whitespace-nowrap ${
                    tab === 'vendas'
                      ? 'text-red-700 border-red-600'
                      : 'text-gray-500 border-transparent hover:text-gray-700'
                  }`}
                >
                  <TrendingDown size={16} className="inline mr-2" />
                  Vendas a considerar ({resultado.vendas.length})
                </button>
                <button
                  onClick={() => setTab('analise')}
                  className={`px-6 py-3 text-sm font-medium border-b-2 whitespace-nowrap ${
                    tab === 'analise'
                      ? 'text-blue-700 border-blue-600'
                      : 'text-gray-500 border-transparent hover:text-gray-700'
                  }`}
                >
                  <BarChart3 size={16} className="inline mr-2" />
                  Análise da carteira
                </button>
                <button
                  onClick={() => setTab('ia')}
                  className={`px-6 py-3 text-sm font-medium border-b-2 whitespace-nowrap ${
                    tab === 'ia'
                      ? 'text-purple-700 border-purple-600'
                      : 'text-gray-500 border-transparent hover:text-gray-700'
                  }`}
                >
                  <Sparkles size={16} className="inline mr-2" />
                  Análise com IA
                </button>
              </div>

              {tab === 'compras' && (
                <div className="p-6">
                  {resultado.compras.length === 0 ? (
                    <p className="text-gray-500 text-sm">
                      Nenhuma compra sugerida com este valor. Tente um aporte maior.
                    </p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-gray-500">
                          <SortableTh label="Ticker" sortKey="ticker" sortConfig={sortCompras} onSort={handleSortCompras} align="left" />
                          <SortableTh label="Tipo" sortKey="tipo" sortConfig={sortCompras} onSort={handleSortCompras} align="center" />
                          <SortableTh label="Cotas" sortKey="cotas" sortConfig={sortCompras} onSort={handleSortCompras} align="right" />
                          <SortableTh label="Preço" sortKey="preco" sortConfig={sortCompras} onSort={handleSortCompras} align="right" />
                          <SortableTh label="Total" sortKey="valor" sortConfig={sortCompras} onSort={handleSortCompras} align="right" />
                          <SortableTh label="DY" sortKey="dy" sortConfig={sortCompras} onSort={handleSortCompras} align="right" />
                          <SortableTh label="P/VP" sortKey="pvp" sortConfig={sortCompras} onSort={handleSortCompras} align="right" />
                          <SortableTh label="Renda/mês" sortKey="renda_mensal" sortConfig={sortCompras} onSort={handleSortCompras} align="right" />
                        </tr>
                      </thead>
                      <tbody>
                        {comprasOrdenadas.map((c, i) => (
                          <tr key={i} className="border-b hover:bg-gray-50">
                            <td className="py-2 font-medium">{c.ticker}</td>
                            <td className="py-2 text-center">
                              <span className={`text-xs px-2 py-0.5 rounded ${
                                c.tipo === 'FII' ? 'bg-purple-100 text-purple-700' :
                                'bg-blue-100 text-blue-700'
                              }`}>{c.tipo}</span>
                            </td>
                            <td className="py-2 text-right font-medium">
                              {c.cotas}
                              {c.cotas_extra > 0 && (
                                <span className="ml-1 text-xs font-normal text-emerald-700">
                                  (+{c.cotas_extra} sobra)
                                </span>
                              )}
                            </td>
                            <td className="py-2 text-right">{formatBRL(c.preco)}</td>
                            <td className="py-2 text-right font-bold text-green-700">
                              {formatBRL(c.valor)}
                            </td>
                            <td className="py-2 text-right">
                              {c.dy ? `${c.dy.toFixed(2)}%` : '—'}
                            </td>
                            <td className="py-2 text-right">
                              {c.pvp ? c.pvp.toFixed(2) : '—'}
                            </td>
                            <td className="py-2 text-right text-emerald-700 font-medium">
                              {c.renda_mensal > 0 ? formatBRL(c.renda_mensal) : '—'}
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t-2 font-bold">
                          <td colSpan="4" className="py-3 text-right">Total alocado:</td>
                          <td className="py-3 text-right text-green-700">
                            {formatBRL(resultado.compras.reduce((s, c) => s + c.valor, 0))}
                          </td>
                          <td colSpan="2"></td>
                          <td className="py-3 text-right text-emerald-700">
                            {resultado.stats.renda_mensal_extra > 0 ? formatBRL(resultado.stats.renda_mensal_extra) : '—'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {tab === 'vendas' && (
                <div className="p-6">
                  {resultado.vendas.length === 0 ? (
                    <p className="text-gray-500 text-sm">
                      Nenhum critério de venda detectado. Carteira saudável!
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {resultado.vendas.map((v, i) => (
                        <div key={i} className="border rounded-lg p-4 bg-red-50">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-3">
                              <span className="font-bold text-lg">{v.ticker}</span>
                              <span className={`text-xs px-2 py-0.5 rounded ${
                                v.tipo === 'FII' ? 'bg-purple-100 text-purple-700' :
                                'bg-blue-100 text-blue-700'
                              }`}>{v.tipo}</span>
                            </div>
                            <div className="text-right text-sm">
                              <div>{v.quantidade} cotas × {formatBRL(v.preco)}</div>
                              <div className="text-gray-500">PM: {formatBRL(v.preco_medio)}</div>
                            </div>
                          </div>
                          <div className="space-y-1">
                            {v.motivos.map((m, j) => (
                              <div key={j} className="text-sm bg-white rounded p-2 flex justify-between">
                                <span>
                                  <strong className="text-red-700">{m.tipo.replace('_', ' ')}:</strong>{' '}
                                  {m.descricao}
                                </span>
                                <span className="text-red-600 font-medium">
                                  Vender até {m.cotas} cotas
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'analise' && resultado.ativos && (
                <div className="p-6 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-gray-500">
                        <SortableTh label="Ticker" sortKey="ticker" sortConfig={sortAnalise} onSort={handleSortAnalise} align="left" />
                        <SortableTh label="Tipo" sortKey="tipo" sortConfig={sortAnalise} onSort={handleSortAnalise} align="center" />
                        <SortableTh label="Qtde" sortKey="quantidade" sortConfig={sortAnalise} onSort={handleSortAnalise} align="right" />
                        <SortableTh label="Valor atual" sortKey="valor_atual" sortConfig={sortAnalise} onSort={handleSortAnalise} align="right" />
                        <SortableTh label="Peso real" sortKey="peso_real" sortConfig={sortAnalise} onSort={handleSortAnalise} align="right" />
                        <SortableTh label="Peso alvo" sortKey="peso_alvo" sortConfig={sortAnalise} onSort={handleSortAnalise} align="right" />
                        <SortableTh label="Défice" sortKey="defice" sortConfig={sortAnalise} onSort={handleSortAnalise} align="right" />
                        <SortableTh label="DY" sortKey="dy" sortConfig={sortAnalise} onSort={handleSortAnalise} align="right" />
                        <SortableTh label="P/VP" sortKey="pvp" sortConfig={sortAnalise} onSort={handleSortAnalise} align="right" />
                        <SortableTh label="Score" sortKey="score_compra" sortConfig={sortAnalise} onSort={handleSortAnalise} align="right" />
                      </tr>
                    </thead>
                    <tbody>
                      {ativosAnaliseOrdenados.map((a, i) => (
                        <tr key={i} className="border-b hover:bg-gray-50">
                          <td className="py-2 font-medium">{a.ticker}</td>
                          <td className="py-2 text-center">
                            <span className={`text-[10px] px-1.5 py-0.5 rounded ${
                              a.tipo === 'FII' ? 'bg-purple-100 text-purple-700' :
                              'bg-blue-100 text-blue-700'
                            }`}>{a.tipo}</span>
                          </td>
                          <td className="py-2 text-right">{a.quantidade}</td>
                          <td className="py-2 text-right">{formatBRL(a.valor_atual)}</td>
                          <td className="py-2 text-right">{formatPct(a.peso_real)}</td>
                          <td className="py-2 text-right">{formatPct(a.peso_alvo)}</td>
                          <td className={`py-2 text-right ${a.defice > 0 ? 'text-green-700' : 'text-gray-400'}`}>
                            {formatBRL(a.defice)}
                          </td>
                          <td className="py-2 text-right">{a.dy ? `${a.dy.toFixed(2)}%` : '—'}</td>
                          <td className="py-2 text-right">{a.pvp ? a.pvp.toFixed(2) : '—'}</td>
                          <td className="py-2 text-right font-medium">
                            {a.score_compra > 0 ? a.score_compra.toFixed(0) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'ia' && (
                <div className="p-6">
                  {!configIA.apiKey ? (
                    <div className="text-center py-8">
                      <Sparkles size={36} className="mx-auto text-purple-300 mb-3" />
                      <p className="text-gray-800 font-semibold mb-1">
                        Chave de IA não configurada
                      </p>
                      <p className="text-sm text-gray-500 mb-4">
                        Cadastre sua chave de API do Google Gemini (ou outro provedor) em Configurações para analisar sua carteira com IA.
                      </p>
                      <button
                        type="button"
                        onClick={() => navigate('/configuracoes')}
                        className="inline-flex items-center gap-2 bg-purple-700 hover:bg-purple-600 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm transition-colors"
                      >
                        <Settings size={15} />
                        Configurar chave de IA
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between flex-wrap gap-3">
                        <div>
                          <p className="text-sm font-semibold text-gray-800">
                            Parecer inteligente sobre a carteira e o aporte
                          </p>
                          <p className="text-xs text-gray-500">
                            Provedor: <strong>{infoProvedorIA.nome}</strong> ({configIA.modelo})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleAnalisarIA}
                          disabled={analisandoIA}
                          className="inline-flex items-center gap-2 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm transition-colors"
                        >
                          {analisandoIA ? (
                            <>
                              <RefreshCw size={15} className="animate-spin" />
                              Analisando carteira...
                            </>
                          ) : (
                            <>
                              <Sparkles size={15} />
                              {analiseIA ? 'Gerar nova análise' : 'Analisar carteira com IA'}
                            </>
                          )}
                        </button>
                      </div>

                      {erroIA && (
                        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700 flex items-start gap-2">
                          <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />
                          <span>{erroIA}</span>
                        </div>
                      )}

                      {analiseIA && (
                        <div className="bg-purple-50/50 border border-purple-100 rounded-xl p-5">
                          <div className="flex items-center justify-between text-xs text-purple-700 mb-3 pb-2 border-b border-purple-100">
                            <span className="font-semibold flex items-center gap-1.5">
                              <Sparkles size={13} /> Análise gerada por {analiseIA.provedor}
                            </span>
                            <span className="text-purple-500">{analiseIA.modelo}</span>
                          </div>
                          <div className="text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">
                            {analiseIA.texto}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-sm text-blue-800 mb-6">
              <p className="font-semibold mb-1">💡 Como funciona o score de compra</p>
              <p>
                Score = <code>défice × (1 + DY/100) × fator_pvp</code>.
                Ativos com maior défice (mais distantes do alvo) e maior DY recebem prioridade.
                Para FIIs com P/VP &gt; 1, aplicamos um fator de penalidade. Quando ativadas, as metas por classe definem primeiro o alvo de cada classe e depois distribuem dentro dela; ao final, uma segunda rodada aproveita a sobra em cotas adicionais dos melhores candidatos. A renda mensal extra é estimada pelo último pagamento por cota nos FIIs (ou por <code>DY / 12</code> nos demais ativos).
              </p>
            </div>
          </>
        )}
      </main>
    </div>
  )
}

function CardStats({ label, valor, cor }) {
  return (
    <div className="bg-white border rounded-lg p-4">
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <p className={`text-xl font-bold ${cor}`}>{valor}</p>
    </div>
  )
}
