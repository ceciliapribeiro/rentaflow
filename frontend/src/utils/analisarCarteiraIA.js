import { PROVEDORES_IA } from './config'
import { formatBRL } from './formatters'

const ENDPOINTS_OPENAI_COMPAT = {
  openai: 'https://api.openai.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
}

function montarPromptAnalise({ resultado, corretoraNome }) {
  const { stats, compras, vendas, ativos } = resultado

  const resumoClasses = (stats.classes || [])
    .map(c => `- ${c.tipo}: atual ${(c.peso_real * 100).toFixed(1)}% | meta ${(c.peso_meta * 100).toFixed(1)}% | após aporte ${(c.peso_pos_aporte * 100).toFixed(1)}%`)
    .join('\n')

  const resumoCompras = compras.length > 0
    ? compras.map(c => `- ${c.ticker} (${c.tipo}): ${c.cotas} cotas × ${formatBRL(c.preco)} = ${formatBRL(c.valor)} | DY ${c.dy.toFixed(2)}% | P/VP ${c.pvp ? c.pvp.toFixed(2) : 'N/A'} | Renda/mês est. ${c.renda_mensal > 0 ? formatBRL(c.renda_mensal) : 'N/A'}`).join('\n')
    : 'Nenhuma compra sugerida.'

  const resumoVendas = vendas.length > 0
    ? vendas.map(v => `- ${v.ticker} (${v.tipo}): ${v.motivos.map(m => m.descricao).join('; ')}`).join('\n')
    : 'Nenhum alerta de venda.'

  const resumoAtivos = (ativos || [])
    .slice(0, 35)
    .map(a => `${a.ticker} [${a.tipo}]: qtde ${a.quantidade}, valor ${formatBRL(a.valor_atual)}, peso ${(a.peso_real * 100).toFixed(1)}% (alvo ${(a.peso_alvo * 100).toFixed(1)}%), DY ${a.dy.toFixed(2)}%, P/VP ${a.pvp ? a.pvp.toFixed(2) : 'N/A'}`)
    .join('\n')

  return `Você é um analista de investimentos focado em carteira de renda passiva no Brasil (FIIs, Ações, BDRs, ETFs). Analise os dados abaixo de forma objetiva, prática e em português do Brasil (sem recomendação formal de compra/venda, apenas análise técnica/educacional dos números).

Visão: ${corretoraNome || 'Carteira Consolidada'}
Patrimônio atual: ${formatBRL(stats.patrimonio_atual)}
Aporte planejado: ${formatBRL(stats.valor_aporte)} (alocado ${formatBRL(stats.valor_alocado)}, sobra ${formatBRL(stats.valor_restante)})
Renda mensal extra estimada: ${formatBRL(stats.renda_mensal_extra || 0)}/mês
DY médio ponderado da carteira: ${(stats.dy_medio || 0).toFixed(2)}%

Distribuição por classe:
${resumoClasses || 'Sem classes'}

Boleta sugerida pelo algoritmo:
${resumoCompras}

Alertas de venda / atenção detectados:
${resumoVendas}

Ativos em carteira (até 35):
${resumoAtivos}

Estruture sua resposta em 4 tópicos curtos e diretos:
1. **Saúde e concentração da carteira** (equilíbrio entre classes e ativos, dependência de algum ativo/DY muito alto).
2. **Avaliação da boleta sugerida** (se o aporte corrige bem as distorções e pontos de atenção de P/VP ou DY).
3. **Sobre os alertas de venda/atenção** (o que faz sentido observar antes de agir, considerando que FIIs têm oscilação de cota).
4. **Próximos passos práticos** (2 ou 3 sugestões objetivas para os próximos aportes).`
}

export async function analisarCarteiraComIA({ resultado, corretoraNome, configIA }) {
  if (!configIA?.apiKey) {
    throw new Error('Chave de API não configurada. Acesse Configurações para cadastrar.')
  }

  const prompt = montarPromptAnalise({ resultado, corretoraNome })
  const infoProv = PROVEDORES_IA.find(p => p.id === configIA.provedor) || PROVEDORES_IA[0]
  const modelo = configIA.modelo || infoProv.modeloPadrao

  if (configIA.provedor === 'gemini') {
    const modelosTentar = Array.from(new Set([
      modelo,
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
    ]))

    let ultimoErro = ''
    for (let i = 0; i < modelosTentar.length; i++) {
      const m = modelosTentar[i]
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(configIA.apiKey)}`

      for (let tentativa = 0; tentativa < 2; tentativa++) {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.4 },
          }),
        })

        const data = await resp.json().catch(() => ({}))
        if (resp.ok) {
          const texto = data?.candidates?.[0]?.content?.parts?.map(p => p.text).filter(Boolean).join('\n')
          if (!texto) {
            throw new Error('A API do Gemini retornou uma resposta vazia.')
          }
          return { texto, provedor: infoProv.nome, modelo: m }
        }

        const msg = data?.error?.message || `Erro HTTP ${resp.status} na API do Gemini`
        ultimoErro = msg

        // Em caso de alta demanda (503) ou rate limit (429), aguarda e tenta novamente / outro modelo
        if (resp.status === 503 || resp.status === 429) {
          if (tentativa === 0) {
            await new Promise(r => setTimeout(r, 1500))
            continue
          }
          break // passa para o próximo modelo de fallback
        }

        // Erros definitivos (chave inválida, permissão, modelo inexistente) param na hora
        if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
          throw new Error(msg)
        }
        break
      }
    }

    throw new Error(`O serviço do Gemini está com alta demanda no momento. Tente novamente em alguns segundos. (${ultimoErro})`)
  }

  const endpoint = ENDPOINTS_OPENAI_COMPAT[configIA.provedor]
  if (!endpoint) {
    throw new Error(`Provedor desconhecido: ${configIA.provedor}`)
  }

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${configIA.apiKey}`,
  }
  if (configIA.provedor === 'openrouter') {
    headers['HTTP-Referer'] = window.location.origin
    headers['X-Title'] = 'RentaFlow'
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: modelo,
      temperature: 0.4,
      messages: [
        { role: 'system', content: 'Você é um analista de carteiras de investimento focado no mercado brasileiro (B3).' },
        { role: 'user', content: prompt },
      ],
    }),
  })

  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) {
    const msg = data?.error?.message || `Erro HTTP ${resp.status} na API (${infoProv.nome})`
    throw new Error(msg)
  }

  const texto = data?.choices?.[0]?.message?.content
  if (!texto) {
    throw new Error(`A API (${infoProv.nome}) retornou uma resposta vazia.`)
  }

  return { texto, provedor: infoProv.nome, modelo }
}
