import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Header from '../components/Header'
import {
  Calendar, Upload, Database, Save, CheckCircle2, ArrowRight,
} from 'lucide-react'
import {
  getDiasBuscaDividendos,
  setDiasBuscaDividendos,
  DEFAULT_DIAS_DIVIDENDOS,
} from '../utils/config'
import { useToast } from '../contexts/ToastContext'

const ATALHOS_DIAS = [
  { label: '90 dias', dias: 90 },
  { label: '180 dias', dias: 180 },
  { label: '365 dias (1 ano)', dias: 365 },
  { label: '730 dias (2 anos)', dias: 730 },
  { label: '1825 dias (5 anos)', dias: 1825 },
]

export default function Configuracoes() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const [diasBusca, setDiasBusca] = useState(() => String(getDiasBuscaDividendos()))
  const [salvo, setSalvo] = useState(false)

  const handleSalvar = (e) => {
    e.preventDefault()
    const valorNormalizado = setDiasBuscaDividendos(diasBusca)
    setDiasBusca(String(valorNormalizado))
    setSalvo(true)
    toast.success(`Janela de busca de dividendos salva: ${valorNormalizado} dias`)
    setTimeout(() => setSalvo(false), 3000)
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <Header
        titulo="Configurações"
        subtitulo="Preferências de busca de dividendos e ferramentas de importação"
      />

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        {/* Busca de Dividendos */}
        <section className="bg-white rounded-xl shadow-sm border p-6">
          <div className="flex items-start gap-3 mb-4">
            <div className="p-2 bg-green-50 text-green-700 rounded-lg">
              <Calendar size={20} />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-gray-800">
                Janela de busca de dividendos
              </h3>
              <p className="text-sm text-gray-500">
                Define quantos dias para trás o botão &quot;Atualizar proventos&quot; consulta nas fontes externas (padrão: {DEFAULT_DIAS_DIVIDENDOS} dias).
              </p>
            </div>
          </div>

          <form onSubmit={handleSalvar} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Dias de busca (1 a 3650 dias)
              </label>
              <div className="flex items-center gap-3 flex-wrap">
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={diasBusca}
                  onChange={(e) => setDiasBusca(e.target.value)}
                  className="w-36 px-3 py-2 border border-gray-300 rounded-lg text-sm font-semibold text-gray-800 focus:ring-2 focus:ring-green-500 focus:border-green-500"
                />
                <span className="text-sm text-gray-500">dias anteriores à data atual</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {ATALHOS_DIAS.map((item) => {
                const ativo = Number(diasBusca) === item.dias
                return (
                  <button
                    key={item.dias}
                    type="button"
                    onClick={() => setDiasBusca(String(item.dias))}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      ativo
                        ? 'bg-green-700 text-white border-green-700'
                        : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>

            <div className="pt-2 flex items-center gap-3">
              <button
                type="submit"
                className="flex items-center gap-2 bg-green-700 hover:bg-green-600 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm transition-colors"
              >
                <Save size={15} />
                Salvar configuração
              </button>
              {salvo && (
                <span className="flex items-center gap-1.5 text-sm text-green-700 font-medium">
                  <CheckCircle2 size={16} /> Salvo!
                </span>
              )}
            </div>
          </form>
        </section>

        {/* Ferramentas de Importação */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => navigate('/importar')}
            className="bg-white rounded-xl shadow-sm border p-6 text-left hover:border-green-500 hover:shadow transition-all group"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="p-2.5 bg-green-50 text-green-700 rounded-lg">
                <Upload size={20} />
              </div>
              <ArrowRight size={18} className="text-gray-400 group-hover:text-green-700 transition-colors" />
            </div>
            <h3 className="text-base font-semibold text-gray-800 mb-1">
              Importar Operações e Proventos
            </h3>
            <p className="text-sm text-gray-500">
              Importe extratos da B3 (Excel/CSV) ou planilhas de negociação, aportes e dividendos.
            </p>
          </button>

          <button
            type="button"
            onClick={() => navigate('/importar-dados-b3')}
            className="bg-white rounded-xl shadow-sm border p-6 text-left hover:border-green-500 hover:shadow transition-all group"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="p-2.5 bg-blue-50 text-blue-700 rounded-lg">
                <Database size={20} />
              </div>
              <ArrowRight size={18} className="text-gray-400 group-hover:text-blue-700 transition-colors" />
            </div>
            <h3 className="text-base font-semibold text-gray-800 mb-1">
              Importar Catálogo da B3
            </h3>
            <p className="text-sm text-gray-500">
              Atualize a base de tickers, razões sociais e tipos de ativos (Ações, FIIs, BDRs, ETFs).
            </p>
          </button>
        </section>
      </main>
    </div>
  )
}
