import { Alert, Badge, Button, Checkbox, Group, Stack, Table, Text, Textarea } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { modals } from '@mantine/modals'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { Disposition, DispositionType } from '../api/types'
import { Empty, fmtDate, fmtDateTime, isoDate, Loading, useAction } from '../components/common'
import { DepartmentSelect } from '../components/pickers'

const TYPES: DispositionType[] = ['DISCHARGED_WITH_RX', 'FOLLOW_UP', 'TRANSFER', 'ADMISSION', 'DEATH']

export function DispositionList({ rows }: { rows: Disposition[] }) {
  const { t } = useTranslation()
  if (!rows.length) return <Empty />
  return (
    <Table.ScrollContainer minWidth={420}>
      <Table>
        <Table.Tbody>
          {rows.map((d) => (
            <Table.Tr key={d.id}>
              <Table.Td>
                <Badge color={d.type === 'DEATH' ? 'dark' : 'teal'}>{t(`disposition.${d.type}`)}</Badge>
              </Table.Td>
              <Table.Td>
                {d.follow_up_date && `${t('disposition.followUpDate')}: ${fmtDate(d.follow_up_date)}`}
                {d.target_department && `${t('disposition.targetDepartment')}: ${d.target_department.name}`}
                {d.note && <Text size="sm" c="dimmed">{d.note}</Text>}
              </Table.Td>
              <Table.Td>{fmtDateTime(d.confirmed_at)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  )
}

export function DispositionPanel({ encounterId, editable, completed }: {
  encounterId: number
  editable: boolean
  completed: boolean
}) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['dispositions', encounterId],
    queryFn: () => api.get<Disposition[]>(`/encounters/${encounterId}/dispositions`),
  })
  const [selected, setSelected] = useState<DispositionType[]>([])
  const [followUp, setFollowUp] = useState<string | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const confirm = useAction(
    () => api.post(`/encounters/${encounterId}/dispositions`, {
      items: selected.map((type) => ({
        type,
        note: note || null,
        follow_up_date: type === 'FOLLOW_UP' ? isoDate(followUp) : null,
        target_department_id: type === 'TRANSFER' ? Number(target) : null,
      })),
    }),
    { invalidate: [['dispositions', encounterId], ['encounter', encounterId], ['encounters']] },
  )

  if (query.isLoading) return <Loading />
  if (completed || query.data?.length) return <DispositionList rows={query.data ?? []} />
  if (!editable) return <Empty />

  const toggle = (type: DispositionType, on: boolean) =>
    setSelected((s) => (type === 'DEATH' && on ? ['DEATH'] : on ? [...s.filter((x) => x !== 'DEATH'), type] : s.filter((x) => x !== type)))
  const invalid =
    !selected.length ||
    (selected.includes('FOLLOW_UP') && !followUp) ||
    (selected.includes('TRANSFER') && !target)

  return (
    <Stack>
      <Alert color="yellow">{t('disposition.confirmWarn')}</Alert>
      {TYPES.map((type) => (
        <Stack key={type} gap={4}>
          <Checkbox label={t(`disposition.${type}`)} checked={selected.includes(type)}
            onChange={(e) => toggle(type, e.currentTarget.checked)} />
          {type === 'FOLLOW_UP' && selected.includes(type) && (
            <DateInput ml="xl" w={220} label={t('disposition.followUpDate')} value={followUp} valueFormat="DD/MM/YYYY"
              minDate={dayjs().add(1, 'day').toDate()} onChange={(v) => setFollowUp(isoDate(v))} />
          )}
          {type === 'TRANSFER' && selected.includes(type) && (
            <DepartmentSelect ml="xl" w={300} label={t('disposition.targetDepartment')} value={target} onChange={setTarget} />
          )}
        </Stack>
      ))}
      <Textarea label={t('common.note')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize />
      <Group justify="flex-end">
        <Button color="teal" disabled={invalid} loading={confirm.isPending}
          onClick={() => modals.openConfirmModal({
            title: t('disposition.confirm'),
            children: <Text size="sm">{t('disposition.confirmWarn')}</Text>,
            labels: { confirm: t('common.confirm'), cancel: t('common.cancel') },
            onConfirm: () => confirm.mutate(undefined),
          })}>
          {t('disposition.confirm')}
        </Button>
      </Group>
    </Stack>
  )
}
