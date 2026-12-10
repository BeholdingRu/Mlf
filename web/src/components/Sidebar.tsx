import { useEffect, useRef, useState } from 'react'
import { WeightWidget } from './WeightWidget'
import type { CabinetTab } from '../lib/types'

type SidebarProps = {
  tab: CabinetTab
  onTab: (tab: CabinetTab) => void
  onOpenSettings: () => void
  trainingStatus: 'planned' | 'completed' | null
  hasIncompleteDailyTasks: boolean
}

const NAV: { id: CabinetTab; label: string }[] = [
  { id: 'daily', label: 'Ежедневные задачи' },
  { id: 'calories', label: 'Учет калорий' },
  { id: 'training', label: 'Тренировки' },
  { id: 'path', label: 'Путь' },
  { id: 'all', label: 'Статистика' },
  { id: 'diary', label: 'Дневник' },
]

const MOBILE_SIDEBAR_OPEN_STORAGE_KEY = 'mlf:mobile-sidebar-open'
const MOBILE_SIDEBAR_QUERY = '(max-width: 768px)'

export function Sidebar({
  tab,
  onTab,
  onOpenSettings,
  trainingStatus,
  hasIncompleteDailyTasks,
}: SidebarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(
    () => window.sessionStorage.getItem(MOBILE_SIDEBAR_OPEN_STORAGE_KEY) === 'true',
  )
  const sidebarRef = useRef<HTMLElement>(null)
  const currentTab = NAV.find((item) => item.id === tab) ?? NAV[0]
  const needsAttention = (item: CabinetTab) => (
    (item === 'daily' && hasIncompleteDailyTasks)
    || (item === 'training' && trainingStatus === 'planned')
  )

  const handleTabClick = (nextTab: CabinetTab) => {
    if (
      nextTab === tab
      && mobileMenuOpen
      && window.matchMedia(MOBILE_SIDEBAR_QUERY).matches
    ) {
      setMobileMenuOpen(false)
      return
    }

    onTab(nextTab)
  }

  const renderNavLabel = (item: { id: CabinetTab; label: string }) => (
    <span className={`nav-label-content${needsAttention(item.id) ? ' nav-label-alert' : ''}`}>
      {item.label}
      {item.id === 'training' && trainingStatus && (
        <span
          className={trainingStatus === 'completed' ? 'nav-training-status completed' : 'nav-training-status'}
          role="img"
          aria-label={trainingStatus === 'completed'
            ? 'Все тренировки на сегодня выполнены'
            : 'На сегодня запланирована тренировка'}
        >
          {trainingStatus === 'completed' ? '✓' : ''}
        </span>
      )}
    </span>
  )

  useEffect(() => {
    window.sessionStorage.setItem(MOBILE_SIDEBAR_OPEN_STORAGE_KEY, String(mobileMenuOpen))
  }, [mobileMenuOpen])

  useEffect(() => {
    const sidebar = sidebarRef.current
    if (!sidebar) return

    const keepDesktopSidebarFixed = (event: WheelEvent) => {
      if (!window.matchMedia('(min-width: 1025px)').matches) return
      event.preventDefault()
      event.stopPropagation()
    }

    sidebar.addEventListener('wheel', keepDesktopSidebarFixed, { passive: false })
    return () => sidebar.removeEventListener('wheel', keepDesktopSidebarFixed)
  }, [])

  return (
    <aside
      ref={sidebarRef}
      className={`sidebar${mobileMenuOpen ? ' mobile-menu-open' : ''}`}
    >
      <div className="mobile-sidebar-bar">
        <button
          type="button"
          className="mobile-sidebar-toggle"
          onClick={() => setMobileMenuOpen((open) => !open)}
          aria-expanded={mobileMenuOpen}
          aria-controls="sidebar-navigation"
        >
          <span aria-hidden="true">☰</span>
          {renderNavLabel(currentTab)}
          <span aria-hidden="true">{mobileMenuOpen ? '⌃' : '⌄'}</span>
        </button>
        <button
          type="button"
          className="mobile-page-refresh"
          onClick={() => window.location.reload()}
          aria-label="Обновить страницу"
          title="Обновить страницу"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>
      </div>
      <div id="sidebar-navigation" className="sidebar-content">
        <div className="sidebar-primary-controls">
          <WeightWidget />
          <button
            type="button"
            className="primary settings-button sidebar-settings-button"
            onClick={onOpenSettings}
            aria-label="Настройки"
            title="Настройки"
          >
            <span aria-hidden="true">⚙</span>
          </button>
        </div>
        <nav>
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={tab === item.id ? 'nav-item active' : 'nav-item'}
              onClick={() => handleTabClick(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
            >
              {renderNavLabel(item)}
            </button>
          ))}
        </nav>
      </div>
    </aside>
  )
}
