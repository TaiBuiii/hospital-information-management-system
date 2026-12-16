import { ActionIcon, Alert, Button, Card, Grid, Group, Modal, NumberInput, Select, Stack, Table, Text, TextInput, Textarea } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { useForm } from '@mantine/form'
import { useDebouncedValue } from '@mantine/hooks'
import { IconPlus, IconSearch, IconTrash } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { Prescription } from '../api/types'
import { Empty, fmtDateTime, isoDate, Loading, notifyError, notifyOk } from '../components/common'
import { DrugSelect } from '../components/pickers'
import { icdName, useDiagnoses } from './clinical'

export function PrescriptionList({ rows, onEdit }: { rows: Prescription[]; onEdit?: (p: Prescription) => void }) {
  const { t, i18n } = useTranslation()
  if (!rows.length) return <Empty />
  return (
    <Stack>
      {rows.map((p) => (
        <Card withBorder key={p.id} padding="sm">
          <Group justify="space-between" mb="xs">
            <Stack gap={0}>
              <Text fw={500}>{icdName(p.diagnosis, i18n.language)}</Text>
              <Text size="xs" c="dimmed">
                {fmtDateTime(p.prescribed_at)} · {p.doctor.full_name}
              </Text>
            </Stack>
            {onEdit && (
              <Button size="xs" variant="subtle" onClick={() => onEdit(p)}>
                {t('common.edit')}
              </Button>
            )}
          </Group>
          <Table.ScrollContainer minWidth={600}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('rx.drug')}</Table.Th>
                  <Table.Th>{t('rx.dosage')}</Table.Th>
                  <Table.Th>{t('rx.route')}</Table.Th>
                  <Table.Th>{t('rx.frequency')}</Table.Th>
                  <Table.Th>{t('rx.days')}</Table.Th>
                  <Table.Th>{t('rx.quantity')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {p.items.map((i) => (
                  <Table.Tr key={i.id}>
                    <Table.Td>
                      <Text size="sm" fw={500}>{i.drug.name} {i.strength}</Text>
                      {i.instructions && <Text size="xs" c="dimmed">{i.instructions}</Text>}
                    </Table.Td>
                    <Table.Td>{i.dosage}</Table.Td>
                    <Table.Td>{i.route}</Table.Td>
                    <Table.Td>{i.frequency}</Table.Td>
                    <Table.Td>{i.duration_days}</Table.Td>
                    <Table.Td>{i.quantity} {i.drug.unit}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {p.note && <Text size="sm" mt="xs">{t('common.note')}: {p.note}</Text>}
        </Card>
      ))}
    </Stack>
  )
}

export function PrescriptionPanel({ encounterId, editable }: { encounterId: number; editable: boolean }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<Prescription | 'new' | null>(null)
  const [search, setSearch] = useState('')
  const [q] = useDebouncedValue(search, 250)
  const [on, setOn] = useState<string | null>(null)
  const query = useQuery({
    queryKey: ['rx', encounterId, q, on],
    queryFn: () => api.get<Prescription[]>(`/encounters/${encounterId}/prescriptions`, { q, on: isoDate(on) }),
  })
  return (
    <Stack>
      <Group justify="space-between">
        <Group>
          <TextInput size="xs" w={240} leftSection={<IconSearch size={14} />} placeholder={t('rx.searchDrug')}
            value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
          <DateInput size="xs" w={180} clearable valueFormat="DD/MM/YYYY" placeholder={t('rx.prescribedAt')}
            aria-label={t('rx.prescribedAt')} value={on} onChange={(v) => setOn(isoDate(v))} />
        </Group>
        {editable && (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEditing('new')}>
            {t('rx.new')}
          </Button>
        )}
      </Group>
      {query.isLoading ? <Loading /> : <PrescriptionList rows={query.data ?? []} onEdit={editable ? setEditing : undefined} />}
      {editing && (
        <PrescriptionModal encounterId={encounterId} item={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)} />
      )}
    </Stack>
  )
}

let lineSeq = 0

interface Line {
  key: number
  drug_code: string | null
  dosage: string
  route: string
  frequency: string
  duration_days: number | string
  quantity: number | string
  instructions: string
}

function PrescriptionModal({ encounterId, item, onClose }: { encounterId: number; item?: Prescription; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const qc = useQueryClient()
  const diagnoses = useDiagnoses(encounterId)
  const [busy, setBusy] = useState(false)
  const primary = diagnoses.data?.find((d) => d.is_primary)
  const newLine = (): Line => ({ key: ++lineSeq, drug_code: null, dosage: t('rx.defaultDosage'),
    route: t('rx.defaultRoute'), frequency: t('rx.defaultFrequency'), duration_days: 5, quantity: 10,
    instructions: '' })
  const required = (v: string | null) => (v?.trim() ? null : t('common.required'))
  const positive = (v: number | string) => (+v > 0 ? null : t('rx.positive'))
  const [initialLines] = useState<Line[]>(() =>
    item
      ? item.items.map((i) => ({ key: ++lineSeq, drug_code: i.drug.code, dosage: i.dosage, route: i.route,
          frequency: i.frequency, duration_days: i.duration_days, quantity: i.quantity,
          instructions: i.instructions ?? '' }))
      : [newLine()],
  )
  const form = useForm({
    initialValues: {
      diagnosis_id: item ? String(item.diagnosis.id) : (null as string | null),
      note: item?.note ?? '',
      items: initialLines,
    },
    validate: {
      diagnosis_id: required,
      items: {
        drug_code: required,
        dosage: required,
        route: required,
        frequency: required,
        duration_days: positive,
        quantity: positive,
      },
    },
  })
  const { setFieldValue } = form
  const chosen = form.values.diagnosis_id
  useEffect(() => {
    // the primary diagnosis is the usual indication; it may load after the form opens
    if (!chosen && primary) setFieldValue('diagnosis_id', String(primary.id))
  }, [chosen, primary, setFieldValue])
  const drugNames = new Map(item?.items.map((i) => [i.drug.code, `${i.drug.name} ${i.drug.strength} (${i.drug.form})`]))
  const submit = form.onSubmit(async (v) => {
    setBusy(true)
    const body = { ...v, diagnosis_id: Number(v.diagnosis_id), items: v.items.map(({ key: _, ...line }) => line) }
    try {
      if (item) await api.put(`/prescriptions/${item.id}`, { ...body, version: item.version })
      else await api.post(`/encounters/${encounterId}/prescriptions`, body)
      notifyOk()
      void qc.invalidateQueries({ queryKey: ['rx', encounterId] })
      onClose()
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
    }
  })
  return (
    <Modal opened onClose={onClose} title={t('rx.title')} size="90%">
      <form noValidate onSubmit={submit}>
        <Stack>
          {diagnoses.data?.length === 0 && <Alert color="yellow">{t('rx.needDiagnosis')}</Alert>}
          <Select label={t('rx.diagnosis')} required
            data={(diagnoses.data ?? []).map((d) => ({ value: String(d.id), label: icdName(d, i18n.language) }))}
            {...form.getInputProps('diagnosis_id')} />
          {form.values.items.map((line, idx) => (
            <Card withBorder padding="xs" key={line.key}>
              <Grid align="end">
                <Grid.Col span={{ base: 12, md: 3 }}>
                  <DrugSelect label={t('rx.drug')} required {...form.getInputProps(`items.${idx}.drug_code`)}
                    initialLabel={line.drug_code ? drugNames.get(line.drug_code) : undefined} />
                </Grid.Col>
                <Grid.Col span={{ base: 6, md: 2 }}>
                  <TextInput label={t('rx.dosage')} {...form.getInputProps(`items.${idx}.dosage`)} />
                </Grid.Col>
                <Grid.Col span={{ base: 6, md: 2 }}>
                  <TextInput label={t('rx.route')} {...form.getInputProps(`items.${idx}.route`)} />
                </Grid.Col>
                <Grid.Col span={{ base: 6, md: 2 }}>
                  <TextInput label={t('rx.frequency')} {...form.getInputProps(`items.${idx}.frequency`)} />
                </Grid.Col>
                <Grid.Col span={{ base: 3, md: 1 }}>
                  <NumberInput label={t('rx.days')} min={1} hideControls {...form.getInputProps(`items.${idx}.duration_days`)} />
                </Grid.Col>
                <Grid.Col span={{ base: 3, md: 1 }}>
                  <NumberInput label={t('rx.quantity')} min={1} hideControls {...form.getInputProps(`items.${idx}.quantity`)} />
                </Grid.Col>
                <Grid.Col span={{ base: 12, md: 1 }}>
                  <ActionIcon color="red" variant="subtle" disabled={form.values.items.length === 1}
                    onClick={() => form.removeListItem('items', idx)} aria-label={t('common.delete')}>
                    <IconTrash size={16} />
                  </ActionIcon>
                </Grid.Col>
                <Grid.Col span={12}>
                  <TextInput placeholder={t('rx.instructions')} size="xs" {...form.getInputProps(`items.${idx}.instructions`)} />
                </Grid.Col>
              </Grid>
            </Card>
          ))}
          <Group>
            <Button variant="light" size="xs" leftSection={<IconPlus size={14} />}
              onClick={() => form.insertListItem('items', newLine())}>
              {t('rx.addLine')}
            </Button>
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
