import { Badge, Button, Group, Modal, SegmentedControl, Select, Stack, Table, TextInput, Textarea } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { useForm } from '@mantine/form'
import { useDebouncedValue } from '@mantine/hooks'
import { IconPlus, IconSearch } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { History, HistoryCategory } from '../api/types'
import { useAuth } from '../auth'
import { Empty, fmtDate, isoDate, Loading, notifyError, notifyOk } from '../components/common'
import { IcdSelect, IngredientSelect } from '../components/pickers'

const CATS: HistoryCategory[] = ['PERSONAL', 'ALLERGY', 'HABIT', 'FAMILY']

export function HistoryPanel({ patientId }: { patientId: number }) {
  const { t, i18n } = useTranslation()
  const { can } = useAuth()
  const [cat, setCat] = useState('ALL')
  const [editing, setEditing] = useState<History | 'new' | null>(null)
  const [search, setSearch] = useState('')
  const [q] = useDebouncedValue(search, 250)
  const [on, setOn] = useState<string | null>(null)
  const query = useQuery({
    queryKey: ['history', patientId, cat, q, on],
    queryFn: () => api.get<History[]>(`/patients/${patientId}/history`,
      { category: cat === 'ALL' ? null : cat, q, occurred_on: isoDate(on) }),
  })
  return (
    <Stack>
      <Group justify="space-between">
        <SegmentedControl value={cat} onChange={setCat} size="xs"
          data={[{ value: 'ALL', label: t('common.all') }, ...CATS.map((c) => ({ value: c, label: t(`history.${c}`) }))]} />
        {can('HISTORY_WRITE') && (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEditing('new')}>
            {t('history.add')}
          </Button>
        )}
      </Group>
      <Group>
        <TextInput size="xs" w={260} leftSection={<IconSearch size={14} />} placeholder={t('history.search')}
          value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
        <DateInput size="xs" w={180} clearable valueFormat="DD/MM/YYYY" placeholder={t('history.occurredOn')}
          aria-label={t('history.occurredOn')} value={on} onChange={(v) => setOn(isoDate(v))} />
      </Group>
      {query.isLoading ? (
        <Loading />
      ) : !query.data?.length ? (
        <Empty />
      ) : (
        <Table.ScrollContainer minWidth={640}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('history.category')}</Table.Th>
                <Table.Th>{t('history.name')}</Table.Th>
                <Table.Th>ICD-10 / {t('history.ingredient')}</Table.Th>
                <Table.Th>{t('history.occurredOn')}</Table.Th>
                <Table.Th>{t('common.status')}</Table.Th>
                {can('HISTORY_WRITE') && <Table.Th />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {query.data.map((h) => (
                <Table.Tr key={h.id}>
                  <Table.Td>
                    <Badge variant="light" color={h.category === 'ALLERGY' ? 'red' : 'gray'}>
                      {t(`history.${h.category}`)}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    {h.name}
                    {h.note ? ` – ${h.note}` : ''}
                  </Table.Td>
                  <Table.Td>
                    {h.icd10 ? `${h.icd10.code} ${i18n.language === 'en' ? h.icd10.name_en : h.icd10.name_vi}` : ''}
                    {h.ingredient?.name ?? ''}
                  </Table.Td>
                  <Table.Td>{fmtDate(h.occurred_on)}</Table.Td>
                  <Table.Td>{t(`history.${h.status}`)}</Table.Td>
                  {can('HISTORY_WRITE') && (
                    <Table.Td>
                      <Button size="xs" variant="subtle" onClick={() => setEditing(h)}>
                        {t('common.edit')}
                      </Button>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {editing && (
        <HistoryModal patientId={patientId} item={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)} />
      )}
    </Stack>
  )
}

function HistoryModal({ patientId, item, onClose }: { patientId: number; item?: History; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const form = useForm({
    initialValues: {
      category: item?.category ?? 'PERSONAL',
      name: item?.name ?? '',
      icd10_code: item?.icd10?.code ?? null,
      ingredient_code: item?.ingredient?.code ?? null,
      status: item?.status ?? 'ACTIVE',
      occurred_on: item?.occurred_on ?? null,
      note: item?.note ?? '',
    },
    validate: {
      name: (v) => (v.trim() ? null : t('common.required')),
      icd10_code: (v, a) => (['PERSONAL', 'FAMILY'].includes(a.category) && !v ? t('common.required') : null),
      ingredient_code: (v, a) => (a.category === 'ALLERGY' && !v && !a.icd10_code ? t('common.required') : null),
    },
  })
  const cat = form.values.category

  const submit = form.onSubmit(async (v) => {
    setBusy(true)
    const body = { ...v, occurred_on: isoDate(v.occurred_on) }
    try {
      if (item) await api.put(`/history/${item.id}`, { ...body, version: item.version })
      else await api.post(`/patients/${patientId}/history`, body)
      notifyOk()
      void qc.invalidateQueries({ queryKey: ['history', patientId] })
      onClose()
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
    }
  })

  return (
    <Modal opened onClose={onClose} title={item ? t('common.edit') : t('history.add')} size="lg">
      <form noValidate onSubmit={submit}>
        <Stack>
          <SegmentedControl data={CATS.map((c) => ({ value: c, label: t(`history.${c}`) }))}
            {...form.getInputProps('category')} />
          <TextInput label={t('history.name')} required {...form.getInputProps('name')} />
          {cat !== 'HABIT' && (
            <IcdSelect label="ICD-10" placeholder={t('diagnosis.searchIcd')} required={cat !== 'ALLERGY'}
              initialLabel={item?.icd10 ? `${item.icd10.code} – ${item.icd10.name_vi}` : undefined}
              {...form.getInputProps('icd10_code')} />
          )}
          {cat === 'ALLERGY' && (
            <IngredientSelect label={t('history.ingredient')} initialLabel={item?.ingredient?.name}
              {...form.getInputProps('ingredient_code')} />
          )}
          <Group grow>
            <DateInput label={t('history.occurredOn')} valueFormat="DD/MM/YYYY" clearable maxDate={new Date()}
              {...form.getInputProps('occurred_on')} />
            <Select label={t('common.status')} data={['ACTIVE', 'RESOLVED'].map((s) => ({ value: s, label: t(`history.${s}`) }))}
              {...form.getInputProps('status')} />
          </Group>
          <Textarea label={t('common.note')} autosize {...form.getInputProps('note')} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" loading={busy}>{t('common.save')}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}
