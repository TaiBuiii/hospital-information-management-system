import { MultiSelect, Select, type ComboboxItem, type OptionsFilter, type SelectProps } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { Department, Drug, Icd10, Ingredient, Loinc, ParaType, Service } from '../api/types'

type PickerProps = Omit<SelectProps, 'data' | 'onChange' | 'value'> & {
  value?: string | null
  onChange?: (v: string | null) => void
  /** Label of the value the picker is mounted with (e.g. when editing). */
  initialLabel?: string
}

interface Option {
  value: string
  label: string
}

/** Lower-case without Vietnamese marks, so "dai thao" matches "Đái tháo". */
const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()

const accentFree: OptionsFilter = ({ options, search }) =>
  (options as ComboboxItem[]).filter((o) => plain(o.label).includes(plain(search)))

const keepAll: OptionsFilter = ({ options }) => options

/**
 * Select whose options come from a server-side search. The chosen option is remembered, so it keeps its
 * label whatever the current search returns, and re-opening the list is not filtered by that label.
 */
function RemoteSelect<T>({ queryKey, search: fetchItems, toOption, onItem, value = null, onChange, initialLabel,
  ...props }: PickerProps & {
  queryKey: unknown[]
  search: (q: string) => Promise<T[]>
  toOption: (item: T) => Option
  onItem?: (item: T | null) => void
}) {
  const [text, setText] = useState('')
  const [debounced] = useDebouncedValue(text, 250)
  const [picked, setPicked] = useState<Option | null>(
    value && initialLabel ? { value, label: initialLabel } : null,
  )
  const known = picked && picked.value === value ? picked : null
  const q = known && debounced === known.label ? '' : debounced
  const query = useQuery({
    queryKey: [...queryKey, q],
    queryFn: () => fetchItems(q),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
  const items = query.data ?? []
  const options = items.map(toOption)
  const found = known ? null : options.find((o) => o.value === value)
  if (found) setPicked(found) // first time we learn the label of a preset value
  const selected = known ?? found
  const data = selected && !options.some((o) => o.value === selected.value) ? [selected, ...options] : options

  return (
    <Select
      searchable
      filter={keepAll}
      data={data}
      value={value}
      onSearchChange={setText}
      onChange={(v) => {
        setPicked(data.find((o) => o.value === v) ?? null)
        onItem?.(items.find((item) => toOption(item).value === v) ?? null)
        onChange?.(v)
      }}
      nothingFoundMessage="—"
      {...props}
    />
  )
}

export function IcdSelect(props: PickerProps) {
  const { i18n } = useTranslation()
  return (
    <RemoteSelect<Icd10>
      clearable
      queryKey={['catalog', 'icd10']}
      search={(q) => api.get('/catalog/icd10', { q })}
      toOption={(x) => ({ value: x.code, label: `${x.code} – ${i18n.language === 'en' ? x.name_en : x.name_vi}` })}
      {...props}
    />
  )
}

export function DrugSelect({ onDrug, ...props }: PickerProps & { onDrug?: (d: Drug | null) => void }) {
  return (
    <RemoteSelect<Drug>
      queryKey={['catalog', 'drugs']}
      search={(q) => api.get('/catalog/drugs', { q })}
      toOption={(d) => ({ value: d.code, label: `${d.name} ${d.strength} (${d.form})` })}
      onItem={onDrug}
      {...props}
    />
  )
}

export function IngredientSelect(props: PickerProps) {
  return (
    <RemoteSelect<Ingredient>
      clearable
      queryKey={['catalog', 'ingredients']}
      search={(q) => api.get('/catalog/ingredients', { q })}
      toOption={(x) => ({ value: x.code, label: x.name })}
      {...props}
    />
  )
}

export function LoincSelect({ serviceCode, onLoinc, ...props }: PickerProps & {
  serviceCode?: string
  onLoinc?: (l: Loinc | null) => void
}) {
  return (
    <RemoteSelect<Loinc>
      queryKey={['catalog', 'loinc', serviceCode]}
      search={(q) => api.get('/catalog/loinc', q ? { q } : { service_code: serviceCode })}
      toOption={(l) => ({ value: l.internal_code, label: `${l.name} (${l.loinc_code})` })}
      onItem={onLoinc}
      {...props}
    />
  )
}

export function useDepartments() {
  return useQuery({
    queryKey: ['catalog', 'departments'],
    queryFn: () => api.get<Department[]>('/catalog/departments'),
    staleTime: Infinity,
  })
}

export function DepartmentSelect({ value = null, onChange, initialLabel: _, ...rest }: PickerProps) {
  const deps = useDepartments()
  return (
    <Select data={(deps.data ?? []).map((d) => ({ value: String(d.id), label: d.name }))} value={value}
      onChange={(v) => onChange?.(v)} {...rest} />
  )
}

function useServices(type?: ParaType) {
  return useQuery({
    queryKey: ['catalog', 'services', type ?? 'all'],
    queryFn: () => api.get<Service[]>('/catalog/services', { type, limit: 200 }),
    staleTime: Infinity,
  })
}

const serviceOption = (s: Service) => ({ value: s.code, label: `${s.code} – ${s.name}` })

export function ServiceMultiSelect({ type, value, onChange, label }: {
  type: ParaType
  value: string[]
  onChange: (v: string[]) => void
  label?: string
}) {
  const services = useServices(type)
  return (
    <MultiSelect searchable filter={accentFree} label={label} value={value} onChange={onChange}
      data={(services.data ?? []).map(serviceOption)} />
  )
}

export function ServiceSelect({ value, onChange, label }: {
  value: string
  onChange: (v: string) => void
  label?: string
}) {
  const services = useServices()
  return (
    <Select searchable filter={accentFree} label={label} value={value} allowDeselect={false}
      onChange={(v) => v && onChange(v)} data={(services.data ?? []).map(serviceOption)} />
  )
}
