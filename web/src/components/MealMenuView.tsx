import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Feature, SheetData } from 'write-excel-file/browser'
import { useData } from '../hooks/useData'
import { useNutritionCalendarStatus } from '../hooks/useNutritionCalendarStatus'
import {
  DEFAULT_PRODUCT_CATEGORY,
  PRODUCT_CATEGORIES,
  type ProductCategory,
} from '../lib/product-categories'
import type {
  SavedMeal,
  SavedMealFilter,
  SavedMealItem,
  SavedMealPlan,
  SavedProduct,
} from '../lib/types'
import { isoDateInTimeZone, localISODate, parseISODate } from '../lib/dates'
import {
  getMealGroupIdentifier,
  normalizeMealGroupIdentifier,
} from '../lib/saved-meal-groups'
import { ExternalMealEditor } from './ExternalMealEditor'
import { ExternalMealCard } from './ExternalMealCard'
import { combinePlanNutrition, externalMealToFood, getExternalShopping, validateFoodBatch } from '../lib/external-meals'
import type { ExternalMealPlanInput } from '../lib/types'

const MENU_MONTHS = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
]
const MENU_WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const MENU_NAME_COLLATOR = new Intl.Collator('ru-RU', {
  sensitivity: 'base',
  numeric: true,
})
const MEAL_FILTER_LABEL_MAX_LENGTH = 8

type MealProductDraft = {
  productName: string
  weightGrams: string
  caloriesPer100g: string
  proteinsPer100g: string
  fatsPer100g: string
  carbohydratesPer100g: string
  category: ProductCategory
}

type DraftMealItem = SavedMealItem & {
  draftId: string
  weightInput: string
}

type NutritionTotals = {
  weight: number
  calories: number
  proteins: number
  fats: number
  carbohydrates: number
}

type SavedMealGroup = {
  key: string
  identifier: string | null
  meals: SavedMeal[]
}

type MealMenuFilter = 'groups' | `filter:${string}`

type SavedMealGroupDraft = {
  id: string
  name: string
  items: DraftMealItem[]
  filter_id: string | null
}

type SavedMealGroupProductDraft = {
  productId: string
  weightInput: string
}

type PlannedMealFilterInfo = {
  filters: SavedMealFilter[]
  groupingFilter: SavedMealFilter | null
}

type PlannedMealDisplayGroup = {
  key: string
  filter: SavedMealFilter | null
  plans: SavedMealPlan[]
}

type ShoppingListResult = {
  omitted?: string[]
  from: string
  to: string
  items: Array<{
    productId: string
    name: string
    weightGrams: number
  }>
}

type ImportedShoppingValues = {
  purchaseWeight?: number
  price?: number
  note?: string
  backgroundColors?: Partial<Record<number, string>>
}

const HIDDEN_PRODUCT_ID_COLUMN_INDEX = 6
const MAX_SHOPPING_IMPORT_FILE_SIZE = 10 * 1024 * 1024
const MAX_SHOPPING_IMPORT_ENTRY_COUNT = 500
const MAX_SHOPPING_IMPORT_UNCOMPRESSED_SIZE = 50 * 1024 * 1024
const HIDE_PRODUCT_ID_COLUMN_FEATURE: Feature<File | Blob | ArrayBuffer> = {
  files: {
    transform: {
      'xl/worksheets/sheet{id}.xml': {
        transformElementAttributes(tagName, attributes, index) {
          if (tagName === 'col' && index === HIDDEN_PRODUCT_ID_COLUMN_INDEX) {
            return { ...attributes, hidden: 1 }
          }
          return attributes
        },
      },
    },
  },
}

const XLSX_INDEXED_COLORS = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080',
]

function applyColorTint(hexColor: string, tint: number): string {
  const channels = [0, 2, 4].map((offset) => Number.parseInt(hexColor.slice(offset, offset + 2), 16))
  const tinted = channels.map((channel) => Math.round(
    tint < 0 ? channel * (1 + tint) : channel * (1 - tint) + 255 * tint,
  ))
  return tinted.map((channel) => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, '0')).join('').toUpperCase()
}

async function readShoppingCellBackgrounds(file: File): Promise<Map<number, Partial<Record<number, string>>>> {
  const { strFromU8, unzipSync } = await import('fflate')
  let entryCount = 0
  let uncompressedSize = 0
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(entry) {
      entryCount += 1
      uncompressedSize += entry.originalSize
      if (
        entryCount > MAX_SHOPPING_IMPORT_ENTRY_COUNT
        || uncompressedSize > MAX_SHOPPING_IMPORT_UNCOMPRESSED_SIZE
      ) {
        throw new Error('Excel-файл слишком большой или содержит слишком много данных')
      }
      return entry.name === 'xl/workbook.xml'
        || entry.name === 'xl/_rels/workbook.xml.rels'
        || entry.name === 'xl/styles.xml'
        || entry.name === 'xl/theme/theme1.xml'
        || /^xl\/worksheets\/[^/]+\.xml$/u.test(entry.name)
    },
  })
  const readXml = (path: string) => {
    const contents = archive[path]
    if (!contents) return null
    return new DOMParser().parseFromString(strFromU8(contents), 'application/xml')
  }
  const getElements = (document: Document | Element, localName: string) => (
    Array.from(document.getElementsByTagNameNS('*', localName))
  )

  const themeDocument = readXml('xl/theme/theme1.xml')
  const themeColorOrder = [
    'lt1', 'dk1', 'lt2', 'dk2',
    'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6',
    'hlink', 'folHlink',
  ]
  const colorScheme = themeDocument ? getElements(themeDocument, 'clrScheme')[0] : undefined
  const themeColors = themeColorOrder.map((colorName) => {
    const entry = colorScheme
      ? Array.from(colorScheme.children).find((child) => child.localName === colorName)
      : undefined
    const color = entry?.firstElementChild
    return color?.getAttribute('lastClr') ?? color?.getAttribute('val') ?? undefined
  })
  const resolveColor = (color: Element | undefined): string | undefined => {
    if (!color) return undefined
    const rgb = color.getAttribute('rgb')
    let resolved = rgb && /^[0-9a-f]{8}$/i.test(rgb) ? rgb.slice(2) : undefined
    if (!resolved) {
      const indexed = Number(color.getAttribute('indexed'))
      if (Number.isInteger(indexed)) resolved = XLSX_INDEXED_COLORS[indexed]
    }
    if (!resolved) {
      const theme = Number(color.getAttribute('theme'))
      if (Number.isInteger(theme)) resolved = themeColors[theme]
    }
    if (!resolved || !/^[0-9a-f]{6}$/i.test(resolved)) return undefined
    const tint = Number(color.getAttribute('tint'))
    return `#${Number.isFinite(tint) && tint !== 0 ? applyColorTint(resolved, tint) : resolved.toUpperCase()}`
  }

  const stylesDocument = readXml('xl/styles.xml')
  if (!stylesDocument) return new Map()
  const fills = Array.from(getElements(stylesDocument, 'fills')[0]?.children ?? [])
    .filter((element) => element.localName === 'fill')
    .map((fill) => {
      const pattern = getElements(fill, 'patternFill')[0]
      if (!pattern || pattern.getAttribute('patternType') !== 'solid') return undefined
      return resolveColor(getElements(pattern, 'fgColor')[0])
    })
  const styleColors = Array.from(getElements(stylesDocument, 'cellXfs')[0]?.children ?? [])
    .filter((element) => element.localName === 'xf')
    .map((style) => fills[Number(style.getAttribute('fillId') ?? 0)])

  let worksheetPath = 'xl/worksheets/sheet1.xml'
  const workbookDocument = readXml('xl/workbook.xml')
  const relationshipsDocument = readXml('xl/_rels/workbook.xml.rels')
  const shoppingSheet = workbookDocument
    ? getElements(workbookDocument, 'sheet').find((sheet) => sheet.getAttribute('name') === 'Закупки')
    : undefined
  const relationId = shoppingSheet?.getAttribute('r:id')
    ?? shoppingSheet?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
  const relationship = relationshipsDocument && relationId
    ? getElements(relationshipsDocument, 'Relationship').find((item) => item.getAttribute('Id') === relationId)
    : undefined
  const relationshipTarget = relationship?.getAttribute('Target')?.replace(/\\/g, '/')
  if (relationshipTarget) {
    const rawPath = relationshipTarget.startsWith('/')
      ? relationshipTarget.slice(1)
      : relationshipTarget.startsWith('xl/')
        ? relationshipTarget
        : `xl/${relationshipTarget}`
    const pathParts: string[] = []
    for (const part of rawPath.split('/')) {
      if (part === '..') pathParts.pop()
      else if (part && part !== '.') pathParts.push(part)
    }
    worksheetPath = pathParts.join('/')
  }

  const worksheetDocument = readXml(worksheetPath)
  if (!worksheetDocument) return new Map()
  const rowColors = new Map<number, Partial<Record<number, string>>>()
  for (const cell of getElements(worksheetDocument, 'c')) {
    const address = cell.getAttribute('r')?.match(/^([A-Z]+)(\d+)$/i)
    if (!address) continue
    const columnIndex = [...address[1].toUpperCase()].reduce(
      (result, character) => result * 26 + character.charCodeAt(0) - 64,
      0,
    ) - 1
    if (columnIndex < 0 || columnIndex > 5) continue
    const backgroundColor = styleColors[Number(cell.getAttribute('s') ?? 0)]
    if (!backgroundColor) continue
    const rowNumber = Number(address[2])
    rowColors.set(rowNumber, {
      ...rowColors.get(rowNumber),
      [columnIndex]: backgroundColor,
    })
  }
  return rowColors
}

const EMPTY_PRODUCT_DRAFT: MealProductDraft = {
  productName: '',
  weightGrams: '',
  caloriesPer100g: '',
  proteinsPer100g: '',
  fatsPer100g: '',
  carbohydratesPer100g: '',
  category: DEFAULT_PRODUCT_CATEGORY,
}

const EMPTY_GROUP_PRODUCT_DRAFT: SavedMealGroupProductDraft = {
  productId: '',
  weightInput: '',
}

function parseNumber(value: string): number {
  return Number(value.replace(',', '.'))
}

function formatNumber(value: number, fractionDigits = 1): string {
  return new Intl.NumberFormat('ru-RU', {
    maximumFractionDigits: fractionDigits,
    minimumFractionDigits: 0,
  }).format(value)
}

function formatMealFilterLabel(name: string): string {
  const characters = Array.from(name)
  return characters.length > MEAL_FILTER_LABEL_MAX_LENGTH
    ? `${characters.slice(0, MEAL_FILTER_LABEL_MAX_LENGTH).join('')}…`
    : name
}

function normalizeProductName(value: string): string {
  return value.trim().toLocaleLowerCase('ru-RU')
}

function getPlannedMeals(
  plan: SavedMealPlan,
  mealMap: ReadonlyMap<string, SavedMeal>,
  productMap: ReadonlyMap<string, SavedProduct>,
): SavedMeal[] {
  if (plan.product_items?.length) {
    return [{
      id: `planned-product:${plan.id}`,
      user_id: plan.user_id,
      name: plan.product_items.map((item) => (
        productMap.get(item.saved_product_id)?.name ?? 'Удалённый продукт'
      )).join(', '),
      items: plan.product_items,
      filter_id: null,
      created_at: plan.created_at,
    }]
  }
  return plan.saved_meal_ids.flatMap((id) => {
    const meal = mealMap.get(id)
    return meal ? [meal] : []
  })
}

function getAvailableMealFilterId(
  filterId: string | null,
  filters: SavedMealFilter[],
): string | null {
  return filterId && filters.some((filter) => filter.id === filterId) ? filterId : null
}

function normalizeMealDraftFilters(
  drafts: SavedMealGroupDraft[],
  filters: SavedMealFilter[],
): SavedMealGroupDraft[] {
  return drafts.map((draft) => ({
    ...draft,
    filter_id: getAvailableMealFilterId(draft.filter_id, filters),
  }))
}

function matchesMealMenuFilter(
  group: SavedMealGroup,
  filter: MealMenuFilter | null,
): boolean {
  if (filter === null) return true
  if (filter === 'groups') return group.identifier !== null
  if (group.identifier !== null) return false
  return group.meals[0]?.filter_id === filter.slice('filter:'.length)
}

function getCopiedMealName(name: string, savedMeals: SavedMeal[]): string {
  const existingNames = new Set(savedMeals.map((meal) => normalizeProductName(meal.name)))
  // The identifier in parentheses is what joins meals into one group. A copy
  // must start as an independent meal, so do not carry that identifier over.
  const nameWithoutGroupIdentifier = getMealGroupIdentifier(name) === null
    ? name.trim()
    : name.replace(/\s*\([^()]*\)/u, '').trim().replace(/\s{2,}/gu, ' ')
  const baseName = nameWithoutGroupIdentifier || 'Приём пищи'
  let copyNumber = 1

  while (copyNumber < 1_000) {
    const suffix = copyNumber === 1 ? ' — копия' : ` — копия ${copyNumber}`
    const copiedName = `${baseName.slice(0, 120 - suffix.length).trimEnd()}${suffix}`
    if (!existingNames.has(normalizeProductName(copiedName))) return copiedName
    copyNumber += 1
  }

  throw new Error('Не удалось подобрать название для копии приёма пищи')
}

function groupSavedMeals(meals: SavedMeal[]): SavedMealGroup[] {
  const identifierCounts = new Map<string, number>()
  meals.forEach((meal) => {
    const identifier = getMealGroupIdentifier(meal.name)
    if (identifier !== null) {
      const normalizedIdentifier = normalizeMealGroupIdentifier(identifier)
      identifierCounts.set(
        normalizedIdentifier,
        (identifierCounts.get(normalizedIdentifier) ?? 0) + 1,
      )
    }
  })

  const groups: SavedMealGroup[] = []
  const groupIndexes = new Map<string, number>()
  meals.forEach((meal) => {
    const identifier = getMealGroupIdentifier(meal.name)
    const normalizedIdentifier = identifier === null
      ? null
      : normalizeMealGroupIdentifier(identifier)
    if (
      identifier === null
      || normalizedIdentifier === null
      || (identifierCounts.get(normalizedIdentifier) ?? 0) < 2
    ) {
      groups.push({ key: `meal:${meal.id}`, identifier: null, meals: [meal] })
      return
    }

    const key = `group:${normalizedIdentifier}`
    const existingIndex = groupIndexes.get(key)
    if (existingIndex === undefined) {
      groupIndexes.set(key, groups.length)
      groups.push({ key, identifier, meals: [meal] })
      return
    }
    groups[existingIndex].meals.push(meal)
  })

  groups.forEach((group) => {
    group.meals.sort((left, right) => MENU_NAME_COLLATOR.compare(left.name, right.name))
  })

  return groups.sort((left, right) => {
    const leftIsGroup = left.identifier !== null
    const rightIsGroup = right.identifier !== null
    if (leftIsGroup !== rightIsGroup) return leftIsGroup ? -1 : 1

    const leftName = left.identifier ?? left.meals[0]?.name ?? ''
    const rightName = right.identifier ?? right.meals[0]?.name ?? ''
    return MENU_NAME_COLLATOR.compare(leftName, rightName)
  })
}

function MealGroupIcon() {
  return (
    <svg
      className="meal-menu-group-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M10.6 13.4a4.5 4.5 0 0 0 6.4.1l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.7 1.7" />
      <path d="M13.4 10.6a4.5 4.5 0 0 0-6.4-.1l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.7-1.7" />
    </svg>
  )
}

function MealPlanFilterBranch({ side }: { side: 'left' | 'right' }) {
  return (
    <span className={`meal-menu-plan-filter-branch ${side}`} aria-hidden="true">
      <svg viewBox="0 0 28 160" preserveAspectRatio="none" focusable="false">
        <path
          className="meal-menu-plan-filter-branch-stem"
          d="M21 2C16 22 23 40 18 61C13 82 22 103 17 125C14 139 16 149 14 158"
        />
        <path
          className="meal-menu-plan-filter-branch-twig"
          d="M19 25C13 23 8 16 4 8M21 25H28M19 46C13 46 8 52 3 62M18 72C12 70 8 64 4 56M18 72H28M19 94C12 95 8 103 3 113M17 124C11 121 7 114 3 106M17 124H28M16 143C11 143 8 148 5 155"
        />
        <path
          className="meal-menu-plan-filter-branch-leaf"
          d="M4 8C1 6 1 2 5 1C8 3 7 6 4 8ZM3 62C0 60 1 56 5 55C7 58 6 61 3 62ZM3 113C0 110 1 106 5 106C7 109 6 112 3 113ZM3 106C1 103 2 100 6 100C8 103 6 106 3 106ZM5 155C2 153 3 149 7 148C9 151 8 154 5 155Z"
        />
      </svg>
    </span>
  )
}

function MealFiltersIcon() {
  return (
    <svg
      className="meal-menu-filters-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 6h3m4 0h11" />
      <circle cx="8" cy="6" r="2" />
      <path d="M3 12h9m4 0h5" />
      <circle cx="14" cy="12" r="2" />
      <path d="M3 18h5m4 0h9" />
      <circle cx="10" cy="18" r="2" />
    </svg>
  )
}

function MealFilterSelect({
  filters,
  value,
  onChange,
  disabled = false,
  className = '',
  ariaLabel,
}: {
  filters: SavedMealFilter[]
  value: string | null
  onChange: (filterId: string | null) => void
  disabled?: boolean
  className?: string
  ariaLabel?: string
}) {
  return (
    <label className={className}>
      <span>Фильтр</span>
      <select
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value || null)}
        disabled={disabled}
        aria-label={ariaLabel}
      >
        <option value="">Без фильтра</option>
        {filters.map((filter) => (
          <option key={filter.id} value={filter.id}>{filter.name}</option>
        ))}
      </select>
    </label>
  )
}

