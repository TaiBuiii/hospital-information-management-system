import { ActionIcon, Alert, Button, Card, FileButton, Group, NumberInput, SimpleGrid, Stack, Table, Text, Textarea } from '@mantine/core'
import { modals } from '@mantine/modals'
import { IconArrowLeft, IconPlus, IconTrash, IconUpload } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client'
import type { ImagingResult, LabResult, Loinc, OrderResult } from '../api/types'
import { Field, fmtDateTime, FlagBadge, Loading, notifyError, notifyOk, OrderStatusBadge, PageHeader, Pending, rangeText, useAction } from '../components/common'
import { LoincSelect } from '../components/pickers'
import { ImagingResultView, LabResultView } from '../features/orders'

export default function OrderResultPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { id } = useParams()
  const orderId = Number(id)
  const query = useQuery({
    queryKey: ['result', orderId],
    queryFn: () => api.get<OrderResult>(`/orders/${orderId}/result`),
    gcTime: 0, // the forms below copy this once, so it must never come from an old visit
  })
  const [correcting, setCorrecting] = useState(false)
  if (!query.data) return <Pending error={query.error} />
  const { order, lab, imaging } = query.data
  // Closed for good: cancelled order or closed encounter. A sent result can still be corrected before that.
  const closed = order.status === 'CANCELLED' || order.encounter.status === 'COMPLETED'
  const sent = order.status === 'COMPLETED'
  const viewing = closed || (sent && !correcting)

  return (
    <>
      <PageHeader title={<Group gap="sm"><span>{order.service.name}</span><OrderStatusBadge status={order.status} /></Group>}>
        <Button variant="default" leftSection={<IconArrowLeft size={16} />} onClick={() => navigate('/worklist')}>
          {t('common.back')}
        </Button>
        {sent && !closed && !correcting && <Button onClick={() => setCorrecting(true)}>{t('lab.editResult')}</Button>}
      </PageHeader>
      <Card withBorder mb="md">
        <SimpleGrid cols={{ base: 2, md: 5 }}>
          <Field label={t('patient.fullName')}>{order.encounter.patient.full_name}</Field>
          <Field label={t('patient.pid')}>{order.encounter.patient.pid}</Field>
          <Field label={t('patient.age')}>{`${order.encounter.patient.age} · ${t(`gender.${order.encounter.patient.gender}`)}`}</Field>
          <Field label={t('order.orderedBy')}>{order.ordering_doctor.full_name}</Field>
          <Field label={t('order.orderedAt')}>{fmtDateTime(order.ordered_at)}</Field>
        </SimpleGrid>
        {order.clinical_note && <Text mt="sm" size="sm"><b>{t('order.clinicalNote')}:</b> {order.clinical_note}</Text>}
      </Card>
      {sent && correcting && <Alert color="yellow" mb="md">{t('lab.sentNote')}</Alert>}
      <Card withBorder>
        {viewing ? (
          lab ? <LabResultView result={lab} /> : imaging ? <ImagingResultView result={imaging} /> : <Alert>{t(`orderStatus.${order.status}`)}</Alert>
        ) : order.type === 'LAB' ? (
          <LabEntry orderId={orderId} serviceCode={order.service.code} initial={lab} sent={sent}
            onSaved={() => setCorrecting(false)} />
        ) : (
          <ImagingEntry orderId={orderId} initial={imaging} sent={sent} onSaved={() => setCorrecting(false)} />
        )}
      </Card>
    </>
  )
}

interface Line {
  key: string
  loinc: Loinc | null
  code: string | null
  value: number | string
}

const lineOf = (loinc: Loinc, value: number | string = ''): Line => ({
  key: loinc.internal_code,
  loinc,
  code: loinc.internal_code,
  value,
})

interface EntryProps {
  orderId: number
  sent: boolean
  onSaved: () => void
}

function LabEntry({ serviceCode, initial, ...props }: EntryProps & { serviceCode: string; initial: OrderResult['lab'] }) {
  // Parameters linked to the ordered service (UC42), loaded before the form so its state starts complete.
  const suggested = useQuery({
    queryKey: ['catalog', 'loinc', serviceCode, ''],
    queryFn: () => api.get<Loinc[]>('/catalog/loinc', { service_code: serviceCode }),
    staleTime: Infinity,
  })
  if (!suggested.data) return <Loading />
  return <LabForm serviceCode={serviceCode} initial={initial} suggested={suggested.data} {...props} />
}

