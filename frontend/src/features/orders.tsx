import { Alert, Anchor, Button, Group, Image, Modal, SegmentedControl, SimpleGrid, Stack, Table, Text, Textarea } from '@mantine/core'
import { modals } from '@mantine/modals'
import { IconPlus } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { Image as Img, ImagingResult, LabResult, Order, OrderResult, ParaType } from '../api/types'
import { Empty, fmtDateTime, FlagBadge, Loading, OrderStatusBadge, rangeText, useAction } from '../components/common'
import { ServiceMultiSelect, ServiceSelect } from '../components/pickers'

export function OrdersPanel({ encounterId, editable }: { encounterId: number; editable: boolean }) {
  const { t } = useTranslation()
  const [creating, setCreating] = useState(false)
  const [viewing, setViewing] = useState<Order | null>(null)
  const [editing, setEditing] = useState<Order | null>(null)
  const query = useQuery({
    queryKey: ['orders', encounterId],
    queryFn: () => api.get<Order[]>(`/encounters/${encounterId}/orders`),
    refetchInterval: 20_000,
  })
  const keys = [['orders', encounterId], ['encounter', encounterId]]
  const cancel = useAction((id: number) => api.post(`/orders/${id}/cancel`), { invalidate: keys })

  return (
    <Stack>
      {editable && (
        <Group justify="flex-end">
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setCreating(true)}>
            {t('order.new')}
          </Button>
        </Group>
      )}
      {query.isLoading ? (
        <Loading />
      ) : !query.data?.length ? (
        <Empty />
      ) : (
        <Table.ScrollContainer minWidth={700}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('order.service')}</Table.Th>
                <Table.Th>{t('order.type')}</Table.Th>
                <Table.Th>{t('order.orderedAt')}</Table.Th>
                <Table.Th>{t('order.clinicalNote')}</Table.Th>
                <Table.Th>{t('common.status')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {query.data.map((o) => (
                <Table.Tr key={o.id}>
                  <Table.Td>{o.service.name}</Table.Td>
                  <Table.Td>{t(`paraType.${o.type}`)}</Table.Td>
                  <Table.Td>{fmtDateTime(o.ordered_at)}</Table.Td>
                  <Table.Td>{o.clinical_note}</Table.Td>
                  <Table.Td>
                    <OrderStatusBadge status={o.status} />
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" wrap="nowrap">
                      <Button size="xs" variant="light" onClick={() => setViewing(o)}>
                        {t('order.viewResult')}
                      </Button>
                      {editable && o.status === 'ORDERED' && (
                        <Button size="xs" variant="subtle" onClick={() => setEditing(o)}>
                          {t('common.edit')}
                        </Button>
                      )}
                      {editable && ['ORDERED', 'RECEIVED'].includes(o.status) && (
                        <Button size="xs" variant="subtle" color="red"
                          onClick={() => modals.openConfirmModal({
                            title: t('order.cancelConfirm'),
                            labels: { confirm: t('common.confirm'), cancel: t('common.close') },
                            confirmProps: { color: 'red' },
                            onConfirm: () => cancel.mutate(o.id),
                          })}>
                          {t('common.cancel')}
                        </Button>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {creating && <NewOrderModal encounterId={encounterId} onClose={() => setCreating(false)} />}
      {viewing && <ResultModal order={viewing} onClose={() => setViewing(null)} />}
      {editing && <EditOrderModal order={editing} onClose={() => setEditing(null)} />}
    </Stack>
  )
}

function NewOrderModal({ encounterId, onClose }: { encounterId: number; onClose: () => void }) {
  const { t } = useTranslation()
  const [type, setType] = useState<ParaType>('LAB')
  const [codes, setCodes] = useState<Record<ParaType, string[]>>({ LAB: [], IMAGING: [] })
  const [note, setNote] = useState('')
  const all = [...codes.LAB, ...codes.IMAGING]
  const create = useAction(
    () => api.post(`/encounters/${encounterId}/orders`, { service_codes: all, clinical_note: note }),
    { invalidate: [['orders', encounterId], ['encounter', encounterId]], onSuccess: onClose },
  )
  return (
    <Modal opened onClose={onClose} title={t('order.title')} size="lg">
      <Stack>
        <SegmentedControl value={type} onChange={(v) => setType(v as ParaType)}
          data={(['LAB', 'IMAGING'] as const).map((x) => ({ value: x, label: `${t(`paraType.${x}`)} (${codes[x].length})` }))} />
        <ServiceMultiSelect key={type} type={type} label={t('order.services')} value={codes[type]}
          onChange={(v) => setCodes((c) => ({ ...c, [type]: v }))} />
        <Textarea label={t('order.clinicalNote')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
          <Button disabled={!all.length} loading={create.isPending} onClick={() => create.mutate(undefined)}>
            {t('order.new')} ({all.length})
          </Button>
        </Group>
      </Stack>
    </Modal>
  )
}

function EditOrderModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const { t } = useTranslation()
  const [service, setService] = useState(order.service.code)
  const [note, setNote] = useState(order.clinical_note ?? '')
  const save = useAction(
    () => api.put(`/orders/${order.id}`, { service_code: service, clinical_note: note, version: order.version }),
    { invalidate: [['orders', order.encounter.id], ['encounter', order.encounter.id]], onSuccess: onClose },
  )
  return (
    <Modal opened onClose={onClose} title={t('order.edit')} size="lg">
      <Stack>
        <ServiceSelect label={t('order.service')} value={service} onChange={setService} />
        <Textarea label={t('order.clinicalNote')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
          <Button loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('common.save')}</Button>
        </Group>
      </Stack>
    </Modal>
  )
}

function ResultModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['result', order.id],
    queryFn: () => api.get<OrderResult>(`/orders/${order.id}/result`),
  })
  return (
    <Modal opened onClose={onClose} title={`${order.service.name}`} size="xl">
      {query.isLoading ? (
        <Loading />
      ) : query.data?.lab ? (
        <LabResultView result={query.data.lab} />
      ) : query.data?.imaging ? (
        <ImagingResultView result={query.data.imaging} />
      ) : (
        <Empty text={t('order.noResult')} />
      )}
    </Modal>
  )
}

export function LabResultView({ result }: { result: LabResult }) {
  const { t } = useTranslation()
  return (
    <Stack>
      <Table.ScrollContainer minWidth={700}>
        <Table striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('lab.parameter')}</Table.Th>
              <Table.Th>{t('lab.value')}</Table.Th>
              <Table.Th>{t('lab.unit')}</Table.Th>
              <Table.Th>{t('lab.range')}</Table.Th>
              <Table.Th>{t('lab.flag')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {result.items.map((i) => (
              <Table.Tr key={i.id} bg={i.flag && i.flag !== 'N' ? 'var(--mantine-color-red-0)' : undefined}>
                <Table.Td>{i.loinc.name}</Table.Td>
                <Table.Td fw={i.flag !== 'N' ? 700 : undefined} c={i.flag === 'H' ? 'red' : i.flag === 'L' ? 'blue' : undefined}>
                  {i.value}
                </Table.Td>
                <Table.Td>{i.unit}</Table.Td>
                <Table.Td>{rangeText(i.ref_low, i.ref_high)}</Table.Td>
                <Table.Td>
                  <FlagBadge flag={i.flag} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {result.conclusion && (
        <Text>
          <b>{t('lab.conclusion')}:</b> {result.conclusion}
        </Text>
      )}
      <Text size="xs" c="dimmed">
        {fmtDateTime(result.submitted_at)}
      </Text>
    </Stack>
  )
}

export function ImagingResultView({ result, onDelete }: { result: ImagingResult; onDelete?: (img: Img) => void }) {
  const { t } = useTranslation()
  return (
    <Stack>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        {result.images.map((img) => (
          <ProtectedFile key={img.id} img={img} onDelete={onDelete} />
        ))}
      </SimpleGrid>
      {result.conclusion && (
        <Alert color="teal" title={t('imaging.conclusion')}>
          <Text style={{ whiteSpace: 'pre-wrap' }}>{result.conclusion}</Text>
        </Alert>
      )}
    </Stack>
  )
}

function ProtectedFile({ img, onDelete }: { img: Img; onDelete?: (img: Img) => void }) {
  const { t } = useTranslation()
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    let created: string | null = null
    api.blobUrl(`/imaging-images/${img.id}/file`).then((x) => {
      if (gone) return URL.revokeObjectURL(x)
      created = x
      setUrl(x)
    }).catch(() => setUrl(null))
    return () => {
      gone = true
      if (created) URL.revokeObjectURL(created)
    }
  }, [img.id])
  return (
    <Stack gap={4}>
      {img.mime.startsWith('image/') && url ? (
        <Image src={url} alt={img.original_name} radius="sm" h={220} fit="contain" bg="dark.8" />
      ) : (
        <Text size="sm">📄</Text>
      )}
      <Group justify="space-between">
        {url ? (
          <Anchor href={url} download={img.original_name} size="xs">
            {img.original_name}
          </Anchor>
        ) : (
          <Text size="xs">{img.original_name}</Text>
        )}
        {onDelete && (
          <Button size="compact-xs" color="red" variant="subtle" onClick={() => onDelete(img)}>
            {t('common.delete')}
          </Button>
        )}
      </Group>
    </Stack>
  )
}
