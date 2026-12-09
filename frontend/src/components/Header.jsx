import { useState, useEffect, useRef } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  Home, TrendingUp, Wallet, DollarSign, BarChart3, Building2,
  LogOut, Upload, Calculator, Settings, Database, Calendar, ChevronDown,
} from 'lucide-react'
import FiltroCorretora from './FiltroCorretora'
import { getDiasBuscaDividendos } from '../utils/config'

const NAV_ITEMS = [
  { path: '/dashboard',    label: 'Dashboard',    icon: Home },
  { path: '/operacoes',    label: 'Operações',    icon: TrendingUp },
  { path: '/aportes',      label: 'Aportes',      icon: Wallet },
  { path: '/dividendos',   label: 'Dividendos',   icon: DollarSign },
  { path: '/patrimonio',   label: 'Patrimônio',   icon: BarChart3 },
  { path: '/smart-aporte', label: 'Smart Aporte', icon: Calculator },
  { path: '/corretoras',   label: 'Corretoras',   icon: Building2 },
]

export default function Header({ titulo, subtitulo, mostrarImportar = true, acoes = null }) {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [menuConfigAberto, setMenuConfigAberto] = useState(false)
  const menuConfigRef = useRef(null)
  const diasBusca = getDiasBuscaDividendos()

  useEffect(() => {
    const handleClickFora = (e) => {
      if (menuConfigRef.current && !menuConfigRef.current.contains(e.target)) {
        setMenuConfigAberto(false)
      }
    }
    document.addEventListener('mousedown', handleClickFora)
    return () => document.removeEventListener('mousedown', handleClickFora)
  }, [])

  const handleLogout = async () => {
    await signOut()
    navigate('/login')
  }

  const isAtivo = (path) => {
    if (path === '/dashboard') return location.pathname === '/' || location.pathname === '/dashboard'
    return location.pathname.startsWith(path)
  }

  return (
    <header className="bg-green-800 text-white shadow-lg">
      {/* Linha superior: logo + email + logout */}
      <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between border-b border-green-700">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/dashboard')}
            className="text-left hover:opacity-90"
          >
            <h1 className="text-xl font-bold">RentaFlow</h1>
            <p className="text-green-200 text-xs">Gestão de Dividendos</p>
          </button>
        </div>

        <div className="flex items-center gap-3">
          <FiltroCorretora modo="header" />
          {mostrarImportar && (
            <div className="relative" ref={menuConfigRef}>
              <button
                type="button"
                onClick={() => setMenuConfigAberto((prev) => !prev)}
                className="flex items-center gap-1.5 bg-green-700 hover:bg-green-600 px-3 py-1.5 rounded-lg text-sm transition-colors"
                aria-expanded={menuConfigAberto}
                aria-haspopup="menu"
              >
                <Settings size={14} />
                <span className="hidden sm:inline">Configurações</span>
                <ChevronDown size={14} className={`transition-transform ${menuConfigAberto ? 'rotate-180' : ''}`} />
              </button>

              {menuConfigAberto && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-64 bg-white text-gray-800 rounded-xl shadow-lg border border-gray-200 py-1.5 z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuConfigAberto(false)
                      navigate('/importar')
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm hover:bg-gray-50 flex items-center gap-3"
                  >
                    <Upload size={15} className="text-green-700 flex-shrink-0" />
                    <div>
                      <div className="font-medium">Importar</div>
                      <div className="text-xs text-gray-500">Operações, aportes e proventos</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuConfigAberto(false)
                      navigate('/importar-dados-b3')
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm hover:bg-gray-50 flex items-center gap-3"
                  >
                    <Database size={15} className="text-blue-700 flex-shrink-0" />
                    <div>
                      <div className="font-medium">Catálogo B3</div>
                      <div className="text-xs text-gray-500">Importar tickers e empresas</div>
                    </div>
                  </button>

                  <div className="my-1 border-t border-gray-100" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuConfigAberto(false)
                      navigate('/configuracoes')
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm hover:bg-gray-50 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-3">
                      <Calendar size={15} className="text-purple-700 flex-shrink-0" />
                      <div>
                        <div className="font-medium">Preferências e IA</div>
                        <div className="text-xs text-gray-500">Dias de dividendos e API Key</div>
                      </div>
                    </div>
                    <span className="text-xs font-semibold bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full">
                      {diasBusca}d
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
          <span className="text-green-200 text-xs hidden md:block">{user?.email}</span>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 bg-green-700 hover:bg-green-600 px-3 py-1.5 rounded-lg text-xs"
          >
            <LogOut size={14} /> Sair
          </button>
        </div>
      </div>

      {/* Linha de navegação */}
      <nav className="max-w-7xl mx-auto px-4 overflow-x-auto">
        <div className="flex gap-1">
          {NAV_ITEMS.map(({ path, label, icon: Icon }) => (
            <button
              key={path}
              onClick={() => navigate(path)}
              className={`flex items-center gap-2 px-4 py-3 text-sm whitespace-nowrap border-b-2 transition-colors ${
                isAtivo(path)
                  ? 'border-white text-white font-semibold'
                  : 'border-transparent text-green-200 hover:text-white hover:border-green-400'
              }`}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
      </nav>

      {/* Título e subtítulo da página atual */}
      {(titulo || subtitulo || acoes) && (
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between flex-wrap gap-4">
          <div>
            {titulo && <h2 className="text-2xl font-bold">{titulo}</h2>}
            {subtitulo && <p className="text-green-200 text-sm mt-1">{subtitulo}</p>}
          </div>
          {acoes && <div className="flex items-center gap-2">{acoes}</div>}
        </div>
      )}
    </header>
  )
}