function MealFilterManagerRow({
  filter,
  onRename,
  onDelete,
}: {
  filter: SavedMealFilter
  onRename: (id: string, name: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
}) {
  const [name, setName] = useState(filter.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    if (name.trim() === filter.name) return
    setBusy(true)
    setError(null)
    try {
      await onRename(filter.id, name)
      setName(name.trim())
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Не удалось переименовать фильтр')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    const confirmed = window.confirm(
      `Удалить фильтр «${filter.name}»? У приёмов пищи с этим фильтром назначение будет снято.`,
    )
    if (!confirmed) return
    setBusy(true)
    setError(null)
    try {
      await onDelete(filter.id)
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Не удалось удалить фильтр')
      setBusy(false)
    }
  }

  return (
    <div className="meal-menu-filter-manager-entry">
      <div className="meal-menu-filter-manager-row">
        <input
          type="text"
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
          maxLength={60}
          disabled={busy}
          aria-label={`Название фильтра «${filter.name}»`}
        />
        <button
          type="button"
          className="ghost"
          onClick={() => void save()}
          disabled={busy || !name.trim() || name.trim() === filter.name}
        >
          Сохранить
        </button>
        <button
          type="button"
          className="danger"
          onClick={() => void remove()}
          disabled={busy}
        >
          Удалить
        </button>
      </div>
      {error && <p className="meal-menu-error" role="alert">{error}</p>}
    </div>
  )
}

function MealFiltersModal({
  filters,
  onAdd,
  onRename,
  onDelete,
  onRefresh,
  onClose,
}: {
  filters: SavedMealFilter[]
  onAdd: (name: string) => Promise<void>
  onRename: (id: string, name: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onRefresh: () => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const atLimit = filters.length >= 6

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const add = async () => {
    if (!name.trim()) {
      setError('Введите название фильтра')
      return
    }
    setAdding(true)
    setError(null)
    try {
      await onAdd(name)
      setName('')
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : 'Не удалось добавить фильтр')
    } finally {
      setAdding(false)
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    setError(null)
    try {
      await onRefresh()
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : 'Не удалось обновить фильтры')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="modal-overlay meal-menu-filter-manager-overlay" role="presentation" onClick={onClose}>
      <section
        id="meal-menu-filter-manager-modal"
        className="modal-content meal-menu-filter-manager-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="meal-menu-filter-manager-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="meal-menu-filter-manager-head">
          <div>
            <h3 id="meal-menu-filter-manager-title">Фильтры приёмов пищи</h3>
            <p>{filters.length} из 6</p>
          </div>
          <button type="button" className="icon-close" onClick={onClose} aria-label="Закрыть фильтры">
            ×
          </button>
        </header>
        <div className="meal-menu-filter-manager-addition">
          <label>
            <span>Новый фильтр</span>
            <input
              type="text"
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.repeat || adding || refreshing || atLimit) return
                event.preventDefault()
                void add()
              }}
              maxLength={60}
              disabled={adding || refreshing || atLimit}
              placeholder="Например, После тренировки"
              autoFocus
            />
          </label>
          <button
            type="button"
            className="primary"
            onClick={() => void add()}
            disabled={adding || refreshing || atLimit || !name.trim()}
          >
            {adding ? 'Добавление…' : 'Добавить'}
          </button>
        </div>
        {atLimit && (
          <div className="meal-menu-filter-manager-limit-row">
            <p className="meal-menu-filter-manager-limit">Создано максимальное количество фильтров.</p>
            <button type="button" className="ghost" onClick={() => void refresh()} disabled={refreshing}>
              {refreshing ? 'Обновление…' : 'Обновить список'}
            </button>
          </div>
        )}
        {error && <p className="meal-menu-error" role="alert">{error}</p>}
        <div className="meal-menu-filter-manager-list">
          {filters.length === 0 ? (
            <p className="empty">Пользовательских фильтров пока нет.</p>
          ) : filters.map((filter) => (
            <MealFilterManagerRow
              key={filter.id}
              filter={filter}
              onRename={onRename}
              onDelete={onDelete}
            />
          ))}
        </div>
        <div className="meal-menu-filter-manager-actions">
          <button type="button" className="ghost" onClick={onClose}>Закрыть</button>
        </div>
      </section>
    </div>
  )
}

function getItemNutrition(item: SavedMealItem, product: SavedProduct): NutritionTotals {
  const multiplier = item.weight_grams / 100
  return {
    weight: item.weight_grams,
    calories: product.calories_per_100g * multiplier,
    proteins: product.proteins_per_100g * multiplier,
    fats: product.fats_per_100g * multiplier,
    carbohydrates: product.carbohydrates_per_100g * multiplier,
  }
}

function getMealTotals(
  items: SavedMealItem[],
  productMap: ReadonlyMap<string, SavedProduct>,
): { totals: NutritionTotals; hasMissingProduct: boolean } {
  let hasMissingProduct = false
  const totals = items.reduce<NutritionTotals>((currentTotals, item) => {
    const product = productMap.get(item.saved_product_id)
    if (!product) {
      hasMissingProduct = true
      return {
        ...currentTotals,
        weight: currentTotals.weight + item.weight_grams,
      }
    }

    const nutrition = getItemNutrition(item, product)
    return {
      weight: currentTotals.weight + nutrition.weight,
      calories: currentTotals.calories + nutrition.calories,
      proteins: currentTotals.proteins + nutrition.proteins,
      fats: currentTotals.fats + nutrition.fats,
      carbohydrates: currentTotals.carbohydrates + nutrition.carbohydrates,
    }
  }, {
    weight: 0,
    calories: 0,
    proteins: 0,
    fats: 0,
    carbohydrates: 0,
  })

  return { totals, hasMissingProduct }
}

function MealNutritionInline({
  items,
  productMap,
}: {
  items: SavedMealItem[]
  productMap: ReadonlyMap<string, SavedProduct>
}) {
  const { totals, hasMissingProduct } = getMealTotals(items, productMap)

  return (
    <span className="meal-menu-inline-nutrition" aria-label="КБЖУ приёма пищи">
      {hasMissingProduct ? 'КБЖУ: —' : (
        <>
          <span>{formatNumber(totals.calories, 0)} ккал</span>
          <span>Б <span className="macro-protein">{formatNumber(totals.proteins)}</span> г</span>
          <span>Ж <span className="macro-fat">{formatNumber(totals.fats)}</span> г</span>
          <span>У <span className="macro-carbohydrate">{formatNumber(totals.carbohydrates)}</span> г</span>
        </>
      )}
    </span>
  )
}

