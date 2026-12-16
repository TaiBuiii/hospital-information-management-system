import { Badge, Button, Checkbox, Group, Modal, SegmentedControl, Stack, Table, TextInput, Textarea } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useDebouncedValue } from '@mantine/hooks'
import { IconPlus, IconSearch, IconStarFilled } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { Diagnosis, Examination } from '../api/types'
import { Empty, fmtDateTime, Loading, notifyError, notifyOk } from '../components/common'
import { IcdSelect } from '../components/pickers'

export function ExamPanel({ encounterId, editable }: { encounterId: number; editable: boolean }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const query = useQuery({
    queryKey: ['exam', encounterId],
    queryFn: () => api.get<Examination | null>(`/encounters/${encounterId}/examination`),
    // A colleague's change surfaces as STALE_VERSION on save; it must not replace a note being typed.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const form = useForm({ initialValues: { symptoms: '', findings: '', treatment_plan: '' } })
  const sent = useRef<typeof form.values | null>(null) // what the save in flight carried
  useEffect(() => {
    if (query.data === undefined) return
    const server = {
      symptoms: query.data?.symptoms ?? '',
      findings: query.data?.findings ?? '',
      treatment_plan: query.data?.treatment_plan ?? '',
    }
    // Typing goes on while a save is in flight: those fields are newer than what comes back.
    const before = sent.current
    const next = { ...server }
    if (before) {
      const now = form.getValues()
      for (const key of Object.keys(next) as (keyof typeof next)[]) {
        if (now[key] !== before[key]) next[key] = now[key]
      }
    }
    sent.current = null
    form.setValues(next)
    form.resetDirty(server)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data])

  if (query.isLoading) return <Loading />
  const submit = form.onSubmit(async (v) => {
    setBusy(true)
    sent.current = v
    try {
      const saved = await api.put<Examination>(`/encounters/${encounterId}/examination`,
        { ...v, version: query.data?.version ?? null })
      notifyOk()
      qc.setQueryData(['exam', encounterId], saved)
    } catch (e) {
      sent.current = null // the reload below replaces the form with what is stored
      notifyError(e)
      void qc.invalidateQueries({ queryKey: ['exam', encounterId] })
    } finally {
      setBusy(false)
    }
  })
  return (
    <form noValidate onSubmit={submit}>
      <Stack>
        <Textarea label={t('exam.symptoms')} autosize minRows={3} readOnly={!editable} {...form.getInputProps('symptoms')} />
        <Textarea label={t('exam.findings')} autosize minRows={3} readOnly={!editable} {...form.getInputProps('findings')} />
        <Textarea label={t('exam.treatmentPlan')} autosize minRows={2} readOnly={!editable}
          {...form.getInputProps('treatment_plan')} />
        {editable && (
          <Group justify="flex-end">
            <Button type="submit" loading={busy} disabled={!form.isDirty()}>
              {t('common.save')}
            </Button>
          </Group>
        )}
      </Stack>
    </form>
  )
}

export function useDiagnoses(encounterId: number, q = '') {
  return useQuery({
    queryKey: ['diagnoses', encounterId, q],
    queryFn: () => api.get<Diagnosis[]>(`/encounters/${encounterId}/diagnoses`, { q }),
  })
}

export const icdName = (d: { icd10: { code: string; name_vi: string; name_en: string } }, lang: string) =>
  `${d.icd10.code} – ${lang === 'en' ? d.icd10.name_en : d.icd10.name_vi}`

export function DiagnosisPanel({ encounterId, editable }: { encounterId: number; editable: boolean }) {
  const { t, i18n } = useTranslation()
  const [search, setSearch] = useState('')
  const [q] = useDebouncedValue(search, 250)
  const all = useDiagnoses(encounterId)
  const query = useDiagnoses(encounterId, q)
  const [editing, setEditing] = useState<Diagnosis | 'new' | null>(null)
  return (
    <Stack>
      <Group justify="space-between">
        <TextInput size="xs" w={300} leftSection={<IconSearch size={14} />} placeholder={t('diagnosis.filter')}
          value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
        {editable && (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEditing('new')}>
            {t('diagnosis.add')}
          </Button>
        )}
      </Group>
      {query.isLoading ? (
        <Loading />
      ) : !query.data?.length ? (
        <Empty />
      ) : (
        <Table.ScrollContainer minWidth={560}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('diagnosis.icd10')}</Table.Th>
                <Table.Th>{t('diagnosis.type')}</Table.Th>
                <Table.Th>{t('common.note')}</Table.Th>
                <Table.Th>{t('common.date')}</Table.Th>
                {editable && <Table.Th />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {query.data.map((d) => (
                <Table.Tr key={d.id}>
                  <Table.Td>
                    <Group gap={6} wrap="nowrap">
                      {d.is_primary && <IconStarFilled size={14} color="var(--mantine-color-yellow-6)" />}
                      {icdName(d, i18n.language)}
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={d.type === 'FINAL' ? 'teal' : 'gray'}>
                      {t(`diagnosis.${d.type}`)}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{d.note}</Table.Td>
                  <Table.Td>{fmtDateTime(d.diagnosed_at)}</Table.Td>
                  {editable && (
                    <Table.Td>
                      <Button size="xs" variant="subtle" onClick={() => setEditing(d)}>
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
        <DiagnosisModal encounterId={encounterId} item={editing === 'new' ? undefined : editing}
          isFirst={!all.data?.length} onClose={() => setEditing(null)} />
      )}
    </Stack>
  )
}

function DiagnosisModal({ encounterId, item, isFirst, onClose }: {
  encounterId: number
  item?: Diagnosis
  isFirst: boolean
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const form = useForm({
    initialValues: {
      icd10_code: item?.icd10.code ?? null,
      type: item?.type ?? 'PROVISIONAL',
      is_primary: item?.is_primary ?? isFirst,
      note: item?.note ?? '',
    },
    validate: { icd10_code: (v) => (v ? null : t('common.required')) },
  })
  const submit = form.onSubmit(async (v) => {
    setBusy(true)
    try {
      if (item) await api.put(`/diagnoses/${item.id}`, { ...v, version: item.version })
      else await api.post(`/encounters/${encounterId}/diagnoses`, v)
      notifyOk()
      void qc.invalidateQueries({ queryKey: ['diagnoses', encounterId] })
      onClose()
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
    }
  })
  return (
    <Modal opened onClose={onClose} title={item ? t('common.edit') : t('diagnosis.add')} size="lg">
      <form noValidate onSubmit={submit}>
        <Stack>
          <IcdSelect label={t('diagnosis.icd10')} placeholder={t('diagnosis.searchIcd')} required
            initialLabel={item ? icdName(item, i18n.language) : undefined} data-testid="icd-select"
            {...form.getInputProps('icd10_code')} />
          <SegmentedControl data={['PROVISIONAL', 'FINAL'].map((x) => ({ value: x, label: t(`diagnosis.${x}`) }))}
            {...form.getInputProps('type')} />
          <Checkbox label={t('diagnosis.primary')} {...form.getInputProps('is_primary', { type: 'checkbox' })} />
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
