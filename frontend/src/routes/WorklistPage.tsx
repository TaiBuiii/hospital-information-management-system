import { Badge, Button, Card, Chip, Group, Pagination, Table, Text, TextInput } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { useDebouncedValue } from '@mantine/hooks'
import { IconSearch } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { Order, OrderStatus, Page } from '../api/types'
import { useAuth } from '../auth'
import { Empty, fmtDateTime, isoDate, Loading, OrderStatusBadge, PageHeader, useAction } from '../components/common'

const STATUSES: OrderStatus[] = ['ORDERED', 'RECEIVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']
const PAGE_SIZE = 200

export default function WorklistPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [statuses, setStatuses] = useState<string[]>(['ORDERED', 'RECEIVED', 'IN_PROGRESS'])
  const [on, setOn] = useState<string | null>(dayjs().format('YYYY-MM-DD'))
  const [search, setSearch] = useState('')
  const [q] = useDebouncedValue(search, 300)
  const [page, setPage] = useState(1) // every filter goes back to the first page
  const query = useQuery({
    queryKey: ['worklist', statuses, on, q, page],
    queryFn: () => api.get<Page<Order>>('/orders/worklist', { status: statuses, on: isoDate(on), q, page, size: PAGE_SIZE }),
    refetchInterval: 15_000,
  })
  const pages = Math.max(1, Math.ceil((query.data?.total ?? 0) / PAGE_SIZE))
  const receive = useAction((id: number) => api.post<Order>(`/orders/${id}/receive`), {
    invalidate: [['worklist']],
    success: false,
    onSuccess: (o) => navigate(`/worklist/${o.id}`),
  })

  return (
    <>
      <PageHeader title={`${t('nav.worklist')} – ${user?.paraclinical_type ? t(`paraType.${user.paraclinical_type}`) : ''}`} />
      <Card withBorder>
        <Group mb="md" align="end">
          <DateInput label={t('common.date')} value={on} onChange={(v) => { setOn(isoDate(v)); setPage(1) }} clearable valueFormat="DD/MM/YYYY" w={160} />
          <TextInput label={t('common.search')} leftSection={<IconSearch size={16} />} value={search} w={280}
            onChange={(e) => { setSearch(e.currentTarget.value); setPage(1) }} placeholder={t('patient.searchHint')} />
          <Chip.Group multiple value={statuses} onChange={(v) => { setStatuses(v); setPage(1) }}>
            <Group gap="xs">
              {STATUSES.map((s) => (
                <Chip key={s} value={s} size="sm">{t(`orderStatus.${s}`)}</Chip>
              ))}
            </Group>
          </Chip.Group>
        </Group>
        {query.isLoading ? (
          <Loading />
        ) : !query.data?.items.length ? (
          <Empty />
        ) : (
          <Table.ScrollContainer minWidth={900}>
            <Table highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('order.orderedAt')}</Table.Th>
                  <Table.Th>{t('encounter.code')}</Table.Th>
                  <Table.Th>{t('patient.fullName')}</Table.Th>
                  <Table.Th>{t('order.service')}</Table.Th>
                  <Table.Th>{t('order.orderedBy')}</Table.Th>
                  <Table.Th>{t('common.status')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {query.data.items.map((o) => (
                  <Table.Tr key={o.id}>
                    <Table.Td>{fmtDateTime(o.ordered_at)}</Table.Td>
                    <Table.Td><Text ff="monospace" size="sm">{o.encounter.code}</Text></Table.Td>
                    <Table.Td>
                      <Text fw={500} size="sm">{o.encounter.patient.full_name}</Text>
                      <Text size="xs" c="dimmed">{o.encounter.patient.pid} · {o.encounter.patient.age} · {t(`gender.${o.encounter.patient.gender}`)}</Text>
                    </Table.Td>
                    <Table.Td>
                      {o.service.name}
                      {o.clinical_note && <Text size="xs" c="dimmed">{o.clinical_note}</Text>}
                    </Table.Td>
                    <Table.Td>{o.ordering_doctor.full_name}</Table.Td>
                    <Table.Td><OrderStatusBadge status={o.status} /></Table.Td>
                    <Table.Td>
                      {o.status === 'ORDERED' ? (
                        <Button size="xs" loading={receive.isPending && receive.variables === o.id} onClick={() => receive.mutate(o.id)}>
                          {t('order.receive')}
                        </Button>
                      ) : o.status === 'CANCELLED' ? (
                        <Badge color="red" variant="outline">{t('orderStatus.CANCELLED')}</Badge>
                      ) : (
                        <Button size="xs" variant={o.status === 'COMPLETED' ? 'light' : 'filled'}
                          onClick={() => navigate(`/worklist/${o.id}`)}>
                          {o.status === 'COMPLETED' ? t('order.viewResult') : t('order.enterResult')}
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        <Group justify="space-between" mt="md">
          <Text size="sm" c="dimmed">
            {t('common.total')}: {query.data?.total ?? 0}
          </Text>
          <Pagination value={page} onChange={setPage} total={pages} size="sm" />
        </Group>
      </Card>
    </>
  )
}
