import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Sparkles, X, Send, HelpCircle, MessageSquare, Settings,
  RefreshCw, Trash2, AlertTriangle, ChevronDown, ChevronUp,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { useCorretora } from '../contexts/CorretoraContext'
import { calcularPosicoes, inferirTipo } from '../utils/calcularPosicoes'
import { formatBRL } from '../utils/formatters'
import { getConfigIA, PROVEDORES_IA } from '../utils/config'
import { conversarComIA, FAQ_SISTEMA } from '../utils/analisarCarteiraIA'

const PERGUNTAS_RAPIDAS = [
  'Analise minha carteira atual e pontos de atenção',
  'Quais FIIs têm maior peso ou P/VP alto?',
  'Como funciona o cálculo do Smart Aporte?',
  'Como configuro os dias de busca de dividendos?',
]

export default function ChatIAWidget() {
  const { user } = useAuth()
  const { corretoraSelecionada, corretoraAtiva } = useCorretora()
  const navigate = useNavigate()

  const [aberto, setAberto] = useState(false)
  const [aba, setAba] = useState('chat') // 'chat' | 'faq'
  const [mensagens, setMensagens] = useState([])
  const [input, setInput] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState(null)

  const [resumoCarteira, setResumoCarteira] = useState('')
  const [carregandoCarteira, setCarregandoCarteira] = useState(false)
  const [faqAberto, setFaqAberto] = useState(0)

  const fimMensagensRef = useRef(null)

  const configIA = getConfigIA()
  const infoProvedor = PROVEDORES_IA.find(p => p.id === configIA.provedor) || PROVEDORES_IA[0]

  useEffect(() => {
    if (aberto && user) {
      carregarContextoCarteira()
    }
  }, [aberto, user, corretoraSelecionada])

  useEffect(() => {
    if (aberto && aba === 'chat') {
      fimMensagensRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [mensagens, aberto, aba, enviando])

  if (!user) return null

  const carregarContextoCarteira = async () => {
    setCarregandoCarteira(true)
    try {
      const [opsRes, aportesRes, divsRes] = await Promise.all([
        supabase
          .from('operacoes')
          .select('ticker, quantidade, preco_unitario, operacao, corretora_id, data')
          .eq('user_id', user.id)
          .order('data', { ascending: true }),
        supabase
          .from('aportes')
          .select('valor, corretora_id')
          .eq('user_id', user.id),
        supabase
          .from('dividendos')
          .select('ticker, valor, data_pagamento, corretora_id')
          .eq('user_id', user.id)
          .order('data_pagamento', { ascending: false })
          .limit(500),
      ])

      const opsTodas = opsRes.data || []
      const opsFiltradas = corretoraSelecionada === 'todas'
        ? opsTodas
        : opsTodas.filter(op => String(op.corretora_id) === String(corretoraSelecionada))

      const posicoes = calcularPosicoes(opsFiltradas)
      const tickersAtivos = Object.keys(posicoes).filter(t => posicoes[t].qtde > 0)

      let ativosMap = {}
      if (tickersAtivos.length > 0) {
        const { data: ativosBD } = await supabase
          .from('ativos')
          .select('ticker, tipo, preco, dy, pvp, razao_social')
          .in('ticker', tickersAtivos)
        ;(ativosBD || []).forEach(a => { ativosMap[a.ticker] = a })
      }

      const listaAtivos = tickersAtivos.map(ticker => {
        const pos = posicoes[ticker]
        const base = ativosMap[ticker] || {}
        const preco = Number(base.preco) || 0
        const pm = pos.qtde > 0 ? pos.custo / pos.qtde : 0
        const valorAtual = preco > 0 ? pos.qtde * preco : pos.custo
        const variacao = pos.custo > 0 && preco > 0 ? ((valorAtual - pos.custo) / pos.custo) * 100 : 0
        return {
          ticker,
          tipo: inferirTipo(ticker, base.tipo),
          qtde: pos.qtde,
          pm,
          preco,
          valorAtual,
          dy: Number(base.dy) || 0,
          pvp: Number(base.pvp) || 0,
          variacao,
        }
      }).sort((a, b) => b.valorAtual - a.valorAtual)

      const patrimonioTotal = listaAtivos.reduce((s, a) => s + a.valorAtual, 0)

      const porClasse = {}
      for (const a of listaAtivos) {
        porClasse[a.tipo] = (porClasse[a.tipo] || 0) + a.valorAtual
      }
      const resumoClasses = Object.entries(porClasse)
        .map(([tipo, val]) => `${tipo}: ${formatBRL(val)} (${patrimonioTotal > 0 ? ((val / patrimonioTotal) * 100).toFixed(1) : 0}%)`)
        .join(' | ')

      const aportesFiltrados = (aportesRes.data || []).filter(a =>
        corretoraSelecionada === 'todas' || String(a.corretora_id) === String(corretoraSelecionada)
      )
      const totalAportado = aportesFiltrados.reduce((s, a) => s + (Number(a.valor) || 0), 0)

      const anoAtual = String(new Date().getFullYear())
      const divsFiltrados = (divsRes.data || []).filter(d =>
        corretoraSelecionada === 'todas' || String(d.corretora_id) === String(corretoraSelecionada)
      )
      const totalDivs = divsFiltrados.reduce((s, d) => s + (Number(d.valor) || 0), 0)
      const totalDivsAno = divsFiltrados
        .filter(d => String(d.data_pagamento || '').startsWith(anoAtual))
        .reduce((s, d) => s + (Number(d.valor) || 0), 0)

      const visao = corretoraSelecionada === 'todas'
        ? 'Todas as Corretoras (Consolidado)'
        : (corretoraAtiva?.nome || 'Corretora Selecionada')

      const linhasAtivos = listaAtivos.slice(0, 40).map(a => {
        const peso = patrimonioTotal > 0 ? ((a.valorAtual / patrimonioTotal) * 100).toFixed(1) : '0.0'
        return `- ${a.ticker} (${a.tipo}): ${a.qtde} cotas | PM ${formatBRL(a.pm)} | Atual ${formatBRL(a.preco)} | Total ${formatBRL(a.valorAtual)} (${peso}%) | Var ${a.variacao.toFixed(1)}% | DY ${a.dy.toFixed(2)}% | P/VP ${a.pvp ? a.pvp.toFixed(2) : 'N/A'}`
      }).join('\n')

      setResumoCarteira(
`Visão selecionada: ${visao}
Patrimônio atual: ${formatBRL(patrimonioTotal)}
Total aportado: ${formatBRL(totalAportado)}
Dividendos recentes carregados: ${formatBRL(totalDivs)} (no ano ${anoAtual}: ${formatBRL(totalDivsAno)})
Distribuição por classe: ${resumoClasses || 'Nenhuma'}
Total de ativos ativos: ${listaAtivos.length}

Ativos:
${linhasAtivos || 'Nenhum ativo em carteira.'}`
      )
    } catch (e) {
      console.warn('Erro ao montar contexto da carteira para o Chat IA:', e)
    } finally {
      setCarregandoCarteira(false)
    }
  }

  const enviarMensagem = async (textoCustom = null) => {
    const texto = (textoCustom !== null ? textoCustom : input).trim()
    if (!texto || enviando) return

    const cfg = getConfigIA()
    if (!cfg.apiKey) {
      setErro('Cadastre uma chave de API em Configurações → Preferências e IA para conversar com a IA.')
      return
    }

    const novaMensagemUser = { role: 'user', content: texto }
    const historicoAtualizado = [...mensagens, novaMensagemUser]
    setMensagens(historicoAtualizado)
    if (textoCustom === null) setInput('')
    setErro(null)
    setEnviando(true)
    setAba('chat')

    try {
      const resp = await conversarComIA({
        mensagens: historicoAtualizado.slice(-12),
        resumoCarteira,
        configIA: cfg,
      })
      setMensagens(prev => [
        ...prev,
        {
          role: 'assistant',
          content: resp.texto,
          meta: `${resp.provedor} (${resp.modelo})`,
        },
      ])
    } catch (err) {
      setErro(err.message || 'Erro ao consultar a IA.')
    } finally {
      setEnviando(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      enviarMensagem()
    }
  }

  return (
    <>
      {/* Botão flutuante */}
      {!aberto && (
        <button
          type="button"
          onClick={() => setAberto(true)}
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2 bg-purple-700 hover:bg-purple-600 text-white px-4 py-3 rounded-full shadow-lg hover:shadow-xl transition-all text-sm font-medium"
          title="Abrir Assistente IA e FAQ do RentaFlow"
        >
          <Sparkles size={17} />
          <span>Chat IA & FAQ</span>
        </button>
      )}

      {/* Janela do Chat / FAQ */}
      {aberto && (
        <div className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] sm:w-[420px] h-[560px] max-h-[84vh] bg-white rounded-2xl shadow-2xl border border-gray-200 flex flex-col overflow-hidden">
          {/* Cabeçalho */}
          <div className="bg-purple-700 text-white px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles size={18} />
              <div>
                <h3 className="text-sm font-bold leading-tight">Assistente RentaFlow</h3>
                <p className="text-[11px] text-purple-200 leading-tight">
                  {configIA.apiKey ? `${infoProvedor.nome} • ${configIA.modelo}` : 'FAQ ativo • IA sem chave'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={carregarContextoCarteira}
                disabled={carregandoCarteira}
                className="p-1.5 hover:bg-purple-600 rounded-lg transition-colors"
                title="Atualizar dados da carteira"
              >
                <RefreshCw size={14} className={carregandoCarteira ? 'animate-spin' : ''} />
              </button>
              {mensagens.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMensagens([])
                    setErro(null)
                  }}
                  className="p-1.5 hover:bg-purple-600 rounded-lg transition-colors"
                  title="Limpar conversa"
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setAberto(false)}
                className="p-1.5 hover:bg-purple-600 rounded-lg transition-colors"
                title="Fechar"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Abas Chat / FAQ */}
          <div className="flex border-b bg-gray-50 text-xs font-medium">
            <button
              type="button"
              onClick={() => setAba('chat')}
              className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                aba === 'chat'
                  ? 'border-purple-600 text-purple-700 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              <MessageSquare size={14} />
              Chat com IA
            </button>
            <button
              type="button"
              onClick={() => setAba('faq')}
              className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                aba === 'faq'
                  ? 'border-purple-600 text-purple-700 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              <HelpCircle size={14} />
              FAQ do Sistema
            </button>
          </div>

          {/* Conteúdo: Chat */}
          {aba === 'chat' && (
            <>
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-gray-50/50">
                {!configIA.apiKey ? (
                  <div className="bg-white border border-purple-100 rounded-xl p-4 text-center my-4">
                    <Sparkles size={28} className="mx-auto text-purple-400 mb-2" />
                    <p className="text-sm font-semibold text-gray-800 mb-1">
                      Configure sua chave de IA
                    </p>
                    <p className="text-xs text-gray-500 mb-3">
                      Para conversar sobre sua carteira ou tirar dúvidas com a IA, cadastre uma chave do Gemini (ou outro provedor) em Configurações. Você já pode consultar a aba <strong>FAQ do Sistema</strong> ao lado.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setAberto(false)
                        navigate('/configuracoes')
                      }}
                      className="inline-flex items-center gap-1.5 bg-purple-700 hover:bg-purple-600 text-white px-3 py-1.5 rounded-lg text-xs font-medium"
                    >
                      <Settings size={13} />
                      Ir para Configurações
                    </button>
                  </div>
                ) : mensagens.length === 0 ? (
                  <div className="space-y-3">
                    <div className="bg-white border border-gray-200 rounded-xl p-3 text-xs text-gray-600">
                      Olá! Já tenho acesso aos seus ativos atuais ({corretoraSelecionada === 'todas' ? 'visão consolidada' : corretoraAtiva?.nome}) e às regras do RentaFlow. Como posso ajudar?
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
                        Sugestões rápidas
                      </p>
                      {PERGUNTAS_RAPIDAS.map((p, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => enviarMensagem(p)}
                          className="w-full text-left text-xs bg-white hover:bg-purple-50 border border-gray-200 hover:border-purple-200 text-gray-700 px-3 py-2 rounded-lg transition-colors"
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  mensagens.map((m, idx) => (
                    <div
                      key={idx}
                      className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs whitespace-pre-wrap leading-relaxed ${
                          m.role === 'user'
                            ? 'bg-purple-700 text-white rounded-br-sm'
                            : 'bg-white border border-gray-200 text-gray-800 rounded-bl-sm shadow-sm'
                        }`}
                      >
                        {m.content}
                      </div>
                      {m.meta && (
                        <span className="text-[10px] text-gray-400 mt-1 px-1">{m.meta}</span>
                      )}
                    </div>
                  ))
                )}

                {enviando && (
                  <div className="flex items-start">
                    <div className="bg-white border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs text-gray-500 flex items-center gap-2 shadow-sm">
                      <RefreshCw size={12} className="animate-spin text-purple-600" />
                      Pensando...
                    </div>
                  </div>
                )}

                {erro && (
                  <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 text-xs text-red-700 flex items-start gap-2">
                    <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
                    <span>{erro}</span>
                  </div>
                )}

                <div ref={fimMensagensRef} />
              </div>

              {/* Input */}
              <div className="p-3 border-t bg-white">
                <div className="flex items-end gap-2">
                  <textarea
                    rows={2}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={configIA.apiKey ? 'Pergunte sobre sua carteira ou sobre o sistema...' : 'Configure a chave de API para usar o chat...'}
                    disabled={!configIA.apiKey || enviando}
                    className="flex-1 resize-none border border-gray-300 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-purple-500 focus:border-purple-500 disabled:bg-gray-100"
                  />
                  <button
                    type="button"
                    onClick={() => enviarMensagem()}
                    disabled={!configIA.apiKey || enviando || !input.trim()}
                    className="p-2.5 bg-purple-700 hover:bg-purple-600 disabled:opacity-40 text-white rounded-xl transition-colors"
                    title="Enviar"
                  >
                    <Send size={15} />
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Conteúdo: FAQ */}
          {aba === 'faq' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-gray-50/50">
              {FAQ_SISTEMA.map((item, idx) => {
                const expandido = faqAberto === idx
                return (
                  <div key={idx} className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setFaqAberto(expandido ? -1 : idx)}
                      className="w-full px-3.5 py-3 text-left flex items-center justify-between gap-2 text-xs font-semibold text-gray-800 hover:bg-gray-50"
                    >
                      <span>{item.pergunta}</span>
                      {expandido ? <ChevronUp size={14} className="text-gray-400 flex-shrink-0" /> : <ChevronDown size={14} className="text-gray-400 flex-shrink-0" />}
                    </button>
                    {expandido && (
                      <div className="px-3.5 pb-3 pt-1 text-xs text-gray-600 leading-relaxed border-t border-gray-100">
                        <p>{item.resposta}</p>
                        {configIA.apiKey && (
                          <button
                            type="button"
                            onClick={() => enviarMensagem(`Me explique com mais detalhes: ${item.pergunta}`)}
                            className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-purple-700 hover:underline"
                          >
                            <Sparkles size={11} />
                            Aprofundar com a IA
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </>
  )
}