function LabForm({ orderId, serviceCode, initial, suggested, sent, onSaved }: EntryProps & {
  serviceCode: string
  initial: OrderResult['lab']
  suggested: Loinc[]
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [lines, setLines] = useState<Line[]>(() => {
    // Same order before and after saving: the service's parameters first, then the ones added by hand.
    // A draft keeps the parameters still waiting for a value; a sent result only has the reported ones.
    const saved = new Map(initial?.items.map((i) => [i.loinc.internal_code, i]))
    const listed = suggested
      .filter((l) => !sent || saved.has(l.internal_code))
      .map((l) => lineOf(l, saved.get(l.internal_code)?.value ?? ''))
    const known = new Set(suggested.map((l) => l.internal_code))
    const extra = (initial?.items ?? []).filter((i) => !known.has(i.loinc.internal_code))
    return [...listed, ...extra.map((i) => lineOf(i.loinc, i.value))]
  })
  const [conclusion, setConclusion] = useState(initial?.conclusion ?? '')
  // The version this form was filled from, not the latest one fetched: a colleague's save must not be overwritten.
  const [version, setVersion] = useState(initial?.version)
  const [busy, setBusy] = useState(false)

  const update = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const flagOf = (l: Line): 'L' | 'N' | 'H' | null => {
    if (l.value === '' || !l.loinc) return null
    const v = +l.value
    if (l.loinc.ref_low != null && v < l.loinc.ref_low) return 'L'
    if (l.loinc.ref_high != null && v > l.loinc.ref_high) return 'H'
    return 'N'
  }
  const filled = lines.filter((l) => l.code && l.value !== '')

  const save = async (submit: boolean) => {
    setBusy(true)
    try {
      const items = filled.map((l) => ({ loinc_internal_code: l.code, value: +l.value }))
      const body = { items, conclusion, submit, version }
      setVersion((await api.put<LabResult>(`/orders/${orderId}/lab-result`, body)).version)
      notifyOk()
      await qc.invalidateQueries({ queryKey: ['result', orderId] })
      void qc.invalidateQueries({ queryKey: ['worklist'] })
      if (sent) onSaved()
      else if (submit) navigate('/worklist')
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Stack>
      <Table.ScrollContainer minWidth={640}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w="35%">{t('lab.parameter')}</Table.Th>
              <Table.Th>{t('lab.value')}</Table.Th>
              <Table.Th>{t('lab.unit')}</Table.Th>
              <Table.Th>{t('lab.range')}</Table.Th>
              <Table.Th>{t('lab.flag')}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {lines.map((l) => {
              const flag = flagOf(l)
              return (
                <Table.Tr key={l.key} bg={flag && flag !== 'N' ? 'var(--mantine-color-red-0)' : undefined}>
                  <Table.Td>
                    <LoincSelect value={l.code} serviceCode={serviceCode} aria-label={t('lab.parameter')}
                      initialLabel={l.loinc ? `${l.loinc.name} (${l.loinc.loinc_code})` : undefined}
                      onLoinc={(lo) => update(l.key, { loinc: lo })} onChange={(c) => update(l.key, { code: c })} />
                  </Table.Td>
                  <Table.Td>
                    <NumberInput value={l.value} onChange={(v) => update(l.key, { value: v })} hideControls w={120}
                      aria-label={`${t('lab.value')} ${l.code ?? ''}`} data-testid={`lab-value-${l.code}`} />
                  </Table.Td>
                  <Table.Td>{l.loinc?.unit}</Table.Td>
                  <Table.Td>{l.loinc ? rangeText(l.loinc.ref_low, l.loinc.ref_high) : ''}</Table.Td>
                  <Table.Td><FlagBadge flag={flag} /></Table.Td>
                  <Table.Td>
                    <ActionIcon variant="subtle" color="red" aria-label={`${t('common.delete')} ${l.code ?? ''}`}
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Table.Td>
                </Table.Tr>
              )
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <Group>
        <Button variant="light" size="xs" leftSection={<IconPlus size={14} />}
          onClick={() => setLines((ls) => [...ls, { key: crypto.randomUUID?.() ?? `new-${Date.now()}`, loinc: null, code: null, value: '' }])}>
          {t('lab.addParameter')}
        </Button>
      </Group>
      <Textarea label={t('lab.conclusion')} value={conclusion} onChange={(e) => setConclusion(e.currentTarget.value)} autosize />
      <Group justify="flex-end">
        {sent ? (
          <>
            <Button variant="default" onClick={onSaved}>{t('common.cancel')}</Button>
            <Button disabled={!filled.length} loading={busy} onClick={() => void save(true)}>{t('common.saveChanges')}</Button>
          </>
        ) : (
          <>
            <Button variant="default" disabled={!filled.length} loading={busy} onClick={() => void save(false)}>
              {t('common.saveDraft')}
            </Button>
            <Button disabled={!filled.length} loading={busy}
              onClick={() => modals.openConfirmModal({
                title: t('common.submit'),
                labels: { confirm: t('common.confirm'), cancel: t('common.cancel') },
                onConfirm: () => void save(true),
              })}>
              {t('common.submit')}
            </Button>
          </>
        )}
      </Group>
    </Stack>
  )
}

function ImagingEntry({ orderId, initial, sent, onSaved }: EntryProps & { initial: OrderResult['imaging'] }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [conclusion, setConclusion] = useState(initial?.conclusion ?? '')
  const [uploading, setUploading] = useState(false)
  const [version, setVersion] = useState(initial?.version)
  const keys = [['result', orderId], ['worklist']]
  const save = useAction(
    (submit: boolean) => api.put<ImagingResult>(`/orders/${orderId}/imaging-result`, { conclusion, submit, version }),
    { invalidate: keys, onSuccess: (r) => setVersion(r.version) },
  )
  const remove = useAction((imgId: number) => api.del(`/imaging-images/${imgId}`), { invalidate: keys })

  const upload = async (files: File[]) => {
    setUploading(true)
    try {
      for (const f of files) {
        const fd = new FormData()
        fd.append('file', f)
        await api.upload(`/orders/${orderId}/imaging-result/images`, fd)
      }
      notifyOk()
    } catch (e) {
      notifyError(e)
    } finally {
      setUploading(false)
      void qc.invalidateQueries({ queryKey: ['result', orderId] })
      void qc.invalidateQueries({ queryKey: ['worklist'] })
    }
  }
  const ready = !!initial?.images.length && !!conclusion.trim()

  return (
    <Stack>
      <Group>
        <FileButton onChange={(f) => void upload(f)} accept="image/png,image/jpeg,application/pdf" multiple>
          {(props) => (
            <Button {...props} leftSection={<IconUpload size={16} />} loading={uploading} variant="light">
              {t('imaging.upload')}
            </Button>
          )}
        </FileButton>
      </Group>
      {initial && initial.images.length > 0 && (
        <ImagingResultView result={{ ...initial, conclusion: null }} onDelete={(img) => remove.mutate(img.id)} />
      )}
      <Textarea label={t('imaging.conclusion')} value={conclusion} onChange={(e) => setConclusion(e.currentTarget.value)}
        autosize minRows={4} />
      <Group justify="flex-end">
        {sent ? (
          <>
            <Button variant="default" onClick={onSaved}>{t('common.cancel')}</Button>
            <Button loading={save.isPending} disabled={!ready} onClick={() => save.mutate(true, { onSuccess: onSaved })}>
              {t('common.saveChanges')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="default" loading={save.isPending} onClick={() => save.mutate(false)}>{t('common.saveDraft')}</Button>
            <Button loading={save.isPending} disabled={!ready}
              onClick={() => modals.openConfirmModal({
                title: t('common.submit'),
                labels: { confirm: t('common.confirm'), cancel: t('common.cancel') },
                onConfirm: () => save.mutate(true, { onSuccess: () => navigate('/worklist') }),
              })}>
              {t('common.submit')}
            </Button>
          </>
        )}
      </Group>
    </Stack>
  )
}