function MealItemsTable({
  items,
  productMap,
  onRemove,
  onWeightChange,
  editingDisabled = false,
  mobileWeightFirst = false,
  caption,
}: {
  items: Array<SavedMealItem | DraftMealItem>
  productMap: ReadonlyMap<string, SavedProduct>
  onRemove?: (draftId: string) => void
  onWeightChange?: (draftId: string, value: string) => void
  editingDisabled?: boolean
  mobileWeightFirst?: boolean
  caption: string
}) {
  const { totals, hasMissingProduct } = getMealTotals(items, productMap)
  const weightTexts = items.map((item) => (
    'weightInput' in item && typeof item.weightInput === 'string'
      ? item.weightInput.trim() || '0'
      : formatNumber(item.weight_grams)
  ))
  const totalWeightText = formatNumber(totals.weight)
  const longestWeightTextLength = Math.max(
    3,
    totalWeightText.length,
    ...weightTexts.map((value) => value.length),
  )
  const tableStyle = mobileWeightFirst
    ? { '--meal-menu-weight-character-count': longestWeightTextLength } as CSSProperties
    : undefined

  const renderStaticWeight = (value: string) => (
    <span className="meal-menu-table-weight-value">
      <span className="meal-menu-table-weight-number">{value}</span>
      <span className="meal-menu-table-weight-unit">г</span>
    </span>
  )

  return (
    <div className="meal-menu-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table
        className={`meal-menu-table${mobileWeightFirst ? ' meal-menu-table-mobile-weight-first' : ''}`}
        aria-label={caption}
        style={tableStyle}
      >
        <thead>
          <tr>
            {mobileWeightFirst && <th className="meal-menu-mobile-weight-column" scope="col">Вес</th>}
            <th className="meal-menu-product-column" scope="col">Продукт</th>
            <th
              className={mobileWeightFirst ? 'meal-menu-desktop-weight-column' : undefined}
              scope="col"
            >
              Вес
            </th>
            <th scope="col" aria-label="Калории">
              <span className="meal-menu-table-heading-full">Калории</span>
              <span className="meal-menu-table-heading-compact" aria-hidden="true">Ккал</span>
            </th>
            <th scope="col" aria-label="Белки">
              <span className="meal-menu-table-heading-full">Белки</span>
              <span className="meal-menu-table-heading-compact" aria-hidden="true">Б</span>
            </th>
            <th scope="col" aria-label="Жиры">
              <span className="meal-menu-table-heading-full">Жиры</span>
              <span className="meal-menu-table-heading-compact" aria-hidden="true">Ж</span>
            </th>
            <th scope="col" aria-label="Углеводы">
              <span className="meal-menu-table-heading-full">Углеводы</span>
              <span className="meal-menu-table-heading-compact" aria-hidden="true">У</span>
            </th>
            {onRemove && <th scope="col" aria-label="Действия" />}
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => {
            const product = productMap.get(item.saved_product_id)
            const nutrition = product ? getItemNutrition(item, product) : null
            const draftId = 'draftId' in item ? item.draftId : null
            const productName = product?.name ?? 'Удалённый продукт'
            const renderWeight = () => (
              draftId && onWeightChange && 'weightInput' in item ? (
                <span className="meal-menu-table-weight-value meal-menu-table-weight-value-editing">
                  <input
                    type="number"
                    className="meal-menu-table-weight-input"
                    value={item.weightInput}
                    onChange={(event) => onWeightChange(draftId, event.target.value)}
                    min="0.1"
                    step="0.1"
                    inputMode="decimal"
                    disabled={editingDisabled}
                    aria-label={`Вес продукта «${productName}», г`}
                  />
                  <span className="meal-menu-table-weight-unit" aria-hidden="true">г</span>
                </span>
              ) : renderStaticWeight(formatNumber(item.weight_grams))
            )

            return (
              <tr key={draftId ?? `${item.saved_product_id}-${index}`}>
                {mobileWeightFirst && (
                  <td className="meal-menu-mobile-weight-column">{renderWeight()}</td>
                )}
                <th className="meal-menu-product-column" scope="row">{productName}</th>
                <td className={mobileWeightFirst ? 'meal-menu-desktop-weight-column' : undefined}>
                  {renderWeight()}
                </td>
                <td>{nutrition ? `${formatNumber(nutrition.calories, 0)} ккал` : '—'}</td>
                <td>{nutrition ? `${formatNumber(nutrition.proteins)} г` : '—'}</td>
                <td>{nutrition ? `${formatNumber(nutrition.fats)} г` : '—'}</td>
                <td>{nutrition ? `${formatNumber(nutrition.carbohydrates)} г` : '—'}</td>
                {onRemove && (
                  <td className="meal-menu-table-action">
                    <button
                      type="button"
                      className="delete-button meal-menu-remove-product"
                      onClick={() => draftId && onRemove(draftId)}
                      disabled={editingDisabled}
                      aria-label={`Убрать ${productName} из приёма пищи`}
                      title="Убрать продукт"
                    >
                      ×
                    </button>
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="meal-menu-total-row">
            {mobileWeightFirst && (
              <td className="meal-menu-mobile-weight-column">{renderStaticWeight(totalWeightText)}</td>
            )}
            <th className="meal-menu-product-column" scope="row">Итого</th>
            <td className={mobileWeightFirst ? 'meal-menu-desktop-weight-column' : undefined}>
              {renderStaticWeight(totalWeightText)}
            </td>
            <td>{hasMissingProduct ? '—' : `${formatNumber(totals.calories, 0)} ккал`}</td>
            <td>{hasMissingProduct ? '—' : `${formatNumber(totals.proteins)} г`}</td>
            <td>{hasMissingProduct ? '—' : `${formatNumber(totals.fats)} г`}</td>
            <td>{hasMissingProduct ? '—' : `${formatNumber(totals.carbohydrates)} г`}</td>
            {onRemove && <td />}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function MealGroupTotals({
  meals,
  identifier,
  productMap,
}: {
  meals: SavedMeal[]
  identifier: string
  productMap: ReadonlyMap<string, SavedProduct>
}) {
  const { totals, hasMissingProduct } = getMealTotals(
    meals.flatMap((meal) => meal.items),
    productMap,
  )

  return (
    <section
      className="meal-menu-group-total"
      aria-label={`Общие КБЖУ группы (${identifier})`}
    >
      <strong>Общие КБЖУ</strong>
      <dl>
        <div>
          <dt>Калории</dt>
          <dd>{hasMissingProduct ? '—' : `${formatNumber(totals.calories, 0)} ккал`}</dd>
        </div>
        <div>
          <dt>Белки</dt>
          <dd><span className="macro-protein">{hasMissingProduct ? '—' : formatNumber(totals.proteins)}</span>{!hasMissingProduct && ' г'}</dd>
        </div>
        <div>
          <dt>Жиры</dt>
          <dd><span className="macro-fat">{hasMissingProduct ? '—' : formatNumber(totals.fats)}</span>{!hasMissingProduct && ' г'}</dd>
        </div>
        <div>
          <dt>Углеводы</dt>
          <dd><span className="macro-carbohydrate">{hasMissingProduct ? '—' : formatNumber(totals.carbohydrates)}</span>{!hasMissingProduct && ' г'}</dd>
        </div>
      </dl>
    </section>
  )
}

function SavedMealCard({
  groupKey,
  meal,
  productMap,
  expanded,
  deleting,
  copying,
  actionsDisabled,
  onToggle,
  onEdit,
  onCopy,
  onDelete,
}: {
  groupKey: string
  meal: SavedMeal
  productMap: ReadonlyMap<string, SavedProduct>
  expanded: boolean
  deleting: boolean
  copying: boolean
  actionsDisabled: boolean
  onToggle: () => void
  onEdit: () => void
  onCopy: () => void
  onDelete: () => void
}) {
  const panelId = `saved-meal-${meal.id}`
  const buttonId = `${panelId}-button`

  return (
    <article
      className={expanded ? 'meal-menu-card expanded' : 'meal-menu-card'}
      data-meal-group-key={groupKey}
    >
      <div className="meal-menu-card-head">
        <button
          id={buttonId}
          type="button"
          className="meal-menu-trigger"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={panelId}
          disabled={deleting}
        >
          <span className="meal-menu-trigger-main">
            <span>{meal.name}</span>
            <MealNutritionInline items={meal.items} productMap={productMap} />
          </span>
          <span className="meal-menu-chevron" aria-hidden="true">{expanded ? '⌃' : '⌄'}</span>
        </button>
        <button
          type="button"
          className="edit-button meal-menu-edit-meal"
          onClick={onEdit}
          disabled={actionsDisabled}
          aria-label={`Редактировать приём пищи «${meal.name}»`}
          title="Редактировать приём пищи"
        >
          ✎
        </button>
        <button
          type="button"
          className="copy-button meal-menu-copy-meal"
          onClick={onCopy}
          disabled={actionsDisabled}
          aria-label={`Создать копию приёма пищи «${meal.name}»`}
          title="Создать копию приёма пищи"
        >
          {copying ? '…' : '⧉'}
        </button>
        <button
          type="button"
          className="delete-button meal-menu-delete-meal"
          onClick={onDelete}
          disabled={actionsDisabled}
          aria-label={`Удалить приём пищи «${meal.name}»`}
          title="Удалить приём пищи"
        >
          {deleting ? '…' : '×'}
        </button>
      </div>
      {expanded && (
        <div id={panelId} className="meal-menu-details" role="region" aria-labelledby={buttonId}>
          <MealItemsTable
            items={meal.items}
            productMap={productMap}
            caption={`Продукты в приёме пищи «${meal.name}»`}
          />
        </div>
      )}
    </article>
  )
}

function PlannerMealEditor({
  meal,
  filters,
  productMap,
  productPlan = false,
  onSave,
  onClose,
}: {
  meal: SavedMeal
  filters: SavedMealFilter[]
  productMap: ReadonlyMap<string, SavedProduct>
  productPlan?: boolean
  onSave: (name: string, items: SavedMealItem[], filterId: string | null) => Promise<void>
  onClose: () => void
}) {
  const addedProductCounter = useRef(0)
  const [name, setName] = useState(meal.name)
  const [filterId, setFilterId] = useState<string | null>(meal.filter_id)
  const [items, setItems] = useState<DraftMealItem[]>(() => meal.items.map((item, index) => ({
    ...item,
    draftId: `${meal.id}-${index}`,
    weightInput: String(item.weight_grams),
  })))
  const [productDraft, setProductDraft] = useState<SavedMealGroupProductDraft>(
    EMPTY_GROUP_PRODUCT_DRAFT,
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const effectiveFilterId = getAvailableMealFilterId(filterId, filters)
  const sortedProducts = useMemo(
    () => [...productMap.values()].sort((left, right) => (
      MENU_NAME_COLLATOR.compare(left.name, right.name)
    )),
    [productMap],
  )

  const addProduct = () => {
    const product = productMap.get(productDraft.productId)
    if (!product) {
      setError('Выберите продукт для добавления')
      return
    }

    const weight = parseNumber(productDraft.weightInput)
    if (!productDraft.weightInput.trim() || !Number.isFinite(weight) || weight <= 0) {
      setError('Укажите вес добавляемого продукта больше нуля')
      return
    }
    if (items.length >= 100) {
      setError('В один приём пищи можно добавить не более 100 продуктов')
      return
    }

    addedProductCounter.current += 1
    setItems((current) => [...current, {
      draftId: `${meal.id}-planner-added-${addedProductCounter.current}`,
      saved_product_id: product.id,
      weight_grams: weight,
      weightInput: String(weight),
    }])
    setProductDraft(EMPTY_GROUP_PRODUCT_DRAFT)
    setError(null)
  }

  const saveMeal = async () => {
    if (!name.trim()) {
      setError('Укажите название приёма пищи')
      return
    }
    if (items.length === 0) {
      setError('В приёме пищи должен остаться хотя бы один продукт')
      return
    }
    if (items.some((item) => {
      const weight = parseNumber(item.weightInput)
      return !item.weightInput.trim() || !Number.isFinite(weight) || weight <= 0
    })) {
      setError('Укажите граммовку больше нуля для каждого продукта')
      return
    }
    if (items.some((item) => !productMap.has(item.saved_product_id))) {
      setError('Один из продуктов был удалён. Уберите его из списка перед сохранением')
      return
    }

    setSaving(true)
    setError(null)
    try {
      await onSave(name.trim(), items.map(({
        draftId: _draftId,
        weightInput,
        ...item
      }) => ({
        ...item,
        weight_grams: parseNumber(weightInput),
      })), effectiveFilterId)
      onClose()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Не удалось сохранить приём пищи')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="meal-menu-plan-editor" aria-label={`Редактирование приёма пищи «${meal.name}»`}>
      {productPlan ? (
        <p className="muted">Вес продукта сохранится для выбранной даты.</p>
      ) : (
        <>
          <label className="meal-menu-plan-editor-name">
            <span>Название приёма пищи</span>
            <input
              type="text"
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
              maxLength={120}
              autoComplete="off"
              disabled={saving}
            />
          </label>
          <MealFilterSelect
            filters={filters}
            value={effectiveFilterId}
            onChange={(value) => {
              setFilterId(value)
              setError(null)
            }}
            disabled={saving}
            className="meal-menu-plan-editor-filter"
            ariaLabel={`Фильтр приёма пищи «${meal.name}»`}
          />
        </>
      )}
      <MealItemsTable
        items={items}
        productMap={productMap}
        mobileWeightFirst
        caption={`Продукты в приёме пищи «${meal.name}»`}
        editingDisabled={saving}
        onWeightChange={(draftId, value) => {
          const parsedWeight = parseNumber(value)
          setItems((current) => current.map((item) => item.draftId === draftId
            ? {
                ...item,
                weightInput: value,
                weight_grams: Number.isFinite(parsedWeight) && parsedWeight > 0
                  ? parsedWeight
                  : 0,
              }
            : item))
          setError(null)
        }}
        onRemove={productPlan ? undefined : (draftId) => {
          setItems((current) => current.filter((item) => item.draftId !== draftId))
          setError(null)
        }}
      />
      {!productPlan && (
        <div className="meal-menu-group-product-addition">
          <label>
            <span>Добавить продукт</span>
            <select
              value={productDraft.productId}
              onChange={(event) => {
                setProductDraft((current) => ({ ...current, productId: event.target.value }))
                setError(null)
              }}
              disabled={saving || sortedProducts.length === 0}
            >
              <option value="">Выберите продукт</option>
              {sortedProducts.map((product) => (
                <option key={product.id} value={product.id}>{product.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Вес, г</span>
            <input
              type="number"
              min="0.1"
              step="0.1"
              inputMode="decimal"
              value={productDraft.weightInput}
              onChange={(event) => {
                setProductDraft((current) => ({ ...current, weightInput: event.target.value }))
                setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.repeat || saving) return
                event.preventDefault()
                addProduct()
              }}
              disabled={saving}
            />
          </label>
          <button
            type="button"
            className="ghost"
            onClick={addProduct}
            disabled={saving || sortedProducts.length === 0}
          >
            Добавить
          </button>
        </div>
      )}
      {error && <p className="meal-menu-error" role="alert">{error}</p>}
      <div className="meal-menu-editor-actions">
        <button type="button" className="primary" onClick={() => void saveMeal()} disabled={saving}>
          {saving ? 'Сохранение…' : 'Сохранить'}
        </button>
        <button type="button" className="ghost" onClick={onClose} disabled={saving}>
          Отмена
        </button>
      </div>
    </section>
  )
}

function PlannerMealGroupEditor({
  meals,
  filters,
  productMap,
  onSave,
  onClose,
}: {
  meals: SavedMeal[]
  filters: SavedMealFilter[]
  productMap: ReadonlyMap<string, SavedProduct>
  onSave: (drafts: SavedMealGroupDraft[]) => Promise<void>
  onClose: () => void
}) {
  const addedProductCounter = useRef(0)
  const [drafts, setDrafts] = useState<SavedMealGroupDraft[]>(() => meals.map((meal) => ({
    id: meal.id,
    name: meal.name,
    filter_id: meal.filter_id,
    items: meal.items.map((item, index) => ({
      ...item,
      draftId: `${meal.id}-${index}`,
      weightInput: String(item.weight_grams),
    })),
  })))
  const [productDrafts, setProductDrafts] = useState<Record<string, SavedMealGroupProductDraft>>(
    () => Object.fromEntries(meals.map((meal) => [meal.id, { ...EMPTY_GROUP_PRODUCT_DRAFT }])),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sortedProducts = useMemo(
    () => [...productMap.values()].sort((left, right) => (
      MENU_NAME_COLLATOR.compare(left.name, right.name)
    )),
    [productMap],
  )

  const addProduct = (mealId: string) => {
    const productDraft = productDrafts[mealId] ?? EMPTY_GROUP_PRODUCT_DRAFT
    const product = productMap.get(productDraft.productId)
    if (!product) {
      setError('Выберите продукт для добавления')
      return
    }

    const weight = parseNumber(productDraft.weightInput)
    if (!productDraft.weightInput.trim() || !Number.isFinite(weight) || weight <= 0) {
      setError('Укажите вес добавляемого продукта больше нуля')
      return
    }
    const mealDraft = drafts.find((draft) => draft.id === mealId)
    if (!mealDraft) return
    if (mealDraft.items.length >= 100) {
      setError('В один приём пищи можно добавить не более 100 продуктов')
      return
    }

    addedProductCounter.current += 1
    setDrafts((current) => current.map((draft) => draft.id === mealId
      ? {
          ...draft,
          items: [...draft.items, {
            draftId: `${mealId}-planner-group-added-${addedProductCounter.current}`,
            saved_product_id: product.id,
            weight_grams: weight,
            weightInput: String(weight),
          }],
        }
      : draft))
    setProductDrafts((current) => ({
      ...current,
      [mealId]: { ...EMPTY_GROUP_PRODUCT_DRAFT },
    }))
    setError(null)
  }

  const saveGroup = async () => {
    if (drafts.some((draft) => !draft.name.trim())) {
      setError('Укажите название каждого приёма пищи')
      return
    }
    if (drafts.some((draft) => draft.items.length === 0)) {
      setError('В каждом приёме пищи должен остаться хотя бы один продукт')
      return
    }
    if (drafts.some((draft) => draft.items.some((item) => {
      const weight = parseNumber(item.weightInput)
      return !item.weightInput.trim() || !Number.isFinite(weight) || weight <= 0
    }))) {
      setError('Укажите граммовку больше нуля для каждого продукта')
      return
    }
    if (drafts.some((draft) => draft.items.some((item) => (
      !productMap.has(item.saved_product_id)
    )))) {
      setError('Один из продуктов был удалён. Уберите его из списка перед сохранением')
      return
    }

    setSaving(true)
    setError(null)
    try {
      await onSave(normalizeMealDraftFilters(drafts, filters))
      onClose()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Не удалось сохранить группу')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="meal-menu-plan-group-editor" aria-label="Редактирование группы приёмов пищи">
      {meals.map((meal) => {
        const draft = drafts.find((item) => item.id === meal.id)
        if (!draft) return null
        const productDraft = productDrafts[meal.id] ?? EMPTY_GROUP_PRODUCT_DRAFT

        return (
          <section key={meal.id} className="meal-menu-group-meal">
            <div className="meal-menu-group-meal-title">
              <input
                className="meal-menu-group-name-input"
                type="text"
                value={draft.name}
                onChange={(event) => {
                  const name = event.target.value
                  setDrafts((current) => current.map((item) => (
                    item.id === meal.id ? { ...item, name } : item
                  )))
                  setError(null)
                }}
                maxLength={120}
                disabled={saving}
                aria-label={`Название приёма пищи «${meal.name}»`}
              />
              <MealNutritionInline items={draft.items} productMap={productMap} />
            </div>
            <MealFilterSelect
              filters={filters}
              value={getAvailableMealFilterId(draft.filter_id, filters)}
              onChange={(filterId) => {
                setDrafts((current) => current.map((item) => (
                  item.id === meal.id ? { ...item, filter_id: filterId } : item
                )))
                setError(null)
              }}
              disabled={saving}
              className="meal-menu-group-filter-field"
              ariaLabel={`Фильтр приёма пищи «${meal.name}»`}
            />
            <MealItemsTable
              items={draft.items}
              productMap={productMap}
              mobileWeightFirst
              caption={`Продукты в приёме пищи «${meal.name}»`}
              editingDisabled={saving}
              onWeightChange={(draftId, value) => {
                const parsedWeight = parseNumber(value)
                setDrafts((current) => current.map((item) => item.id === meal.id
                  ? {
                      ...item,
                      items: item.items.map((product) => product.draftId === draftId
                        ? {
                            ...product,
                            weightInput: value,
                            weight_grams: Number.isFinite(parsedWeight) && parsedWeight > 0
                              ? parsedWeight
                              : 0,
                          }
                        : product),
                    }
                  : item))
                setError(null)
              }}
              onRemove={(draftId) => {
                setDrafts((current) => current.map((item) => item.id === meal.id
                  ? { ...item, items: item.items.filter((product) => product.draftId !== draftId) }
                  : item))
                setError(null)
              }}
            />
            <div className="meal-menu-group-product-addition">
              <label>
                <span>Добавить продукт</span>
                <select
                  value={productDraft.productId}
                  onChange={(event) => {
                    setProductDrafts((current) => ({
                      ...current,
                      [meal.id]: { ...productDraft, productId: event.target.value },
                    }))
                    setError(null)
                  }}
                  disabled={saving || sortedProducts.length === 0}
                >
                  <option value="">Выберите продукт</option>
                  {sortedProducts.map((product) => (
                    <option key={product.id} value={product.id}>{product.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Вес, г</span>
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  inputMode="decimal"
                  value={productDraft.weightInput}
                  onChange={(event) => {
                    setProductDrafts((current) => ({
                      ...current,
                      [meal.id]: { ...productDraft, weightInput: event.target.value },
                    }))
                    setError(null)
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.repeat || saving) return
                    event.preventDefault()
                    addProduct(meal.id)
                  }}
                  disabled={saving}
                />
              </label>
              <button
                type="button"
                className="ghost"
                onClick={() => addProduct(meal.id)}
                disabled={saving || sortedProducts.length === 0}
              >
                Добавить
              </button>
            </div>
          </section>
        )
      })}
      {error && <p className="meal-menu-error" role="alert">{error}</p>}
      <div className="meal-menu-editor-actions">
        <button type="button" className="primary" onClick={() => void saveGroup()} disabled={saving}>
          {saving ? 'Сохранение…' : 'Сохранить группу'}
        </button>
        <button type="button" className="ghost" onClick={onClose} disabled={saving}>
          Отмена
        </button>
      </div>
    </section>
  )
}

function SavedMealGroupCard({
  groupKey,
  identifier,
  meals,
  filters,
  productMap,
  expanded,
  deletingMealId,
  copyingMealId,
  actionsDisabled,
  onToggle,
  onClose,
  onSave,
  onCopy,
  onDelete,
}: {
  groupKey: string
  identifier: string
  meals: SavedMeal[]
  filters: SavedMealFilter[]
  productMap: ReadonlyMap<string, SavedProduct>
  expanded: boolean
  deletingMealId: string | null
  copyingMealId: string | null
  actionsDisabled: boolean
  onToggle: () => void
  onClose: () => void
  onSave: (drafts: SavedMealGroupDraft[]) => Promise<void>
  onCopy: (meal: SavedMeal) => void
  onDelete: (meal: SavedMeal) => void
}) {
  const panelId = useId()
  const buttonId = useId()
  const addedProductCounter = useRef(0)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<SavedMealGroupDraft[]>([])
  const [productDrafts, setProductDrafts] = useState<Record<string, SavedMealGroupProductDraft>>({})
  const sortedProducts = useMemo(
    () => [...productMap.values()].sort((left, right) => (
      MENU_NAME_COLLATOR.compare(left.name, right.name)
    )),
    [productMap],
  )

  const startEditing = () => {
    setDrafts(meals.map((meal) => ({
      id: meal.id,
      name: meal.name,
      filter_id: meal.filter_id,
      items: meal.items.map((item, index) => ({
        ...item,
        draftId: `${meal.id}-${index}`,
        weightInput: String(item.weight_grams),
      })),
    })))
    setProductDrafts(Object.fromEntries(
      meals.map((meal) => [meal.id, { ...EMPTY_GROUP_PRODUCT_DRAFT }]),
    ))
    setEditError(null)
    setEditing(true)
    if (!expanded) onToggle()
  }

  const updateGroupProductDraft = (
    mealId: string,
    field: keyof SavedMealGroupProductDraft,
    value: string,
  ) => {
    setProductDrafts((current) => ({
      ...current,
      [mealId]: {
        ...(current[mealId] ?? EMPTY_GROUP_PRODUCT_DRAFT),
        [field]: value,
      },
    }))
    setEditError(null)
  }

  const addProductToMeal = (mealId: string) => {
    const productDraft = productDrafts[mealId] ?? EMPTY_GROUP_PRODUCT_DRAFT
    const product = productMap.get(productDraft.productId)
    if (!product) {
      setEditError('Выберите продукт для добавления')
      return
    }

    const weight = parseNumber(productDraft.weightInput)
    if (!productDraft.weightInput.trim() || !Number.isFinite(weight) || weight <= 0) {
      setEditError('Укажите вес добавляемого продукта больше нуля')
      return
    }

    const mealDraft = drafts.find((draft) => draft.id === mealId)
    if (!mealDraft) return
    if (mealDraft.items.length >= 100) {
      setEditError('В один приём пищи можно добавить не более 100 продуктов')
      return
    }

    addedProductCounter.current += 1
    setDrafts((current) => current.map((draft) => draft.id === mealId
      ? {
          ...draft,
          items: [...draft.items, {
            draftId: `${mealId}-added-${addedProductCounter.current}`,
            saved_product_id: product.id,
            weight_grams: weight,
            weightInput: String(weight),
          }],
        }
      : draft))
    setProductDrafts((current) => ({
      ...current,
      [mealId]: { ...EMPTY_GROUP_PRODUCT_DRAFT },
    }))
    setEditError(null)
  }

  const saveGroup = async () => {
    if (drafts.some((draft) => !draft.name.trim())) {
      setEditError('Укажите название каждого приёма пищи')
      return
    }
    if (drafts.some((draft) => draft.items.length === 0)) {
      setEditError('В каждом приёме пищи должен остаться хотя бы один продукт')
      return
    }
    if (drafts.some((draft) => draft.items.some((item) => {
      const weight = parseNumber(item.weightInput)
      return !item.weightInput.trim() || !Number.isFinite(weight) || weight <= 0
    }))) {
      setEditError('Укажите граммовку больше нуля для каждого продукта')
      return
    }

    setSaving(true)
    setEditError(null)
    try {
      await onSave(normalizeMealDraftFilters(drafts, filters))
      setEditing(false)
      setProductDrafts({})
      onClose()
    } catch (error) {
      setEditError(error instanceof Error ? error.message : 'Не удалось сохранить группу')
    } finally {
      setSaving(false)
    }
  }

  return (
    <article
      className={expanded ? 'meal-menu-card meal-menu-group-card expanded' : 'meal-menu-card meal-menu-group-card'}
      data-meal-group-key={groupKey}
    >
      <div className="meal-menu-group-card-head">
        <button
          id={buttonId}
          type="button"
          className="meal-menu-trigger meal-menu-group-trigger"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={panelId}
          disabled={Boolean(deletingMealId) || saving}
        >
          <span className="meal-menu-group-label">
            <MealGroupIcon />
            <span className="meal-menu-trigger-main">
              <span>{identifier}</span>
              <MealNutritionInline
                items={meals.flatMap((meal) => meal.items)}
                productMap={productMap}
              />
            </span>
          </span>
          <span className="meal-menu-chevron" aria-hidden="true">{expanded ? '⌃' : '⌄'}</span>
        </button>
        <button
          type="button"
          className="edit-button meal-menu-edit-group"
          onClick={startEditing}
          disabled={actionsDisabled || editing || saving}
          aria-label={`Редактировать группу «${identifier}»`}
          title="Редактировать группу"
        >
          ✎
        </button>
      </div>
      {expanded && (
        <div
          id={panelId}
          className="meal-menu-group-details"
          role="region"
          aria-labelledby={buttonId}
        >
          {meals.map((meal) => {
            const deleting = deletingMealId === meal.id
            const copying = copyingMealId === meal.id
            const draft = drafts.find((item) => item.id === meal.id)
            const productAddition = productDrafts[meal.id] ?? EMPTY_GROUP_PRODUCT_DRAFT
            return (
              <section key={meal.id} className="meal-menu-group-meal">
                <div className="meal-menu-group-meal-head">
                  <div className="meal-menu-group-meal-title">
                    {editing && draft ? (
                      <input
                        className="meal-menu-group-name-input"
                        type="text"
                        value={draft.name}
                        onChange={(event) => {
                          const name = event.target.value
                          setDrafts((current) => current.map((item) => (
                            item.id === meal.id ? { ...item, name } : item
                          )))
                          setEditError(null)
                        }}
                        maxLength={120}
                        disabled={saving}
                        aria-label={`Название приёма пищи «${meal.name}»`}
                      />
                    ) : <h4>{meal.name}</h4>}
                    <MealNutritionInline
                      items={editing && draft ? draft.items : meal.items}
                      productMap={productMap}
                    />
                  </div>
                  {!editing && (
                    <div className="meal-menu-group-meal-actions">
                      <button
                        type="button"
                        className="copy-button meal-menu-group-action"
                        onClick={() => onCopy(meal)}
                        disabled={actionsDisabled}
                        aria-label={`Создать копию приёма пищи «${meal.name}»`}
                        title="Создать копию приёма пищи"
                      >
                        {copying ? '…' : '⧉'}
                      </button>
                      <button
                        type="button"
                        className="delete-button meal-menu-group-action"
                        onClick={() => onDelete(meal)}
                        disabled={actionsDisabled}
                        aria-label={`Удалить приём пищи «${meal.name}»`}
                        title="Удалить приём пищи"
                      >
                        {deleting ? '…' : '×'}
                      </button>
                    </div>
                  )}
                </div>
                {editing && draft && (
                  <MealFilterSelect
                    filters={filters}
                    value={getAvailableMealFilterId(draft.filter_id, filters)}
                    onChange={(filterId) => {
                      setDrafts((current) => current.map((item) => (
                        item.id === meal.id ? { ...item, filter_id: filterId } : item
                      )))
                      setEditError(null)
                    }}
                    disabled={saving}
                    className="meal-menu-group-filter-field"
                    ariaLabel={`Фильтр приёма пищи «${meal.name}»`}
                  />
                )}
                <MealItemsTable
                  items={editing && draft ? draft.items : meal.items}
                  productMap={productMap}
                  caption={`Продукты в приёме пищи «${meal.name}»`}
                  editingDisabled={saving}
                  onWeightChange={editing && draft ? (draftId, value) => {
                    const parsedWeight = parseNumber(value)
                    setDrafts((current) => current.map((item) => (
                      item.id === meal.id
                        ? {
                            ...item,
                            items: item.items.map((product) => product.draftId === draftId
                              ? {
                                  ...product,
                                  weightInput: value,
                                  weight_grams: Number.isFinite(parsedWeight) && parsedWeight > 0
                                    ? parsedWeight
                                    : 0,
                                }
                              : product),
                          }
                        : item
                    )))
                    setEditError(null)
                  } : undefined}
                  onRemove={editing && draft ? (draftId) => {
                    setDrafts((current) => current.map((item) => item.id === meal.id
                      ? { ...item, items: item.items.filter((product) => product.draftId !== draftId) }
                      : item))
                    setEditError(null)
                  } : undefined}
                />
                {editing && draft && (
                  <div className="meal-menu-group-product-addition">
                    <label>
                      <span>Добавить продукт</span>
                      <select
                        value={productAddition.productId}
                        onChange={(event) => updateGroupProductDraft(
                          meal.id,
                          'productId',
                          event.target.value,
                        )}
                        disabled={saving || sortedProducts.length === 0}
                        aria-label={`Продукт для приёма пищи «${meal.name}»`}
                      >
                        <option value="">Выберите продукт</option>
                        {sortedProducts.map((product) => (
                          <option key={product.id} value={product.id}>{product.name}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>Вес, г</span>
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        inputMode="decimal"
                        value={productAddition.weightInput}
                        onChange={(event) => updateGroupProductDraft(
                          meal.id,
                          'weightInput',
                          event.target.value,
                        )}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' || event.repeat || saving) return
                          event.preventDefault()
                          addProductToMeal(meal.id)
                        }}
                        disabled={saving}
                        aria-label={`Вес нового продукта для приёма пищи «${meal.name}»`}
                      />
                    </label>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => addProductToMeal(meal.id)}
                      disabled={saving || sortedProducts.length === 0}
                    >
                      Добавить
                    </button>
                  </div>
                )}
              </section>
            )
          })}
          {editing ? (
            <div className="meal-menu-group-confirmation">
              {editError && <p className="meal-menu-error" role="alert">{editError}</p>}
              <div className="meal-menu-editor-actions">
                <button type="button" className="primary" onClick={() => void saveGroup()} disabled={saving}>
                  {saving ? 'Сохранение…' : 'Подтвердить изменения'}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setEditing(false)
                    setDrafts([])
                    setProductDrafts({})
                    setEditError(null)
                    onClose()
                  }}
                  disabled={saving}
                >
                  Отмена
                </button>
              </div>
            </div>
          ) : (
            <MealGroupTotals
              meals={meals}
              identifier={identifier}
              productMap={productMap}
            />
          )}
        </div>
      )}
    </article>
  )
}

export function MealPlannerView() {
  const {
    externalMealPlans,
    externalMealPlansAvailability,
    externalMealPlansError,
    externalMealPlansBusy,
    refreshExternalMealPlans,
    createExternalMealPlan,
    updateExternalMealPlan,
    deleteExternalMealPlan,
    profile,
    savedProducts,
    savedMeals,
    savedMealFilters,
    savedMealPlans,
    logFoodsToday,
    scheduleSavedMeals,
    updateSavedMealPlanProducts,
    updateSavedMeal,
    updateSavedMeals,
    ungroupSavedMealPlan,
    regroupSavedMealPlans,
    deleteSavedMealPlan,
  } = useData()
  const profileToday = isoDateInTimeZone(profile?.time_zone)
  const [selectedPlanDate, setSelectedPlanDate] = useState(() => profileToday)
  const [visiblePlanMonth, setVisiblePlanMonth] = useState(() => {
    const today = parseISODate(profileToday)
    return new Date(today.getFullYear(), today.getMonth(), 1)
  })
  const { datesWithMissedTasks, datesWithModerateCalorieOverrun, excludedNutritionDates } = useNutritionCalendarStatus(
    localISODate(new Date(visiblePlanMonth.getFullYear(), visiblePlanMonth.getMonth(), 1)),
    localISODate(new Date(visiblePlanMonth.getFullYear(), visiblePlanMonth.getMonth() + 1, 0)),
  )
  const [selectedPlanGroupKeys, setSelectedPlanGroupKeys] = useState<string[]>([])
  const [selectedPlanProductWeights, setSelectedPlanProductWeights] = useState<Record<string, string>>({})
  const [planPickerOpen, setPlanPickerOpen] = useState(false)
  const [planPickerFilter, setPlanPickerFilter] = useState<MealMenuFilter | 'products' | null>(null)
  const [planProductSearch, setPlanProductSearch] = useState('')
  const [planBusy, setPlanBusy] = useState(false)
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null)
  const [expandedPlanId, setExpandedPlanId] = useState<string | null>(null)
  const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null)
  const [ungroupingPlanId, setUngroupingPlanId] = useState<string | null>(null)
  const [regroupingGroupKey, setRegroupingGroupKey] = useState<string | null>(null)
  const [copyingToConsumption, setCopyingToConsumption] = useState(false)
  const copyInFlightRef = useRef(false)
  const [externalEditor, setExternalEditor] = useState<{ id?: string; initial: ExternalMealPlanInput } | null>(null)
  const [planError, setPlanError] = useState<string | null>(null)
  const [planNotice, setPlanNotice] = useState<string | null>(null)
  const [shoppingRangeOpen, setShoppingRangeOpen] = useState(false)
  const [shoppingFrom, setShoppingFrom] = useState(() => profileToday)
  const [shoppingTo, setShoppingTo] = useState(() => profileToday)
  const [shoppingCalendarPickingEnd, setShoppingCalendarPickingEnd] = useState(false)
  const [shoppingError, setShoppingError] = useState<string | null>(null)
  const [shoppingResult, setShoppingResult] = useState<ShoppingListResult | null>(null)
  const [shoppingExportError, setShoppingExportError] = useState<string | null>(null)
  const [exportingShoppingList, setExportingShoppingList] = useState(false)
  const [shoppingImportInfoOpen, setShoppingImportInfoOpen] = useState(false)
  const shoppingImportInfoId = useId()
  const shoppingImportInputRef = useRef<HTMLInputElement>(null)

  const sortedMeals = useMemo(
    () => [...savedMeals].sort((left, right) => right.created_at.localeCompare(left.created_at)),
    [savedMeals],
  )
  const mealGroups = useMemo(() => groupSavedMeals(sortedMeals), [sortedMeals])
  const planMealFilterOptions = useMemo(() => [
    { id: 'products' as const, label: 'Продукты' },
    { id: 'groups' as MealMenuFilter, label: 'Группы' },
    ...savedMealFilters.map((filter) => ({
      id: `filter:${filter.id}` as MealMenuFilter,
      label: filter.name,
    })),
  ], [savedMealFilters])
  const effectivePlanPickerFilter = planPickerFilter?.startsWith('filter:')
    && !savedMealFilters.some((filter) => `filter:${filter.id}` === planPickerFilter)
    ? null
    : planPickerFilter
  const visiblePlanMealGroups = useMemo(
    () => effectivePlanPickerFilter === 'products'
      ? []
      : mealGroups.filter((group) => matchesMealMenuFilter(group, effectivePlanPickerFilter)),
    [effectivePlanPickerFilter, mealGroups],
  )
  const selectedPlanGroupKeySet = useMemo(
    () => new Set(selectedPlanGroupKeys),
    [selectedPlanGroupKeys],
  )
  const selectedPlanGroups = useMemo(
    () => mealGroups.filter((group) => selectedPlanGroupKeySet.has(group.key)),
    [mealGroups, selectedPlanGroupKeySet],
  )
  const selectedPlanGroup = selectedPlanGroups.length === 1 ? selectedPlanGroups[0] : null
  const sortedPlanProducts = useMemo(
    () => [...savedProducts].sort((left, right) => MENU_NAME_COLLATOR.compare(left.name, right.name)),
    [savedProducts],
  )
  const visiblePlanProducts = useMemo(() => {
    const query = normalizeProductName(planProductSearch)
    return sortedPlanProducts.filter((product) => normalizeProductName(product.name).includes(query))
  }, [planProductSearch, sortedPlanProducts])
  const selectedPlanProducts = useMemo(
    () => sortedPlanProducts.filter((product) => Object.hasOwn(selectedPlanProductWeights, product.id)),
    [selectedPlanProductWeights, sortedPlanProducts],
  )
  const selectedPlanItemCount = selectedPlanGroups.length + selectedPlanProducts.length
  const plannedDates = useMemo(
    () => new Set([...savedMealPlans, ...externalMealPlans].map((plan) => plan.planned_on)),
    [savedMealPlans, externalMealPlans],
  )
  const selectedDatePlans = useMemo(
    () => savedMealPlans.filter((plan) => plan.planned_on === selectedPlanDate),
    [savedMealPlans, selectedPlanDate],
  )
  const selectedExternalMeals = useMemo(() => externalMealPlans.filter((meal) => meal.planned_on === selectedPlanDate), [externalMealPlans, selectedPlanDate])
  const selectedDatePlanCount = selectedDatePlans.length + selectedExternalMeals.length
  const savedProductMap = useMemo(
    () => new Map(savedProducts.map((product) => [product.id, product])),
    [savedProducts],
  )
  const savedMealMap = useMemo(
    () => new Map(savedMeals.map((meal) => [meal.id, meal])),
    [savedMeals],
  )
  const savedMealFilterMap = useMemo(
    () => new Map(savedMealFilters.map((filter) => [filter.id, filter])),
    [savedMealFilters],
  )
  const selectedDatePlanFilterInfo = useMemo(() => new Map(
    selectedDatePlans.map((plan): [string, PlannedMealFilterInfo] => {
      const meals = plan.saved_meal_ids.map((mealId) => savedMealMap.get(mealId) ?? null)
      const filters = [...new Map(meals.flatMap((meal) => {
        const filter = meal?.filter_id ? savedMealFilterMap.get(meal.filter_id) : null
        return filter ? [[filter.id, filter] as const] : []
      })).values()]
      const firstFilterId = meals[0]?.filter_id ?? null
      const allMealsShareFilter = meals.length === plan.saved_meal_ids.length
        && firstFilterId !== null
        && meals.every((meal) => meal?.filter_id === firstFilterId)
      const groupingFilter = allMealsShareFilter
        ? savedMealFilterMap.get(firstFilterId) ?? null
        : null

      return [plan.id, { filters, groupingFilter }]
    }),
  ), [savedMealFilterMap, savedMealMap, selectedDatePlans])
  const selectedDatePlanDisplayGroups = useMemo(() => {
    const groups: PlannedMealDisplayGroup[] = []
    const filterGroupIndexes = new Map<string, number>()

    selectedDatePlans.forEach((plan) => {
      const filter = selectedDatePlanFilterInfo.get(plan.id)?.groupingFilter ?? null
      if (!filter) {
        groups.push({ key: `plan:${plan.id}`, filter: null, plans: [plan] })
        return
      }

      const existingIndex = filterGroupIndexes.get(filter.id)
      if (existingIndex === undefined) {
        filterGroupIndexes.set(filter.id, groups.length)
        groups.push({ key: `filter:${filter.id}`, filter, plans: [plan] })
        return
      }
      groups[existingIndex].plans.push(plan)
    })

    return groups
  }, [selectedDatePlanFilterInfo, selectedDatePlans])
  const selectedDatePlanNutrition = useMemo(() => new Map(
    selectedDatePlans.map((plan) => {
      const meals = getPlannedMeals(plan, savedMealMap, savedProductMap)
      const nutrition = getMealTotals(
        meals.flatMap((meal) => meal.items),
        savedProductMap,
      )
      return [plan.id, {
        ...nutrition,
        hasMissingData: nutrition.hasMissingProduct
          || (!plan.product_items?.length && meals.length !== plan.saved_meal_ids.length),
      }]
    }),
  ), [savedMealMap, savedProductMap, selectedDatePlans])
  const selectedDateTotals = useMemo(() => {
    const totals = [...selectedDatePlanNutrition.values()].reduce<NutritionTotals>(
      (result, nutrition) => ({
        weight: result.weight + nutrition.totals.weight,
        calories: result.calories + nutrition.totals.calories,
        proteins: result.proteins + nutrition.totals.proteins,
        fats: result.fats + nutrition.totals.fats,
        carbohydrates: result.carbohydrates + nutrition.totals.carbohydrates,
      }),
      { weight: 0, calories: 0, proteins: 0, fats: 0, carbohydrates: 0 },
    )
    return {
      ...combinePlanNutrition(totals, selectedExternalMeals),
      hasMissingData: [...selectedDatePlanNutrition.values()]
        .some((nutrition) => nutrition.hasMissingData),
    }
  }, [selectedDatePlanNutrition, selectedExternalMeals])
  const planMonthDays = new Date(
    visiblePlanMonth.getFullYear(),
    visiblePlanMonth.getMonth() + 1,
    0,
  ).getDate()
  const planFirstWeekday = (new Date(
    visiblePlanMonth.getFullYear(),
    visiblePlanMonth.getMonth(),
    1,
  ).getDay() + 6) % 7

  useEffect(() => {
    if (!planPickerOpen) return undefined

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPlanPickerOpen(false)
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [planPickerOpen])

  useEffect(() => {
    if (editingPlanId === null && expandedPlanId === null) return undefined

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setEditingPlanId(null)
      setExpandedPlanId(null)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [editingPlanId, expandedPlanId])

  useEffect(() => {
    if (!shoppingResult) return undefined

    document.body.classList.add('meal-menu-shopping-print-active')
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShoppingImportInfoOpen(false)
        setShoppingResult(null)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.classList.remove('meal-menu-shopping-print-active')
      document.body.classList.remove('meal-menu-shopping-print-monochrome')
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [shoppingResult])

  const handlePrintShoppingList = (monochrome: boolean) => {
    document.body.classList.toggle('meal-menu-shopping-print-monochrome', monochrome)
    const clearPrintMode = () => {
      document.body.classList.remove('meal-menu-shopping-print-monochrome')
    }
    window.addEventListener('afterprint', clearPrintMode, { once: true })
    window.print()
  }

  const handleExportShoppingList = async (
    importedValues: ReadonlyMap<string, ImportedShoppingValues> = new Map(),
  ) => {
    if (!shoppingResult || exportingShoppingList) return

    setExportingShoppingList(true)
    setShoppingExportError(null)
    try {
      const { default: writeExcelFile } = await import('write-excel-file/browser')
      const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
      const fromLabel = dateFormatter.format(new Date(`${shoppingResult.from}T12:00:00`))
      const toLabel = dateFormatter.format(new Date(`${shoppingResult.to}T12:00:00`))
      const borderStyle = {
        borderColor: '#D7D0C0',
        borderStyle: 'thin' as const,
      }
      const firstProductRow = 4
      if (shoppingResult.items.length === 0) throw new Error('Нет известных ингредиентов для экспорта. Укажите состав блюд.')
      const lastProductRow = firstProductRow + shoppingResult.items.length - 1
      const productRows: SheetData = shoppingResult.items.map((item, index) => {
        const excelRow = firstProductRow + index
        const imported = importedValues.get(item.productId)
        return [
          {
            value: item.name,
            wrap: true,
            backgroundColor: imported?.backgroundColors?.[0],
            ...borderStyle,
          },
          {
            value: item.weightGrams,
            type: Number,
            format: '#,##0.##',
            align: 'right' as const,
            backgroundColor: imported?.backgroundColors?.[1],
            ...borderStyle,
          },
          {
            ...(imported?.purchaseWeight === undefined ? {} : {
              value: imported.purchaseWeight,
              type: Number,
              format: '#,##0.##',
            }),
            backgroundColor: imported?.backgroundColors?.[2] ?? '#FFFDF8',
            ...borderStyle,
          },
          {
            ...(imported?.price === undefined ? {} : {
              value: imported.price,
              type: Number,
              format: '#,##0.00',
            }),
            backgroundColor: imported?.backgroundColors?.[3] ?? '#FFFDF8',
            ...borderStyle,
          },
          {
            value: `=IF(OR(C${excelRow}="",D${excelRow}="",C${excelRow}=0),"",D${excelRow}/C${excelRow}*B${excelRow})`,
            type: 'Formula' as const,
            format: '#,##0.00',
            align: 'right' as const,
            backgroundColor: imported?.backgroundColors?.[4],
            ...borderStyle,
          },
          {
            value: imported?.note,
            backgroundColor: imported?.backgroundColors?.[5] ?? '#FFFDF8',
            align: 'right' as const,
            wrap: true,
            ...borderStyle,
          },
          {
            value: item.productId,
            textColor: '#FFFFFF',
          },
        ]
      })
      const sheetData: SheetData = [
        [{
          value: 'MLF — Список закупок',
          columnSpan: 7,
          height: 28,
          align: 'center',
          alignVertical: 'center',
          fontSize: 16,
          fontWeight: 'bold',
          textColor: '#2C4D32',
          backgroundColor: '#E7EFE3',
          ...borderStyle,
        }],
        [{
          value: `Период: ${fromLabel} — ${toLabel}${shoppingResult.omitted?.length ? ` · НЕПОЛНЫЙ СПИСОК: без состава — ${shoppingResult.omitted.join(', ')}` : ''}`,
          columnSpan: 7,
          height: shoppingResult.omitted?.length ? 60 : 22,
          wrap: true,
          align: 'center',
          textColor: '#5D6B57',
          ...borderStyle,
        }],
        [
          {
            value: 'Продукт',
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          {
            value: 'Вес, г',
            align: 'right',
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          {
            value: 'Вес покупки',
            align: 'center',
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          {
            value: 'Цена',
            align: 'center',
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          {
            value: 'Расчёт',
            align: 'center',
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          {
            value: 'Примечание',
            align: 'center',
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          {
            value: 'ID продукта',
          },
        ],
        ...productRows,
        [
          {
            value: 'Всего',
            columnSpan: 3,
            align: 'right',
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          null,
          null,
          {
            value: `=SUM(D${firstProductRow}:D${lastProductRow})`,
            type: 'Formula',
            format: '#,##0.00',
            align: 'right' as const,
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          {
            value: `=SUM(E${firstProductRow}:E${lastProductRow})`,
            type: 'Formula',
            format: '#,##0.00',
            align: 'right' as const,
            fontWeight: 'bold',
            backgroundColor: '#E7EFE3',
            textColor: '#2C4D32',
            ...borderStyle,
          },
          {
            backgroundColor: '#E7EFE3',
            ...borderStyle,
          },
          null,
        ],
      ]

      await writeExcelFile(
        sheetData,
        {
          sheet: 'Закупки',
          columns: [
            { width: 42 },
            { width: 16 },
            { width: 18 },
            { width: 16 },
            { width: 11 },
            { width: 34 },
            { width: 1 },
          ],
          showGridLines: false,
        },
        {
          fontFamily: 'Arial',
          fontSize: 11,
          features: [HIDE_PRODUCT_ID_COLUMN_FEATURE],
        },
      ).toFile(`Закупки_${shoppingResult.from}_${shoppingResult.to}.xlsx`)
    } catch (error) {
      setShoppingExportError(error instanceof Error ? error.message : 'Не удалось экспортировать список закупок')
    } finally {
      setExportingShoppingList(false)
    }
  }

  const handleImportShoppingValues = async (file: File) => {
    if (!shoppingResult || exportingShoppingList) return

    setShoppingExportError(null)
    try {
      if (file.size > MAX_SHOPPING_IMPORT_FILE_SIZE) {
        throw new Error('Excel-файл не должен превышать 10 МБ')
      }
      const { readSheet } = await import('read-excel-file/browser')
      // Validate the archive before the spreadsheet parser expands it.
      const rowBackgrounds = await readShoppingCellBackgrounds(file)
      const rows = await readSheet(file, 'Закупки')
      const normalizeHeader = (value: unknown) => String(value ?? '').trim().toLocaleLowerCase('ru-RU')
      const headerRowIndex = rows.findIndex((row) => (
        row.some((cell) => normalizeHeader(cell) === 'id продукта')
      ))
      if (headerRowIndex < 0) {
        throw new Error('В выбранном файле нет идентификаторов продуктов. Сначала создайте новый экспорт Excel.')
      }

      const headers = rows[headerRowIndex].map(normalizeHeader)
      const productIdColumn = headers.indexOf('id продукта')
      const purchaseWeightColumn = headers.indexOf('вес покупки')
      const priceColumn = headers.indexOf('цена')
      const noteColumn = headers.indexOf('примечание')
      if (productIdColumn < 0 || purchaseWeightColumn < 0 || priceColumn < 0 || noteColumn < 0) {
        throw new Error('В выбранном файле отсутствуют необходимые служебные колонки')
      }

      const parseImportedNumber = (value: unknown): number | undefined => {
        if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
        if (typeof value !== 'string' || value.trim() === '') return undefined
        const parsed = Number(value.replace(/\s/g, '').replace(',', '.'))
        return Number.isFinite(parsed) ? parsed : undefined
      }
      const importedValues = new Map<string, ImportedShoppingValues>()
      for (const [rowOffset, row] of rows.slice(headerRowIndex + 1).entries()) {
        const productId = String(row[productIdColumn] ?? '').trim()
        if (!productId) continue
        const noteValue = row[noteColumn]
        importedValues.set(productId, {
          purchaseWeight: parseImportedNumber(row[purchaseWeightColumn]),
          price: parseImportedNumber(row[priceColumn]),
          note: noteValue === null || noteValue === undefined || String(noteValue).trim() === ''
            ? undefined
            : String(noteValue),
          backgroundColors: rowBackgrounds.get(headerRowIndex + rowOffset + 2),
        })
      }

      const matchedProducts = shoppingResult.items.filter((item) => importedValues.has(item.productId)).length
      if (matchedProducts === 0) {
        throw new Error('В выбранном файле нет продуктов из текущего списка закупок')
      }

      await handleExportShoppingList(importedValues)
    } catch (error) {
      setShoppingExportError(error instanceof Error ? error.message : 'Не удалось прочитать предыдущий Excel-файл')
    }
  }

  const handleScheduleMealGroup = async () => {
    if (selectedPlanItemCount === 0) {
      setPlanError('Выберите хотя бы один приём пищи, группу или продукт')
      return
    }
    const productItems = selectedPlanProducts.map((product) => ({
      saved_product_id: product.id,
      weight_grams: parseNumber(selectedPlanProductWeights[product.id]),
    }))
    if (productItems.some((item) => !Number.isFinite(item.weight_grams) || item.weight_grams <= 0)) {
      setPlanError('Укажите вес больше нуля для каждого выбранного продукта')
      setPlanPickerFilter('products')
      setPlanPickerOpen(true)
      return
    }
    setPlanBusy(true)
    setPlanError(null)
    setPlanNotice(null)
    try {
      await scheduleSavedMeals(
        selectedPlanDate,
        selectedPlanGroups.map((group) => group.meals.map((meal) => meal.id)),
        productItems,
      )
      setSelectedPlanGroupKeys([])
      setSelectedPlanProductWeights({})
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : 'Не удалось сохранить план питания')
    } finally {
      setPlanBusy(false)
    }
  }

  const handleDeleteMealPlan = async (id: string, savedMealIds: string[], label: string) => {
    const selectedDateLabel = new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(`${selectedPlanDate}T12:00:00`))
    const confirmed = window.confirm(
      savedMealIds.length > 1
        ? `Удалить группу приёмов пищи «${label}» из планировщика на ${selectedDateLabel}?`
        : `Удалить приём пищи «${label}» из планировщика на ${selectedDateLabel}?`,
    )
    if (!confirmed) return

    setDeletingPlanId(id)
    setPlanError(null)
    setPlanNotice(null)
    try {
      await deleteSavedMealPlan(id)
      setExpandedPlanId((current) => current === id ? null : current)
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : 'Не удалось удалить приём пищи из планировщика')
    } finally {
      setDeletingPlanId(null)
    }
  }

  const handleUngroupMealPlan = async (id: string, label: string) => {
    const selectedDateLabel = new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(`${selectedPlanDate}T12:00:00`))
    const confirmed = window.confirm(
      `Разгруппировать приёмы пищи «${label}» в планировщике на ${selectedDateLabel}? В меню они останутся одной группой.`,
    )
    if (!confirmed) return

    setUngroupingPlanId(id)
    setPlanError(null)
    setPlanNotice(null)
    setEditingPlanId(null)
    setExpandedPlanId(null)
    try {
      await ungroupSavedMealPlan(id)
      setPlanNotice('Приёмы пищи разгруппированы для выбранной даты')
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : 'Не удалось разгруппировать приёмы пищи')
    } finally {
      setUngroupingPlanId(null)
    }
  }

  const handleRegroupMealPlans = async (
    groupKey: string,
    label: string,
    planIds: string[],
  ) => {
    const selectedDateLabel = new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(`${selectedPlanDate}T12:00:00`))
    const confirmed = window.confirm(
      `Снова сгруппировать приёмы пищи «${label}» в планировщике на ${selectedDateLabel}?`,
    )
    if (!confirmed) return

    setRegroupingGroupKey(groupKey)
    setPlanError(null)
    setPlanNotice(null)
    setEditingPlanId(null)
    setExpandedPlanId(null)
    try {
      await regroupSavedMealPlans(planIds)
      setPlanNotice('Приёмы пищи снова сгруппированы для выбранной даты')
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : 'Не удалось сгруппировать приёмы пищи')
    } finally {
      setRegroupingGroupKey(null)
    }
  }

  const handleCopyToConsumption = async () => {
    if (copyInFlightRef.current) return
    if (selectedDatePlanCount === 0) {
      setPlanError('На выбранную дату нет сохранённых приёмов пищи')
      return
    }

    const plannedMeals = selectedDatePlans.flatMap((plan) => (
      getPlannedMeals(plan, savedMealMap, savedProductMap)
    ))
    const plannedMealCount = selectedDatePlans.reduce(
      (count, plan) => count + (plan.product_items?.length ? 1 : plan.saved_meal_ids.length),
      0,
    )
    if (plannedMeals.length !== plannedMealCount) {
      setPlanError('Один из сохранённых приёмов пищи был удалён. Обновите план выбранного дня')
      return
    }

    const products = plannedMeals.flatMap((meal) => meal.items.map((item) => ({
      item,
      product: savedProductMap.get(item.saved_product_id),
    })))
    if (products.length === 0 && selectedExternalMeals.length === 0) {
      setPlanError('В выбранном приёме пищи нет продуктов')
      return
    }
    if (products.some(({ product }) => !product)) {
      setPlanError('Один из продуктов был удалён. Обновите выбранный приём пищи перед копированием')
      return
    }

    if (externalMealPlansAvailability === 'loading' || externalMealPlansAvailability === 'error' || externalMealPlansError) {
      setPlanError('Обновите независимые приёмы пищи перед копированием полного плана')
      return
    }
    copyInFlightRef.current = true
    setCopyingToConsumption(true)
    setPlanError(null)
    setPlanNotice(null)
    try {
      const independentFoods = selectedExternalMeals.map((meal) => {
        let weight = meal.weight_grams
        if (weight == null) {
          const value = window.prompt(`Укажите реальный вес блюда «${meal.name}» в граммах. Вес используется только для копии в потребление.`)
          if (value === null) throw new Error('Копирование отменено: вес блюда не указан')
          weight = Number(value.trim().replace(',', '.'))
        }
        return externalMealToFood(meal, weight)
      })
      const foods = [...products.flatMap(({ item, product }) => product ? [{
        productName: product.name, weightGrams: item.weight_grams,
        caloriesPer100g: product.calories_per_100g, proteinsPer100g: product.proteins_per_100g,
        fatsPer100g: product.fats_per_100g, carbohydratesPer100g: product.carbohydrates_per_100g,
      }] : []), ...independentFoods]
      validateFoodBatch(foods)
      const sourceDate = new Intl.DateTimeFormat('ru-RU', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date(`${selectedPlanDate}T12:00:00`))
      const confirmed = window.confirm(
        `Скопировать план на ${sourceDate} в потребление за сегодня? Будут добавлены продукты и независимые блюда с указанными граммовками.`,
      )
      if (!confirmed) return

      await logFoodsToday(foods)
      setPlanNotice('План добавлен в потребление за сегодня')
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : 'Не удалось скопировать продукты в потребление')
    } finally {
      copyInFlightRef.current = false
      setCopyingToConsumption(false)
    }
  }

  const handleShoppingCalendarDate = (date: string) => {
    if (!shoppingRangeOpen) return

    if (!shoppingCalendarPickingEnd) {
      setShoppingFrom(date)
      setShoppingTo('')
      setShoppingCalendarPickingEnd(true)
    } else {
      setShoppingFrom(date < shoppingFrom ? date : shoppingFrom)
      setShoppingTo(date < shoppingFrom ? shoppingFrom : date)
      setShoppingCalendarPickingEnd(false)
    }
    setShoppingError(null)
  }

  const handleCalculateShopping = () => {
    if (externalMealPlansAvailability === 'loading' || externalMealPlansAvailability === 'error' || externalMealPlansError) {
      setShoppingError('Обновите независимые приёмы пищи перед расчётом полного списка закупок')
      return
    }
    if (!shoppingFrom || !shoppingTo) {
      setShoppingError('Выберите начальную и конечную даты периода')
      return
    }
    if (shoppingFrom > shoppingTo) {
      setShoppingError('Начальная дата не может быть позже конечной')
      return
    }

    const periodPlans = savedMealPlans.filter((plan) => (
      plan.planned_on >= shoppingFrom && plan.planned_on <= shoppingTo
    ))
    const externalShopping = getExternalShopping(externalMealPlans.filter((meal) => meal.planned_on >= shoppingFrom && meal.planned_on <= shoppingTo))
    if (periodPlans.length === 0 && externalShopping.items.length === 0 && externalShopping.omitted.length === 0) {
      setShoppingError('В выбранном периоде нет запланированных приёмов пищи')
      return
    }

    const productWeights = new Map<string, { name: string; weightGrams: number }>()
    for (const plan of periodPlans) {
      for (const meal of getPlannedMeals(plan, savedMealMap, savedProductMap)) {
        for (const item of meal.items) {
          const product = savedProductMap.get(item.saved_product_id)
          const current = productWeights.get(item.saved_product_id)
          productWeights.set(item.saved_product_id, {
            name: product?.name ?? 'Удалённый продукт',
            weightGrams: (current?.weightGrams ?? 0) + item.weight_grams,
          })
        }
      }
    }

    const items = [...[...productWeights.entries()]
      .map(([productId, item]) => ({ productId, ...item })), ...externalShopping.items]
      .sort((left, right) => MENU_NAME_COLLATOR.compare(left.name, right.name))
    if (items.length === 0 && externalShopping.omitted.length === 0) {
      setShoppingError('В запланированных приёмах пищи нет продуктов')
      return
    }

    setShoppingError(null)
    setShoppingExportError(null)
    setShoppingResult({ from: shoppingFrom, to: shoppingTo, items, omitted: externalShopping.omitted })
  }

  const getPlanLabel = (plan: SavedMealPlan) => {
    const meals = getPlannedMeals(plan, savedMealMap, savedProductMap)
    if (meals.length > 1) {
      const identifier = getMealGroupIdentifier(meals[0].name)
      const normalizedIdentifier = identifier
        ? normalizeMealGroupIdentifier(identifier)
        : null
      if (
        identifier
        && normalizedIdentifier
        && meals.every((meal) => {
          const mealIdentifier = getMealGroupIdentifier(meal.name)
          return mealIdentifier !== null
            && normalizeMealGroupIdentifier(mealIdentifier) === normalizedIdentifier
        })
      ) {
        return identifier
      }
    }
    return meals.map((meal) => meal.name).join(', ') || 'Удалённый приём пищи'
  }

  const getPlanGroup = (mealIds: string[]) => {
    const uniqueMealIds = new Set(mealIds)
    if (uniqueMealIds.size !== mealIds.length) return null
    if (mealIds.length === 1) {
      return mealGroups.find((group) => group.meals.some((meal) => meal.id === mealIds[0])) ?? null
    }
    return mealGroups.find((group) => (
      group.identifier !== null
      && group.meals.length === mealIds.length
      && group.meals.every((meal) => uniqueMealIds.has(meal.id))
    )) ?? null
  }

  const activePlanModalId = editingPlanId ?? expandedPlanId
  const activePlanModalPlan = activePlanModalId === null
    ? null
    : selectedDatePlans.find((plan) => plan.id === activePlanModalId) ?? null
  const activePlanModalDisplayGroup = editingPlanId === null && expandedPlanId !== null
    ? selectedDatePlanDisplayGroups.find((displayGroup) => (
        displayGroup.filter !== null
        && displayGroup.plans.length > 1
        && displayGroup.plans.some((plan) => plan.id === expandedPlanId)
      )) ?? null
    : null
  const activePlanModalPlans = activePlanModalDisplayGroup?.plans
    ?? (activePlanModalPlan ? [activePlanModalPlan] : [])
  const activePlanModalMeals = activePlanModalPlans.flatMap((plan) => (
    getPlannedMeals(plan, savedMealMap, savedProductMap)
  ))
  const activePlanModalIsFilterGroup = activePlanModalDisplayGroup !== null
  const activePlanModalMeal = activePlanModalMeals.length === 1
    ? activePlanModalMeals[0]
    : null
  const activePlanModalLabel = activePlanModalDisplayGroup?.filter
    ? `Фильтр «${activePlanModalDisplayGroup.filter.name}»`
    : activePlanModalPlan
      ? getPlanLabel(activePlanModalPlan)
      : ''
  const closePlanMealModal = () => {
    setEditingPlanId(null)
    setExpandedPlanId(null)
  }

  const renderDayPlanCard = (plan: SavedMealPlan) => {
    const productPlan = Boolean(plan.product_items?.length)
    const planLabel = getPlanLabel(plan)
    const planGroup = getPlanGroup(plan.saved_meal_ids)
    const groupKey = productPlan ? `product:${plan.id}` : planGroup?.key ?? null
    const groupedPlan = plan.saved_meal_ids.length > 1 && planGroup?.identifier !== null
    const ungroupedGroupMeal = plan.saved_meal_ids.length === 1
      && planGroup?.identifier !== null
      && Boolean(plan.detached_group_signature)
    const ungroupedGroupPlans = ungroupedGroupMeal && planGroup
      ? selectedDatePlans.filter((candidate) => (
          candidate.saved_meal_ids.length === 1
          && candidate.detached_group_signature === plan.detached_group_signature
          && planGroup.meals.some((meal) => meal.id === candidate.saved_meal_ids[0])
        ))
      : []
    const ungroupedMealIds = new Set(
      ungroupedGroupPlans.map((candidate) => candidate.saved_meal_ids[0]),
    )
    const canRegroup = planGroup !== null
      && planGroup.identifier !== null
      && ungroupedGroupPlans.length === planGroup.meals.length
      && ungroupedMealIds.size === planGroup.meals.length
      && planGroup.meals.every((meal) => ungroupedMealIds.has(meal.id))
    const regrouping = planGroup !== null && regroupingGroupKey === planGroup.key
    const editableMeal = productPlan
      ? getPlannedMeals(plan, savedMealMap, savedProductMap)[0]
      : plan.saved_meal_ids.length === 1
      ? savedMealMap.get(plan.saved_meal_ids[0]) ?? null
      : null
    const editing = editingPlanId === plan.id && editableMeal !== null
    const expanded = expandedPlanId === plan.id
    const nutrition = selectedDatePlanNutrition.get(plan.id)
    const planFilters = selectedDatePlanFilterInfo.get(plan.id)?.filters ?? []

    return (
      <div key={plan.id} className={`meal-menu-day-plan${editing ? ' editing' : ''}`}>
        <div className="meal-menu-day-plan-main">
          {groupedPlan && (
            <button
              type="button"
              className="meal-menu-plan-group-marker active"
              onClick={() => void handleUngroupMealPlan(plan.id, planLabel)}
              disabled={ungroupingPlanId === plan.id}
              aria-label={`Разгруппировать «${planLabel}» на выбранную дату`}
              title="Разгруппировать на выбранную дату"
            >
              {ungroupingPlanId === plan.id ? <span aria-hidden="true">…</span> : <MealGroupIcon />}
            </button>
          )}
          {ungroupedGroupMeal && planGroup && (
            canRegroup ? (
              <button
                type="button"
                className="meal-menu-plan-group-marker inactive"
                onClick={() => void handleRegroupMealPlans(
                  planGroup.key,
                  planGroup.identifier ?? planLabel,
                  [
                    plan.id,
                    ...ungroupedGroupPlans
                      .filter((candidate) => candidate.id !== plan.id)
                      .map((candidate) => candidate.id),
                  ],
                )}
                disabled={regrouping}
                aria-label={`Снова сгруппировать «${planGroup.identifier ?? planLabel}» на выбранную дату`}
                title="Снова сгруппировать на выбранную дату"
              >
                {regrouping ? <span aria-hidden="true">…</span> : <MealGroupIcon />}
              </button>
            ) : (
              <span
                className="meal-menu-plan-group-marker inactive disabled"
                aria-label="Приём пищи разгруппирован только для этой даты"
                title="Других приёмов этой группы на выбранной дате нет"
              >
                <MealGroupIcon />
              </span>
            )
          )}
          <button
            type="button"
            className="meal-menu-day-plan-link"
            onClick={() => {
              if (groupKey) {
                setExpandedPlanId((current) => current === plan.id ? null : plan.id)
              }
            }}
            disabled={!groupKey || editing || ungroupingPlanId === plan.id || regrouping}
            title={groupKey
              ? editableMeal
                ? 'Показать продукты'
                : 'Показать состав группы'
              : undefined}
            aria-expanded={groupKey ? expanded : undefined}
          >
            <span>{planLabel}</span>
            {groupKey && (
              <span className="meal-menu-day-plan-chevron" aria-hidden="true">
                {expanded ? '⌃' : '⌄'}
              </span>
            )}
          </button>
        </div>
        <div className="meal-menu-day-plan-actions">
          {editableMeal && (
            <button
              type="button"
              className={`edit-button meal-menu-day-plan-edit${editing ? ' active' : ''}`}
              onClick={() => {
                setExpandedPlanId(null)
                setEditingPlanId((current) => current === plan.id ? null : plan.id)
              }}
              disabled={deletingPlanId === plan.id || ungroupingPlanId === plan.id || regrouping}
              aria-label={editing
                ? `Отменить редактирование приёма пищи «${planLabel}»`
                : `Редактировать приём пищи «${planLabel}»`}
              aria-pressed={editing}
              title={editing ? 'Отменить редактирование' : 'Редактировать приём пищи'}
            >
              {editing ? (
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <circle cx="12" cy="12" r="8.5" />
                  <path d="M6 6l12 12" />
                </svg>
              ) : '✎'}
            </button>
          )}
          <button
            type="button"
            className="delete-button"
            onClick={() => void handleDeleteMealPlan(plan.id, plan.saved_meal_ids, planLabel)}
            disabled={deletingPlanId === plan.id || editing || ungroupingPlanId === plan.id || regrouping}
            aria-label={`Удалить план «${planLabel}»`}
          >
            {deletingPlanId === plan.id ? '…' : '×'}
          </button>
        </div>
        {nutrition && (
          <p className="meal-menu-day-plan-nutrition">
            <strong>КБЖУ:</strong>
            <span>{nutrition.hasMissingData ? '—' : `${formatNumber(nutrition.totals.calories, 0)} ккал`}</span>
            <span>Б <span className="macro-protein">{nutrition.hasMissingData ? '—' : formatNumber(nutrition.totals.proteins)}</span>{!nutrition.hasMissingData && ' г'}</span>
            <span>Ж <span className="macro-fat">{nutrition.hasMissingData ? '—' : formatNumber(nutrition.totals.fats)}</span>{!nutrition.hasMissingData && ' г'}</span>
            <span>У <span className="macro-carbohydrate">{nutrition.hasMissingData ? '—' : formatNumber(nutrition.totals.carbohydrates)}</span>{!nutrition.hasMissingData && ' г'}</span>
            {planFilters.length > 0 && (
              <span className="meal-menu-day-plan-filter-labels">
                {planFilters.map((filter) => (
                  <span
                    key={filter.id}
                    className="meal-menu-day-plan-filter-label"
                    aria-label={`Фильтр: ${filter.name}`}
                    title={`Фильтр: ${filter.name}`}
                  >
                    {formatMealFilterLabel(filter.name)}
                  </span>
                ))}
              </span>
            )}
          </p>
        )}
      </div>
    )
  }

  return (
    <section className="meal-menu meal-planner-view" aria-label="Планировщик питания">
      <section className="meal-menu-planner" aria-label="Календарь меню">
        <div className="diary-calendar meal-menu-calendar">
          <div className="calendar-head">
            <button type="button" className="calendar-nav" onClick={() => setVisiblePlanMonth(new Date(visiblePlanMonth.getFullYear(), visiblePlanMonth.getMonth() - 1, 1))} aria-label="Предыдущий месяц">←</button>
            <h2>{MENU_MONTHS[visiblePlanMonth.getMonth()]} {visiblePlanMonth.getFullYear()}</h2>
            <button type="button" className="calendar-nav" onClick={() => setVisiblePlanMonth(new Date(visiblePlanMonth.getFullYear(), visiblePlanMonth.getMonth() + 1, 1))} aria-label="Следующий месяц">→</button>
          </div>
          <div className="calendar-grid" role="grid" aria-label="Календарь меню">
            {MENU_WEEKDAYS.map((weekday) => <span key={weekday} className="calendar-weekday">{weekday}</span>)}
            {Array.from({ length: planFirstWeekday }, (_, index) => <span key={`empty-${index}`} />)}
            {Array.from({ length: planMonthDays }, (_, index) => index + 1).map((day) => {
              const date = localISODate(new Date(visiblePlanMonth.getFullYear(), visiblePlanMonth.getMonth(), day))
              const shoppingRangeSelected = shoppingRangeOpen
                && shoppingFrom
                && shoppingTo
                && date >= shoppingFrom
                && date <= shoppingTo
              const isToday = profileToday === date
              const isExcluded = excludedNutritionDates.has(date)
              const moderateOverrun = !isExcluded && datesWithModerateCalorieOverrun.has(date)
              const failed = isExcluded || (datesWithMissedTasks.has(date) && !moderateOverrun)
              const statusLabel = isExcluded ? 'питание обнулено'
                : moderateOverrun ? 'нейтральное превышение нормы питания'
                  : failed ? 'питание не выполнено' : ''
              const classes = [
                'calendar-day',
                failed ? 'has-missed-task' : moderateOverrun ? 'has-moderate-calorie-overrun' : '',
                plannedDates.has(date) ? 'has-meal-plan' : '',
                selectedPlanDate === date ? 'selected' : '',
                isToday ? 'today' : '',
                shoppingRangeSelected ? 'shopping-range' : '',
                shoppingRangeOpen && date === shoppingFrom ? 'shopping-range-start' : '',
                shoppingRangeOpen && date === shoppingTo ? 'shopping-range-end' : '',
              ].filter(Boolean).join(' ')
              return (
                <button
                  key={date}
                  type="button"
                  className={classes}
                  aria-label={`${day}${statusLabel ? `, ${statusLabel}` : ''}`}
                  title={statusLabel || undefined}
                  onClick={() => {
                    setSelectedPlanDate(date)
                    setEditingPlanId(null)
                    setExpandedPlanId(null)
                    handleShoppingCalendarDate(date)
                    setPlanError(null)
                    setPlanNotice(null)
                  }}
                >
                  <span className="calendar-day-number">{day}</span>
                  {isToday && !failed && <span className="calendar-today-hatch" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
          <p className="calendar-hint">Выделенные дни содержат сохранённое меню.</p>
        </div>
        <div className="meal-menu-plan-controls">
          <h3>{new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${selectedPlanDate}T12:00:00`))}</h3>
          <div className="meal-menu-plan-form">
            <div className="meal-menu-plan-selection">
              <div className="meal-menu-plan-picker">
                <button
                  type="button"
                  className="meal-menu-plan-picker-trigger"
                  onClick={() => {
                    setPlanPickerOpen(true)
                  }}
                  disabled={planBusy || copyingToConsumption}
                  aria-label="Приём пищи, группа или продукт"
                  aria-haspopup="dialog"
                  aria-expanded={planPickerOpen}
                  aria-controls="meal-menu-plan-picker-modal"
                >
                  <span className="meal-menu-plan-picker-label">
                    {selectedPlanItemCount === 1 && selectedPlanGroup?.identifier != null && <MealGroupIcon />}
                    <span>
                      {selectedPlanItemCount > 1
                        ? `Выбрано: ${selectedPlanItemCount}`
                        : selectedPlanProducts.length === 1
                        ? selectedPlanProducts[0].name
                        : selectedPlanGroup
                        ? selectedPlanGroup.identifier !== null
                          ? `${selectedPlanGroup.identifier} — группа`
                          : selectedPlanGroup.meals[0].name
                        : 'Выберите приём пищи'}
                    </span>
                  </span>
                  <span className="meal-menu-plan-picker-chevron" aria-hidden="true">…</span>
                </button>
              </div>
              <button
                type="button"
                className="primary"
                onClick={() => void handleScheduleMealGroup()}
                disabled={planBusy || copyingToConsumption || selectedPlanItemCount === 0}
              >
                {planBusy ? 'Сохранение…' : 'Сохранить на дату'}
              </button>
            </div>
            <div className="meal-menu-plan-actions">
              <button
                type="button"
                className="meal-menu-copy-consumption"
                onClick={() => void handleCopyToConsumption()}
                disabled={planBusy || copyingToConsumption || selectedDatePlanCount === 0}
              >
                <span className="meal-menu-copy-consumption-label">
                  {copyingToConsumption ? 'Копирование…' : 'Копировать в потребление'}
                </span>
              </button>
              <button
                type="button"
                className="meal-menu-shopping-toggle"
                aria-expanded={shoppingRangeOpen}
                onClick={() => {
                  setShoppingRangeOpen((open) => {
                    if (!open) {
                      setShoppingFrom(selectedPlanDate)
                      setShoppingTo(selectedPlanDate)
                      setShoppingCalendarPickingEnd(false)
                      setShoppingError(null)
                    }
                    return !open
                  })
                }}
              >
                Рассчитать закупки
              </button>
            </div>
            {shoppingRangeOpen && (
              <section className="meal-menu-shopping-range" aria-label="Период расчёта закупок">
                <p>Укажите даты или выберите начало и конец периода в календаре.</p>
                <div className="meal-menu-shopping-dates">
                  <label>
                    <span>Начальная дата</span>
                    <input
                      type="date"
                      value={shoppingFrom}
                      onChange={(event) => {
                        setShoppingFrom(event.target.value)
                        setShoppingCalendarPickingEnd(false)
                        setShoppingError(null)
                      }}
                    />
                  </label>
                  <label>
                    <span>Конечная дата</span>
                    <input
                      type="date"
                      value={shoppingTo}
                      onChange={(event) => {
                        setShoppingTo(event.target.value)
                        setShoppingCalendarPickingEnd(false)
                        setShoppingError(null)
                      }}
                    />
                  </label>
                </div>
                {shoppingCalendarPickingEnd && (
                  <p className="meal-menu-shopping-hint" role="status">
                    Теперь выберите конечную дату в календаре.
                  </p>
                )}
                {shoppingError && <p className="meal-menu-error" role="alert">{shoppingError}</p>}
                <button type="button" className="primary" onClick={handleCalculateShopping}>
                  Рассчитать
                </button>
              </section>
            )}
          </div>
          <div className="external-meal-toolbar">
            <button type="button" className="ghost compact" disabled={externalMealPlansAvailability !== 'available' || externalMealPlansBusy || copyingToConsumption} onClick={() => setExternalEditor({ initial: { planned_on: selectedPlanDate, name: '', kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, weight_grams: null, ingredients: [] } })}>Добавить с готовым КБЖУ</button>
            <button type="button" className="ghost compact" disabled={externalMealPlansBusy} onClick={() => void refreshExternalMealPlans().catch(() => undefined)}>{externalMealPlansBusy ? 'Обновление…' : 'Обновить блюда'}</button>
          </div>
          {planError && <p className="meal-menu-error" role="alert">{planError}</p>}
          {planNotice && <p className="meal-menu-plan-notice" role="status">{planNotice}</p>}
          {externalMealPlansAvailability === 'loading' && <p className="muted" role="status">Загрузка независимых приёмов пищи…</p>}
          {externalMealPlansAvailability === 'missing' && <p className="muted" role="status">Приёмы пищи с готовым КБЖУ пока недоступны. Владелец проекта должен выполнить add_food_log_nutrition_snapshot.sql и add_external_meal_plans.sql. Обычный планировщик доступен.</p>}
          {externalMealPlansError && <p className="meal-menu-error" role="alert">Независимые приёмы пищи: {externalMealPlansError}. Ранее загруженные записи сохранены; попробуйте обновить список.</p>}
          <div className="meal-menu-day-plans">
            {selectedDatePlanCount === 0 ? (
              <p className="empty">На эту дату меню не запланировано</p>
            ) : selectedDatePlanDisplayGroups.map((displayGroup) => {
              const firstPlan = displayGroup.plans[0]
              if (!displayGroup.filter || displayGroup.plans.length < 2) {
                return firstPlan ? renderDayPlanCard(firstPlan) : null
              }

              return (
                <div
                  key={displayGroup.key}
                  className="meal-menu-day-plan-filter-group"
                  role="group"
                  aria-label={`Приёмы пищи с фильтром «${displayGroup.filter.name}»`}
                >
                  <MealPlanFilterBranch side="left" />
                  <div className="meal-menu-day-plan-filter-group-cards">
                    {displayGroup.plans.map(renderDayPlanCard)}
                  </div>
                  <MealPlanFilterBranch side="right" />
                </div>
              )
            })}
            {selectedExternalMeals.map((meal) => (
              <ExternalMealCard
                key={meal.id}
                meal={meal}
                busy={externalMealPlansBusy || copyingToConsumption}
                onEdit={() => setExternalEditor({ id: meal.id, initial: meal })}
                onDelete={async () => {
                    if (!window.confirm(`Удалить «${meal.name}» из плана?`)) return
                    try { await deleteExternalMealPlan(meal.id) }
                    catch (error) { setPlanError(error instanceof Error ? error.message : 'Не удалось удалить блюдо') }
                }}
              />
            ))}
            {selectedDatePlanCount > 0 && (
              <div className="meal-menu-day-plan-total" aria-label="Общие КБЖУ запланированных приёмов пищи">
                <strong>Общие КБЖУ</strong>
                <dl className="meal-menu-day-plan-metrics">
                  <div><dt>Калории</dt><dd><b>{selectedDateTotals.hasMissingData ? '—' : formatNumber(selectedDateTotals.totals.calories, 0)}</b>{!selectedDateTotals.hasMissingData && <span>ккал</span>}</dd></div>
                  <div><dt>Белки</dt><dd><b>{selectedDateTotals.hasMissingData ? '—' : formatNumber(selectedDateTotals.totals.proteins)}</b>{!selectedDateTotals.hasMissingData && <span>г</span>}</dd></div>
                  <div><dt>Жиры</dt><dd><b>{selectedDateTotals.hasMissingData ? '—' : formatNumber(selectedDateTotals.totals.fats)}</b>{!selectedDateTotals.hasMissingData && <span>г</span>}</dd></div>
                  <div><dt>Углеводы</dt><dd><b>{selectedDateTotals.hasMissingData ? '—' : formatNumber(selectedDateTotals.totals.carbohydrates)}</b>{!selectedDateTotals.hasMissingData && <span>г</span>}</dd></div>
                  <div><dt>{selectedDateTotals.hasUnknownWeight && !selectedDateTotals.hasMissingData ? 'Известный вес' : 'Вес'}</dt><dd><b>{selectedDateTotals.hasMissingData ? '—' : formatNumber(selectedDateTotals.totals.weight)}</b>{!selectedDateTotals.hasMissingData && <span>г</span>}</dd></div>
                </dl>
                {!selectedDateTotals.hasMissingData && selectedDateTotals.hasUnknownWeight && <small className="meal-menu-day-plan-weight-note">Часть блюд без веса</small>}
              </div>
            )}
          </div>
        </div>
      </section>
      {externalEditor && <ExternalMealEditor initial={externalEditor.initial} onClose={() => setExternalEditor(null)} onSave={(data) => externalEditor.id ? updateExternalMealPlan(externalEditor.id, data) : createExternalMealPlan(data)} />}
      {planPickerOpen && (
        <div
          className="modal-overlay meal-menu-plan-picker-modal-overlay"
          role="presentation"
          onClick={() => setPlanPickerOpen(false)}
        >
          <section
            id="meal-menu-plan-picker-modal"
            className="modal-content meal-menu-plan-picker-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="meal-menu-plan-picker-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="meal-menu-plan-picker-modal-head">
              <h3 id="meal-menu-plan-picker-title">Выберите приём пищи</h3>
              <button
                type="button"
                className="icon-close"
                onClick={() => setPlanPickerOpen(false)}
                aria-label="Закрыть выбор приёма пищи"
              >
                ×
              </button>
            </header>
            <div
              className="meal-menu-filters meal-menu-plan-picker-filters"
              aria-label="Фильтры приёмов пищи и продуктов"
            >
              {planMealFilterOptions.map(({ id: filter, label }) => (
                <button
                  key={filter}
                  type="button"
                  className={`ghost meal-menu-filter-button${effectivePlanPickerFilter === filter ? ' active' : ''}`}
                  aria-pressed={effectivePlanPickerFilter === filter}
                  onClick={() => {
                    setPlanPickerFilter((current) => current === filter ? null : filter)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {effectivePlanPickerFilter === 'products' && (
              <label className="meal-menu-plan-product-search">
                <span>Поиск продуктов</span>
                <input
                  type="search"
                  value={planProductSearch}
                  onChange={(event) => setPlanProductSearch(event.target.value)}
                  placeholder="Начните вводить название продукта"
                  autoComplete="off"
                  aria-controls="meal-menu-plan-picker-options"
                />
              </label>
            )}
            <div
              id="meal-menu-plan-picker-options"
              className="meal-menu-plan-picker-options"
              role="listbox"
              aria-multiselectable="true"
              aria-label={effectivePlanPickerFilter === 'products' ? 'Сохранённые продукты' : 'Сохранённые приёмы пищи'}
            >
              {effectivePlanPickerFilter === 'products' ? (
                visiblePlanProducts.length > 0 ? visiblePlanProducts.map((product) => {
                  const selected = Object.hasOwn(selectedPlanProductWeights, product.id)
                  return (
                    <button
                      key={product.id}
                      type="button"
                      className="meal-menu-plan-picker-option"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setSelectedPlanProductWeights((current) => {
                          const next = { ...current }
                          if (Object.hasOwn(next, product.id)) delete next[product.id]
                          else next[product.id] = '100'
                          return next
                        })
                        setPlanError(null)
                        setPlanNotice(null)
                      }}
                    >
                      <span className="meal-menu-plan-picker-label"><span>{product.name}</span></span>
                      <span className="meal-menu-plan-picker-option-check" aria-hidden="true">
                        {selected ? '✓' : ''}
                      </span>
                    </button>
                  )
                }) : (
                  <p className="meal-menu-plan-picker-empty" role="status">
                    {savedProducts.length === 0
                      ? 'Сохранённых продуктов пока нет. Добавьте их во вкладке «Продукты».'
                      : 'Продукты с таким названием не найдены.'}
                  </p>
                )
              ) : visiblePlanMealGroups.length > 0 ? visiblePlanMealGroups.map((group) => {
                const selected = selectedPlanGroupKeySet.has(group.key)
                return (
                  <button
                    key={group.key}
                    type="button"
                    className="meal-menu-plan-picker-option"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setSelectedPlanGroupKeys((current) => (
                        current.includes(group.key)
                          ? current.filter((key) => key !== group.key)
                          : [...current, group.key]
                      ))
                      setPlanError(null)
                      setPlanNotice(null)
                    }}
                  >
                    <span className="meal-menu-plan-picker-label">
                      {group.identifier !== null && <MealGroupIcon />}
                      <span>
                        {group.identifier !== null
                          ? `${group.identifier} — группа`
                          : group.meals[0].name}
                      </span>
                    </span>
                    <span className="meal-menu-plan-picker-option-check" aria-hidden="true">
                      {selected ? '✓' : ''}
                    </span>
                  </button>
                )
              }) : (
                <p className="meal-menu-plan-picker-empty">
                  {mealGroups.length === 0
                    ? 'Сохранённых приёмов пищи пока нет.'
                    : 'Нет приёмов пищи, подходящих под выбранный фильтр.'}
                </p>
              )}
            </div>
            {effectivePlanPickerFilter === 'products' && selectedPlanProducts.length > 0 && (
              <div className="meal-menu-plan-product-weights" role="group" aria-label="Вес выбранных продуктов">
                {selectedPlanProducts.map((product) => (
                  <label key={product.id} className="meal-menu-plan-product-weight">
                    <span>{product.name}</span>
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      inputMode="decimal"
                      value={selectedPlanProductWeights[product.id]}
                      aria-label={`Вес продукта «${product.name}», г`}
                      onChange={(event) => {
                        const value = event.target.value
                        setSelectedPlanProductWeights((current) => ({ ...current, [product.id]: value }))
                        setPlanError(null)
                      }}
                    />
                    <span aria-hidden="true">г</span>
                  </label>
                ))}
              </div>
            )}
            {planError && <p className="meal-menu-error" role="alert">{planError}</p>}
            <div className="meal-menu-plan-picker-modal-actions">
              <span className="muted" role="status">Выбрано: {selectedPlanItemCount}</span>
              <button type="button" className="ghost" onClick={() => setPlanPickerOpen(false)}>
                Готово
              </button>
            </div>
          </section>
        </div>
      )}
      {activePlanModalMeals.length > 0 && activePlanModalPlan && (
        <div
          className="modal-overlay meal-menu-plan-modal-overlay"
          role="presentation"
          onClick={closePlanMealModal}
        >
          <section
            className="modal-content meal-menu-plan-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="meal-menu-plan-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="meal-menu-plan-modal-head">
              <div>
                <h3 id="meal-menu-plan-modal-title">
                  {editingPlanId === activePlanModalPlan.id
                    ? activePlanModalMeals.length > 1
                      ? `Редактировать группу «${activePlanModalLabel}»`
                      : 'Редактировать приём пищи'
                    : activePlanModalLabel}
                </h3>
                {editingPlanId !== activePlanModalPlan.id && (
                  <MealNutritionInline
                    items={activePlanModalMeals.flatMap((meal) => meal.items)}
                    productMap={savedProductMap}
                  />
                )}
              </div>
              <button
                type="button"
                className="icon-close"
                onClick={closePlanMealModal}
                aria-label="Закрыть окно приёма пищи"
              >
                ×
              </button>
            </header>
            {editingPlanId === activePlanModalPlan.id && activePlanModalMeals.length > 1 ? (
              <PlannerMealGroupEditor
                key={activePlanModalMeals.map((meal) => meal.id).join(':')}
                meals={activePlanModalMeals}
                filters={savedMealFilters}
                productMap={savedProductMap}
                onSave={async (drafts) => {
                  await updateSavedMeals(drafts.map((draft) => ({
                    id: draft.id,
                    name: draft.name.trim(),
                    filter_id: draft.filter_id,
                    items: draft.items.map(({ draftId: _draftId, weightInput, ...item }) => ({
                      ...item,
                      weight_grams: parseNumber(weightInput),
                    })),
                  })))
                }}
                onClose={closePlanMealModal}
              />
            ) : editingPlanId === activePlanModalPlan.id && activePlanModalMeal ? (
              <PlannerMealEditor
                key={activePlanModalMeal.id}
                meal={activePlanModalMeal}
                filters={savedMealFilters}
                productMap={savedProductMap}
                productPlan={Boolean(activePlanModalPlan.product_items?.length)}
                onSave={(name, items, filterId) => activePlanModalPlan.product_items?.length
                  ? updateSavedMealPlanProducts(activePlanModalPlan.id, items)
                  : updateSavedMeal(activePlanModalMeal.id, name, items, filterId)}
                onClose={closePlanMealModal}
              />
            ) : activePlanModalMeals.length > 1 ? (
              <>
                <div className="meal-menu-plan-modal-group">
                  {activePlanModalMeals.map((meal, mealIndex) => (
                    <section key={`${meal.id}:${mealIndex}`} className="meal-menu-group-meal">
                      <div className="meal-menu-group-meal-head">
                        <div className="meal-menu-group-meal-title">
                          <h4>{meal.name}</h4>
                          <MealNutritionInline items={meal.items} productMap={savedProductMap} />
                        </div>
                      </div>
                      <MealItemsTable
                        items={meal.items}
                        productMap={savedProductMap}
                        mobileWeightFirst
                        caption={`Продукты в приёме пищи «${meal.name}»`}
                      />
                    </section>
                  ))}
                  <MealGroupTotals
                    meals={activePlanModalMeals}
                    identifier={activePlanModalLabel}
                    productMap={savedProductMap}
                  />
                </div>
                <div className="meal-menu-plan-modal-actions">
                  {!activePlanModalIsFilterGroup && (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        setExpandedPlanId(null)
                        setEditingPlanId(activePlanModalPlan.id)
                      }}
                    >
                      Редактировать
                    </button>
                  )}
                  <button type="button" className="ghost" onClick={closePlanMealModal}>
                    Закрыть
                  </button>
                </div>
              </>
            ) : activePlanModalMeal ? (
              <>
                <MealItemsTable
                  items={activePlanModalMeal.items}
                  productMap={savedProductMap}
                  mobileWeightFirst
                  caption={`Продукты в приёме пищи «${activePlanModalMeal.name}»`}
                />
                <div className="meal-menu-plan-modal-actions">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setExpandedPlanId(null)
                      setEditingPlanId(activePlanModalPlan.id)
                    }}
                  >
                    Редактировать
                  </button>
                  <button type="button" className="ghost" onClick={closePlanMealModal}>
                    Закрыть
                  </button>
                </div>
              </>
            ) : null}
          </section>
        </div>
      )}
      {shoppingResult && (
        <div
          className="modal-overlay meal-menu-shopping-overlay"
          role="presentation"
          onClick={() => {
            setShoppingImportInfoOpen(false)
            setShoppingResult(null)
          }}
        >
          <section
            className="modal-content meal-menu-shopping-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="meal-menu-shopping-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="meal-menu-shopping-print-brand" aria-hidden="true">
              <img src="/favicon.png" alt="" />
              <span>MLF</span>
            </div>
            <header className="meal-menu-shopping-modal-head">
              <div>
                <h3 id="meal-menu-shopping-title">Список закупок</h3>
                <p>
                  {new Intl.DateTimeFormat('ru-RU').format(new Date(`${shoppingResult.from}T12:00:00`))}
                  {' — '}
                  {new Intl.DateTimeFormat('ru-RU').format(new Date(`${shoppingResult.to}T12:00:00`))}
                </p>
              </div>
              <button
                type="button"
                className="icon-close meal-menu-shopping-close"
                onClick={() => {
                  setShoppingImportInfoOpen(false)
                  setShoppingResult(null)
                }}
                aria-label="Закрыть список закупок"
                autoFocus
              >
                ×
              </button>
            </header>
            {Boolean(shoppingResult.omitted?.length) && <p className="banner error" role="status">Неполный список: не включены блюда без состава — {shoppingResult.omitted?.join(', ')}.</p>}
            <div className="meal-menu-shopping-table-wrap">
              <table className="meal-menu-shopping-table">
                <thead>
                  <tr>
                    <th scope="col">Продукт</th>
                    <th scope="col">Вес</th>
                  </tr>
                </thead>
                <tbody>
                  {shoppingResult.items.map((item) => (
                    <tr key={item.productId}>
                      <th scope="row">{item.name}</th>
                      <td>{formatNumber(item.weightGrams)} г</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shoppingExportError && <p className="meal-menu-error" role="alert">{shoppingExportError}</p>}
            <div className="meal-menu-shopping-modal-actions">
              <button
                type="button"
                className="ghost"
                onClick={() => void handleExportShoppingList()}
                disabled={exportingShoppingList}
              >
                {exportingShoppingList ? 'Экспорт…' : 'Экспорт в Excel'}
              </button>
              <input
                ref={shoppingImportInputRef}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                hidden
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ''
                  if (file) void handleImportShoppingValues(file)
                }}
              />
              <div className="meal-menu-shopping-import-action">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setShoppingImportInfoOpen(false)
                    shoppingImportInputRef.current?.click()
                  }}
                  disabled={exportingShoppingList}
                >
                  Экспорт с данными
                </button>
                <button
                  type="button"
                  className="info-button"
                  aria-label="Информация об экспорте с данными"
                  aria-expanded={shoppingImportInfoOpen}
                  aria-controls={shoppingImportInfoId}
                  onClick={() => setShoppingImportInfoOpen((open) => !open)}
                >
                  i
                </button>
                {shoppingImportInfoOpen && (
                  <p
                    id={shoppingImportInfoId}
                    className="meal-menu-shopping-import-info"
                    role="tooltip"
                  >
                    Укажите предыдущий документ с заполненными данными, при совпадении продуктов информация применятся к новому экспорту
                  </p>
                )}
              </div>
              <button type="button" className="ghost" onClick={() => handlePrintShoppingList(false)}>
                Распечатать
              </button>
              <button type="button" className="ghost" onClick={() => handlePrintShoppingList(true)}>
                Распечатать с белым фоном
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setShoppingImportInfoOpen(false)
                  setShoppingResult(null)
                }}
              >
                Закрыть
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  )
}

export function MealMenuView() {
  const {
    savedProducts,
    savedMeals,
    savedMealFilters,
    addSavedProduct,
    addSavedMeal,
    updateSavedMeal,
    updateSavedMeals,
    deleteSavedMeal,
    addSavedMealFilter,
    updateSavedMealFilter,
    deleteSavedMealFilter,
    refreshSavedMealFilters,
  } = useData()
  const formHeadingId = useId()
  const productSuggestionsId = useId()
  const menuInfoId = useId()
  const draftCounter = useRef(0)
  const [editorOpen, setEditorOpen] = useState(false)
  const [filterManagerOpen, setFilterManagerOpen] = useState(false)
  const [activeFilter, setActiveFilter] = useState<MealMenuFilter | null>(null)
  const [editingMealId, setEditingMealId] = useState<string | null>(null)
  const [mealName, setMealName] = useState('')
  const [mealFilterId, setMealFilterId] = useState<string | null>(null)
  const [selectedProductId, setSelectedProductId] = useState('')
  const [productDraft, setProductDraft] = useState<MealProductDraft>(EMPTY_PRODUCT_DRAFT)
  const [draftItems, setDraftItems] = useState<DraftMealItem[]>([])
  const [expandedMealGroupKey, setExpandedMealGroupKey] = useState<string | null>(null)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [deletingMealId, setDeletingMealId] = useState<string | null>(null)
  const [copyingMealId, setCopyingMealId] = useState<string | null>(null)
  const [productSuggestionsOpen, setProductSuggestionsOpen] = useState(false)
  const [menuInfoOpen, setMenuInfoOpen] = useState(false)
  const [addingProduct, setAddingProduct] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const sortedSavedProducts = useMemo(
    () => [...savedProducts].sort((left, right) => left.name.localeCompare(right.name, 'ru')),
    [savedProducts],
  )
  const savedProductMap = useMemo(
    () => new Map(savedProducts.map((product) => [product.id, product])),
    [savedProducts],
  )
  const productSuggestions = useMemo(() => {
    const query = normalizeProductName(productDraft.productName)
    if (!query || selectedProductId) return []
    return savedProducts
      .filter((product) => normalizeProductName(product.name).includes(query))
      .slice(0, 6)
  }, [productDraft.productName, savedProducts, selectedProductId])
  const sortedMeals = useMemo(
    () => [...savedMeals].sort((left, right) => right.created_at.localeCompare(left.created_at)),
    [savedMeals],
  )
  const mealGroups = useMemo(() => groupSavedMeals(sortedMeals), [sortedMeals])
  const mealFilterOptions = useMemo(() => [
    { id: 'groups' as MealMenuFilter, label: 'Группы' },
    ...savedMealFilters.map((filter) => ({
      id: `filter:${filter.id}` as MealMenuFilter,
      label: filter.name,
    })),
  ], [savedMealFilters])
  const effectiveActiveFilter = activeFilter?.startsWith('filter:')
    && !savedMealFilters.some((filter) => `filter:${filter.id}` === activeFilter)
    ? null
    : activeFilter
  const effectiveMealFilterId = getAvailableMealFilterId(mealFilterId, savedMealFilters)
  const visibleMealGroups = useMemo(
    () => mealGroups.filter((group) => matchesMealMenuFilter(group, effectiveActiveFilter)),
    [effectiveActiveFilter, mealGroups],
  )

  const busy = addingProduct || submitting
  const selectedProduct = selectedProductId ? savedProductMap.get(selectedProductId) ?? null : null
  const existingProductSelected = Boolean(selectedProductId)

  const resetProductDraft = () => {
    setSelectedProductId('')
    setProductDraft(EMPTY_PRODUCT_DRAFT)
    setProductSuggestionsOpen(false)
  }

  const resetEditor = () => {
    setEditingMealId(null)
    setMealName('')
    setMealFilterId(null)
    setDraftItems([])
    setEditorError(null)
    resetProductDraft()
  }

  const appendDraftItem = (productId: string, weightGrams: number) => {
    draftCounter.current += 1
    setDraftItems((current) => [...current, {
      draftId: `meal-product-${draftCounter.current}`,
      saved_product_id: productId,
      weight_grams: weightGrams,
      weightInput: String(weightGrams),
    }])
  }

  const handleWeightChange = (draftId: string, value: string) => {
    const parsedWeight = parseNumber(value)
    setDraftItems((current) => current.map((item) => (
      item.draftId === draftId
        ? {
            ...item,
            weightInput: value,
            weight_grams: Number.isFinite(parsedWeight) && parsedWeight > 0 ? parsedWeight : 0,
          }
        : item
    )))
    setEditorError(null)
  }

  const handleEditMeal = (meal: SavedMeal) => {
    setEditingMealId(meal.id)
    setMealName(meal.name)
    setMealFilterId(meal.filter_id)
    setDraftItems(meal.items.map((item) => {
      draftCounter.current += 1
      return {
        ...item,
        draftId: `meal-product-${draftCounter.current}`,
        weightInput: String(item.weight_grams),
      }
    }))
    resetProductDraft()
    setEditorError(null)
    setListError(null)
    setEditorOpen(true)
  }

  const handleProductSelection = (productId: string) => {
    setSelectedProductId(productId)
    setEditorError(null)
    setProductSuggestionsOpen(false)
    if (!productId) {
      setProductDraft((current) => ({
        ...EMPTY_PRODUCT_DRAFT,
        weightGrams: current.weightGrams,
      }))
      return
    }

    const product = savedProductMap.get(productId)
    if (!product) {
      setEditorError('Выбранный продукт больше не найден. Выберите другой продукт.')
      return
    }
    setProductDraft((current) => ({
      productName: product.name,
      weightGrams: current.weightGrams,
      caloriesPer100g: String(product.calories_per_100g),
      proteinsPer100g: String(product.proteins_per_100g),
      fatsPer100g: String(product.fats_per_100g),
      carbohydratesPer100g: String(product.carbohydrates_per_100g),
      category: product.category,
    }))
  }

  const updateProductDraft = (field: keyof MealProductDraft, value: string) => {
    setProductDraft((current) => ({ ...current, [field]: value }))
    setEditorError(null)
  }

  const handleAddProduct = async () => {
    const weight = parseNumber(productDraft.weightGrams)
    if (!Number.isFinite(weight) || weight <= 0) {
      setEditorError('Укажите вес продукта больше нуля')
      return
    }
    if (draftItems.length >= 100) {
      setEditorError('В один приём пищи можно добавить не более 100 продуктов')
      return
    }

    if (selectedProductId) {
      if (!savedProductMap.has(selectedProductId)) {
        setEditorError('Выбранный продукт больше не найден. Выберите другой продукт.')
        return
      }
      appendDraftItem(selectedProductId, weight)
      setEditorError(null)
      resetProductDraft()
      return
    }

    const productName = productDraft.productName.trim()
    const calories = parseNumber(productDraft.caloriesPer100g)
    const proteins = parseNumber(productDraft.proteinsPer100g)
    const fats = parseNumber(productDraft.fatsPer100g)
    const carbohydrates = parseNumber(productDraft.carbohydratesPer100g)

    if (!productName) {
      setEditorError('Укажите название продукта')
      return
    }
    if (
      !productDraft.caloriesPer100g.trim()
      || !productDraft.proteinsPer100g.trim()
      || !productDraft.fatsPer100g.trim()
      || !productDraft.carbohydratesPer100g.trim()
    ) {
      setEditorError('Заполните все значения КБЖУ на 100 г')
      return
    }
    if (!Number.isFinite(calories) || calories <= 0) {
      setEditorError('Калорийность на 100 г должна быть больше нуля')
      return
    }
    if (
      !Number.isFinite(proteins) || proteins < 0
      || !Number.isFinite(fats) || fats < 0
      || !Number.isFinite(carbohydrates) || carbohydrates < 0
    ) {
      setEditorError('Белки, жиры и углеводы не могут быть отрицательными')
      return
    }

    const duplicate = savedProducts.find(
      (product) => normalizeProductName(product.name) === normalizeProductName(productName),
    )
    if (duplicate) {
      setEditorError(`Продукт «${duplicate.name}» уже сохранён. Выберите его из списка.`)
      return
    }

    setAddingProduct(true)
    setEditorError(null)
    try {
      const savedProduct = await addSavedProduct(
        productName,
        calories,
        proteins,
        fats,
        carbohydrates,
        productDraft.category,
        false,
      )
      appendDraftItem(savedProduct.id, weight)
      resetProductDraft()
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      setEditorError(
        /duplicate|unique|уже (?:есть|существует|сохран)/iu.test(message)
          ? 'Продукт с таким названием уже сохранён. Выберите его из списка.'
          : message || 'Не удалось сохранить продукт',
      )
    } finally {
      setAddingProduct(false)
    }
  }

  const handleSaveMeal = async () => {
    if (!mealName.trim()) {
      setEditorError('Укажите название приёма пищи')
      return
    }
    if (!draftItems.length) {
      setEditorError('Добавьте хотя бы один продукт')
      return
    }
    if (draftItems.some((item) => {
      const weight = parseNumber(item.weightInput)
      return !item.weightInput.trim() || !Number.isFinite(weight) || weight <= 0
    })) {
      setEditorError('Укажите граммовку больше нуля для каждого продукта')
      return
    }
    if (draftItems.some((item) => !savedProductMap.has(item.saved_product_id))) {
      setEditorError('Один из продуктов был удалён. Уберите его из списка перед сохранением.')
      return
    }

    setSubmitting(true)
    setEditorError(null)
    try {
      const items: SavedMealItem[] = draftItems.map(({
        draftId: _draftId,
        weightInput,
        ...item
      }) => ({
        ...item,
        weight_grams: parseNumber(weightInput),
      }))
      if (editingMealId) {
        await updateSavedMeal(editingMealId, mealName.trim(), items, effectiveMealFilterId)
      } else {
        await addSavedMeal(mealName.trim(), items, effectiveMealFilterId)
      }
      setExpandedMealGroupKey(null)
      resetEditor()
      setEditorOpen(false)
    } catch (error) {
      setEditorError(error instanceof Error ? error.message : 'Не удалось сохранить приём пищи')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteMeal = async (meal: SavedMeal, groupKey: string) => {
    const confirmed = window.confirm(`Удалить приём пищи «${meal.name}»?`)
    if (!confirmed) return

    setDeletingMealId(meal.id)
    setListError(null)
    try {
      await deleteSavedMeal(meal.id)
      setExpandedMealGroupKey((current) => current === groupKey ? null : current)
    } catch (error) {
      setListError(error instanceof Error ? error.message : 'Не удалось удалить приём пищи')
    } finally {
      setDeletingMealId(null)
    }
  }

  const handleCopyMeal = async (meal: SavedMeal, groupKey: string) => {
    setCopyingMealId(meal.id)
    setListError(null)
    try {
      await addSavedMeal(
        getCopiedMealName(meal.name, savedMeals),
        meal.items.map((item) => ({ ...item })),
        meal.filter_id,
      )
      setExpandedMealGroupKey(groupKey)
    } catch (error) {
      setListError(error instanceof Error ? error.message : 'Не удалось создать копию приёма пищи')
    } finally {
      setCopyingMealId(null)
    }
  }

  const handleCancelEditor = () => {
    setExpandedMealGroupKey(null)
    resetEditor()
    setEditorOpen(false)
  }

  const mealEditor = editorOpen ? (
        <section key={editingMealId ?? 'new-meal'} className="meal-menu-editor" aria-labelledby={formHeadingId} aria-busy={busy}>
          <div className="meal-menu-editor-heading">
            <h3 id={formHeadingId}>{editingMealId ? 'Редактировать приём пищи' : 'Новый приём пищи'}</h3>
            {editingMealId && (
              <div className="meal-menu-editor-heading-actions">
                <button
                  type="button"
                  className="edit-button meal-menu-editor-save-edit"
                  onClick={() => void handleSaveMeal()}
                  disabled={busy}
                  aria-label="Сохранить изменения приёма пищи"
                  title="Сохранить изменения"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M5 12.5l4.2 4.2L19 7" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="edit-button meal-menu-editor-cancel-edit active"
                  onClick={handleCancelEditor}
                  disabled={busy}
                  aria-label="Отменить редактирование приёма пищи"
                  aria-pressed="true"
                  title="Отменить редактирование"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <circle cx="12" cy="12" r="8.5" />
                    <path d="M6 6l12 12" />
                  </svg>
                </button>
              </div>
            )}
          </div>

          <div className="form-group meal-menu-name-field">
            <label htmlFor="meal-menu-name">Название приёма пищи</label>
            <input
              id="meal-menu-name"
              type="text"
              value={mealName}
              onChange={(event) => {
                setMealName(event.target.value)
                setEditorError(null)
              }}
              placeholder="Например, завтрак"
              maxLength={120}
              autoComplete="off"
              disabled={busy}
            />
          </div>

          <MealFilterSelect
            filters={savedMealFilters}
            value={effectiveMealFilterId}
            onChange={(filterId) => {
              setMealFilterId(filterId)
              setEditorError(null)
            }}
            disabled={busy}
            className="form-group meal-menu-meal-filter-field"
            ariaLabel="Фильтр приёма пищи"
          />

          <fieldset className="meal-menu-product-editor" disabled={busy}>
            <legend>Добавить продукт</legend>

            <div className="meal-menu-product-main-grid">
              <div className="form-group meal-menu-saved-product-field">
                <label htmlFor="meal-menu-saved-product">Из сохранённых продуктов</label>
                <select
                  id="meal-menu-saved-product"
                  value={selectedProductId}
                  onChange={(event) => handleProductSelection(event.target.value)}
                >
                  <option value="">Ввести новый продукт</option>
                  {sortedSavedProducts.map((product) => (
                    <option key={product.id} value={product.id}>{product.name}</option>
                  ))}
                </select>
              </div>

              <div className="form-group meal-menu-product-name-field">
                <label htmlFor="meal-menu-product-name">Название продукта</label>
                <div
                  className="product-name-autocomplete"
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) {
                      setProductSuggestionsOpen(false)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setProductSuggestionsOpen(false)
                  }}
                >
                  <input
                    id="meal-menu-product-name"
                    type="text"
                    value={selectedProduct?.name ?? productDraft.productName}
                    onChange={(event) => {
                      updateProductDraft('productName', event.target.value)
                      setProductSuggestionsOpen(true)
                    }}
                    onFocus={() => setProductSuggestionsOpen(true)}
                    placeholder="Название"
                    maxLength={160}
                    autoComplete="off"
                    disabled={busy || existingProductSelected}
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={productSuggestionsOpen && productSuggestions.length > 0}
                    aria-controls={productSuggestionsId}
                  />
                  {productSuggestionsOpen && productSuggestions.length > 0 && (
                    <div id={productSuggestionsId} className="product-name-suggestions" role="listbox">
                      {productSuggestions.map((product) => (
                        <button
                          key={product.id}
                          type="button"
                          className="product-name-suggestion"
                          role="option"
                          aria-selected={false}
                          onClick={() => handleProductSelection(product.id)}
                        >
                          <strong>{product.name}</strong>
                          <span>
                            {product.calories_per_100g} ккал · Б <span className="macro-protein">{product.proteins_per_100g}</span>
                            {' · '}Ж <span className="macro-fat">{product.fats_per_100g}</span> · У <span className="macro-carbohydrate">{product.carbohydrates_per_100g}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="form-group meal-menu-weight-field">
                <label htmlFor="meal-menu-weight">Вес, г</label>
                <input
                  id="meal-menu-weight"
                  type="number"
                  value={productDraft.weightGrams}
                  onChange={(event) => updateProductDraft('weightGrams', event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key !== 'Enter'
                      || event.repeat
                      || !selectedProductId
                      || busy
                    ) return

                    event.preventDefault()
                    void handleAddProduct()
                  }}
                  placeholder="0"
                  min="0"
                  step="0.1"
                  inputMode="decimal"
                />
              </div>

              <div className="form-group meal-menu-product-category-field">
                <label htmlFor="meal-menu-product-category">Категория</label>
                <select
                  id="meal-menu-product-category"
                  value={selectedProduct?.category ?? productDraft.category}
                  onChange={(event) => updateProductDraft('category', event.target.value)}
                  disabled={busy || existingProductSelected}
                >
                  {PRODUCT_CATEGORIES.map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
              </div>
            </div>

            <p className="meal-menu-nutrition-label">КБЖУ на 100 г</p>
            <div className="meal-menu-nutrition-grid">
              <div className="form-group">
                <label htmlFor="meal-menu-calories">Ккал</label>
                <input
                  id="meal-menu-calories"
                  type="number"
                  value={selectedProduct ? String(selectedProduct.calories_per_100g) : productDraft.caloriesPer100g}
                  onChange={(event) => updateProductDraft('caloriesPer100g', event.target.value)}
                  placeholder="0"
                  min="0"
                  step="0.1"
                  inputMode="decimal"
                  disabled={busy || existingProductSelected}
                />
              </div>
              <div className="form-group">
                <label htmlFor="meal-menu-proteins">Белки, г</label>
                <input
                  id="meal-menu-proteins"
                  type="number"
                  value={selectedProduct ? String(selectedProduct.proteins_per_100g) : productDraft.proteinsPer100g}
                  onChange={(event) => updateProductDraft('proteinsPer100g', event.target.value)}
                  placeholder="0"
                  min="0"
                  step="0.1"
                  inputMode="decimal"
                  disabled={busy || existingProductSelected}
                />
              </div>
              <div className="form-group">
                <label htmlFor="meal-menu-fats">Жиры, г</label>
                <input
                  id="meal-menu-fats"
                  type="number"
                  value={selectedProduct ? String(selectedProduct.fats_per_100g) : productDraft.fatsPer100g}
                  onChange={(event) => updateProductDraft('fatsPer100g', event.target.value)}
                  placeholder="0"
                  min="0"
                  step="0.1"
                  inputMode="decimal"
                  disabled={busy || existingProductSelected}
                />
              </div>
              <div className="form-group">
                <label htmlFor="meal-menu-carbohydrates">Углеводы, г</label>
                <input
                  id="meal-menu-carbohydrates"
                  type="number"
                  value={selectedProduct ? String(selectedProduct.carbohydrates_per_100g) : productDraft.carbohydratesPer100g}
                  onChange={(event) => updateProductDraft('carbohydratesPer100g', event.target.value)}
                  placeholder="0"
                  min="0"
                  step="0.1"
                  inputMode="decimal"
                  disabled={busy || existingProductSelected}
                />
              </div>
            </div>

            {!existingProductSelected && (
              <p className="meal-menu-product-note">
                Новый продукт будет сохранён в разделе «Продукты».
              </p>
            )}

            <button
              type="button"
              className="ghost meal-menu-add-product"
              onClick={() => void handleAddProduct()}
              disabled={busy}
            >
              {addingProduct ? 'Сохранение продукта…' : 'Добавить продукт'}
            </button>
          </fieldset>

          {draftItems.length > 0 && (
            <div className="meal-menu-draft">
              <h4>Продукты в приёме пищи</h4>
              <MealItemsTable
                items={draftItems}
                productMap={savedProductMap}
                caption="Добавленные продукты и общее КБЖУ"
                editingDisabled={busy}
                onWeightChange={handleWeightChange}
                onRemove={(draftId) => {
                  setDraftItems((current) => current.filter((item) => item.draftId !== draftId))
                  setEditorError(null)
                }}
              />
            </div>
          )}

          {addingProduct && <p className="empty" role="status">Новый продукт сохраняется в разделе «Продукты»…</p>}
          {editorError && <p className="meal-menu-error" role="alert">{editorError}</p>}

          <div className="meal-menu-editor-actions">
            <button
              type="button"
              className="primary"
              onClick={() => void handleSaveMeal()}
              disabled={busy}
            >
              {submitting
                ? 'Сохранение…'
                : editingMealId ? 'Сохранить изменения' : 'Сохранить приём пищи'}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={handleCancelEditor}
              disabled={busy}
            >
              Отмена
            </button>
          </div>
        </section>
  ) : null

  return (
    <section className="meal-menu" aria-label="Сохранённые приёмы пищи">
      <div className="meal-menu-toolbar">
        {!editorOpen && (
          <>
            <button
              type="button"
              className="add-button meal-menu-add-button"
              onClick={() => {
                resetEditor()
                setEditorOpen(true)
              }}
            >
              Добавить приём пищи
            </button>
            <button
              type="button"
              className="ghost meal-menu-manage-filters"
              onClick={() => setFilterManagerOpen(true)}
              aria-label="Управление фильтрами приёмов пищи"
              aria-haspopup="dialog"
              aria-expanded={filterManagerOpen}
              aria-controls="meal-menu-filter-manager-modal"
              title="Фильтры"
            >
              <MealFiltersIcon />
            </button>
            <div className="meal-menu-filters" aria-label="Фильтры приёмов пищи">
              {mealFilterOptions.map(({ id: filter, label }) => (
                <button
                  key={filter}
                  type="button"
                  className={`ghost meal-menu-filter-button${effectiveActiveFilter === filter ? ' active' : ''}`}
                  aria-pressed={effectiveActiveFilter === filter}
                  onClick={() => {
                    setActiveFilter((current) => current === filter ? null : filter)
                    setExpandedMealGroupKey(null)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {!editingMealId && mealEditor}
      <div className="meal-menu-list">
        <div className="meal-menu-list-heading">
          <h3>Сохранённые приёмы пищи</h3>
          <button
            type="button"
            className="info-button"
            aria-label="Информация о группировке приёмов пищи"
            aria-expanded={menuInfoOpen}
            aria-controls={menuInfoId}
            onClick={() => setMenuInfoOpen((open) => !open)}
          >
            i
          </button>
        </div>
        {menuInfoOpen && (
          <p id={menuInfoId} className="meal-menu-list-info">
            если к названию приема пищи добавить скобки и внутри задать одинаковые символы для разных приемов пищи, они группируются, например (день 1). Регистр букв не учитывается
          </p>
        )}
        {listError && <p className="meal-menu-error" role="alert">{listError}</p>}
        {sortedMeals.length === 0 ? (
          <p className="empty">Сохранённых приёмов пищи пока нет</p>
        ) : visibleMealGroups.length === 0 ? (
          <p className="empty">В этом разделе приёмов пищи пока нет</p>
        ) : visibleMealGroups.map((group) => {
          const expanded = expandedMealGroupKey === group.key
          const toggleGroup = () => setExpandedMealGroupKey((current) => (
            current === group.key ? null : group.key
          ))

          if (group.identifier !== null) {
            return (
              <SavedMealGroupCard
                key={group.key}
                groupKey={group.key}
                identifier={group.identifier}
                meals={group.meals}
                filters={savedMealFilters}
                productMap={savedProductMap}
                expanded={expanded}
                deletingMealId={deletingMealId}
                copyingMealId={copyingMealId}
                actionsDisabled={Boolean(deletingMealId) || Boolean(copyingMealId) || editorOpen}
                onToggle={toggleGroup}
                onClose={() => setExpandedMealGroupKey(null)}
                onSave={async (drafts) => {
                  await updateSavedMeals(drafts.map((draft) => {
                    const items: SavedMealItem[] = draft.items.map(({
                      draftId: _draftId,
                      weightInput,
                      ...item
                    }) => ({
                      ...item,
                      weight_grams: parseNumber(weightInput),
                    }))
                    return {
                      id: draft.id,
                      name: draft.name.trim(),
                      items,
                      filter_id: draft.filter_id,
                    }
                  }))
                }}
                onCopy={(meal) => void handleCopyMeal(meal, group.key)}
                onDelete={(meal) => void handleDeleteMeal(meal, group.key)}
              />
            )
          }

          const meal = group.meals[0]
          if (editingMealId === meal.id) {
            return mealEditor
          }

          return (
            <SavedMealCard
              key={group.key}
              groupKey={group.key}
              meal={meal}
              productMap={savedProductMap}
              expanded={expanded}
              deleting={deletingMealId === meal.id}
              copying={copyingMealId === meal.id}
              actionsDisabled={Boolean(deletingMealId) || Boolean(copyingMealId) || editorOpen}
              onToggle={toggleGroup}
              onEdit={() => handleEditMeal(meal)}
              onCopy={() => void handleCopyMeal(meal, group.key)}
              onDelete={() => void handleDeleteMeal(meal, group.key)}
            />
          )
        })}
      </div>
      {filterManagerOpen && (
        <MealFiltersModal
          filters={savedMealFilters}
          onAdd={addSavedMealFilter}
          onRename={updateSavedMealFilter}
          onDelete={deleteSavedMealFilter}
          onRefresh={refreshSavedMealFilters}
          onClose={() => setFilterManagerOpen(false)}
        />
      )}
    </section>
  )
}
