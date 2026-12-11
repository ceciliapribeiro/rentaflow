import { PROVEDORES_IA } from './config'
import { formatBRL } from './formatters'

const ENDPOINTS_OPENAI_COMPAT = {
  openai: 'https://api.openai.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
}

export const FAQ_SISTEMA = [
  {
    pergunta: 'Como funciona o cálculo do Smart Aporte?',
    resposta:
      'O Smart Aporte calcula o preço médio e o saldo real a partir das operações em ordem cronológica. Depois define o peso-alvo de cada ativo proporcionalmente ao DY (com piso de 50% do peso uniforme — ou respeitando suas Metas por Classe, se ativadas). O score é défice × (1 + DY/100) × fator_pvp (penalizando FIIs com P/VP > 1). Ao final, uma segunda rodada aproveita a sobra de caixa comprando cotas extras dos melhores candidatos.',
  },
  {
    pergunta: 'Quais são os critérios de "Vendas a considerar" no Smart Aporte?',
    resposta:
      'O sistema alerta quando um ativo atinge: (1) Sobrealinhamento: peso real > 130% do alvo; (2) DY baixo: DY < 4% quando a média da carteira é maior; (3) P/VP alto em FII (> 1,20); (4) Stop Loss: preço atual < 75% do preço médio; (5) Take Profit: preço atual > 140% do preço médio. São apenas alertas para você avaliar antes de operar.',
  },
  {
    pergunta: 'Como os dividendos são buscados e divididos entre corretoras?',
    resposta:
      'Ao clicar em "Atualizar proventos" na tela Dividendos, a função consulta Investidor10 (alta precisão), StatusInvest e Fundamentus usando a janela de dias configurada (padrão 365 dias, ajustável em Configurações → Preferências e IA). A custódia na data EX é calculada considerando liquidação D+2 úteis por corretora, dividindo automaticamente proventos de ativos mantidos em mais de uma corretora.',
  },
  {
    pergunta: 'Como configurar dias de busca de dividendos e chave de IA?',
    resposta:
      'No menu "Configurações" (canto superior direito), acesse "Preferências e IA". Lá você define quantos dias retroativos a busca de proventos consulta (1 a 3.650 dias) e cadastra sua chave de API do Google Gemini, OpenAI, Groq ou OpenRouter (salva apenas no seu navegador).',
  },
  {
    pergunta: 'Onde importo extratos da B3 ou atualizo o Catálogo B3?',
    resposta:
      'No menu "Configurações" no topo: "Importar" permite enviar planilhas/extratos de negociações, aportes e proventos; "Catálogo B3" atualiza a base de tickers, razões sociais e tipos de ativos.',
  },
  {
    pergunta: 'Como o Preço Médio (PM) e a Rentabilidade são calculados?',
    resposta:
      'O PM usa custo médio ponderado em ordem cronológica das operações: compras somam quantidade e custo; vendas abatem a quantidade mantendo o PM atual. A rentabilidade compara o patrimônio atual (cotas × cotação atual) contra o total de aportes líquidos.',
  },
]

const KNOWLEDGE_BASE_SISTEMA = FAQ_SISTEMA
  .map((item, i) => `${i + 1}. ${item.pergunta}\n   ${item.resposta}`)
  .join('\n')

async function chamarProvedorIA({ systemPrompt, messages, configIA }) {
  if (!configIA?.apiKey) {
    throw new Error('Chave de API não configurada. Acesse Configurações → Preferências e IA para cadastrar.')
  }

  const infoProv = PROVEDORES_IA.find(p => p.id === configIA.provedor) || PROVEDORES_IA[0]
  const modelo = configIA.modelo || infoProv.modeloPadrao

  if (configIA.provedor === 'gemini') {
    const modelosTentar = Array.from(new Set([
      modelo,
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
    ]))

    const contents = messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }))

    let ultimoErro = ''
    for (let i = 0; i < modelosTentar.length; i++) {
      const m = modelosTentar[i]
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(configIA.apiKey)}`

      for (let tentativa = 0; tentativa < 2; tentativa++) {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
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

        if (resp.status === 503 || resp.status === 429) {
          if (tentativa === 0) {
            await new Promise(r => setTimeout(r, 1500))
            continue
          }
          break
        }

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
        { role: 'system', content: systemPrompt },
        ...messages.map(m => ({ role: m.role, content: m.content })),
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

  return `Visão: ${corretoraNome || 'Carteira Consolidada'}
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
  return chamarProvedorIA({
    systemPrompt: 'Você é um analista de investimentos focado em carteira de renda passiva no Brasil (FIIs, Ações, BDRs, ETFs). Responda sempre em português do Brasil de forma objetiva, prática e educacional (sem recomendação formal de compra/venda).',
    messages: [{ role: 'user', content: montarPromptAnalise({ resultado, corretoraNome }) }],
    configIA,
  })
}

export async function conversarComIA({ mensagens, resumoCarteira, configIA }) {
  const systemPrompt = `Você é o Assistente RentaFlow: especialista tanto na carteira de investimentos do usuário quanto no funcionamento do sistema RentaFlow (FAQ).
Responda sempre em português do Brasil, de forma clara, objetiva e amigável.
Quando a pergunta for sobre a carteira do usuário, use exclusivamente os números reais fornecidos abaixo (não invente dados). Se a pergunta for sobre o sistema, use a base de conhecimento abaixo. Não dê recomendação financeira formal de compra/venda; apresente análise técnica e educacional.

=== FUNCIONAMENTO DO SISTEMA RENTAFLOW (FAQ) ===
${KNOWLEDGE_BASE_SISTEMA}

=== DADOS ATUAIS DA CARTEIRA DO USUÁRIO ===
${resumoCarteira || 'Carteira ainda não carregada ou sem posições ativas.'}`

  return chamarProvedorIA({
    systemPrompt,
    messages: mensagens,
    configIA,
  })
}
