import { Badge, Button, Card, Group, Pagination, Select, Table, Tabs, Text, TextInput } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { useDebouncedValue } from '@mantine/hooks'
import { IconPlus, IconRefresh, IconSearch } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { Encounter, EncounterStatus, Page } from '../api/types'
import { useAuth } from '../auth'
import { EncStatus, Empty, isoDate, Loading, PageHeader, useAction } from '../components/common'
import { useDepartments } from '../components/pickers'
import { EditEncounterModal, NewVisitModal } from '../features/patients'
import { VitalsModal } from '../features/vitals'

const DOCTOR_TABS: EncounterStatus[] = ['WAITING_EXAM', 'IN_PROGRESS', 'WAITING_RESULTS', 'RESULTS_REVIEW', 'COMPLETED']
const NURSE_STATUSES: EncounterStatus[] = ['REGISTERED', 'WAITING_EXAM']
const PAGE_SIZE = 200

export default function QueuePage() {
  const { t } = useTranslation()
  const { user, can } = useAuth()
  const navigate = useNavigate()
  const deps = useDepartments()
  const role = user!.role
  const [on, setOn] = useState<string | null>(dayjs().format('YYYY-MM-DD'))
  const [dept, setDept] = useState<string | null>(user?.department ? String(user.department.id) : null)
  const [tab, setTab] = useState<string>(role === 'DOCTOR' ? 'WAITING_EXAM' : 'ALL')
  const [search, setSearch] = useState('')
  const [q] = useDebouncedValue(search, 300)
  const [page, setPage] = useState(1) // every filter below goes back to the first page
  const [vitalsFor, setVitalsFor] = useState<Encounter | null>(null)
  const [editing, setEditing] = useState<Encounter | null>(null)
  const [adding, setAdding] = useState(false)

  const statuses: EncounterStatus[] | undefined =
    role === 'NURSE' ? NURSE_STATUSES : tab === 'ALL' ? undefined : [tab as EncounterStatus]
  const query = useQuery({
    queryKey: ['encounters', on, dept, statuses, q, page],
    queryFn: () =>
      api.get<Page<Encounter>>('/encounters', { on: isoDate(on), department_id: dept, status: statuses, q, page, size: PAGE_SIZE }),
    refetchInterval: 15_000,
  })
  const start = useAction((id: number) => api.post<Encounter>(`/encounters/${id}/start`), {
    invalidate: [['encounters']],
    success: false,
    onSuccess: (e) => navigate(`/encounters/${e.id}`),
  })

  const title = role === 'NURSE' ? t('nav.nurseQueue') : role === 'DOCTOR' ? t('nav.doctorQueue') : t('encounter.list')
  const rows = query.data?.items ?? []
  const pages = Math.max(1, Math.ceil((query.data?.total ?? 0) / PAGE_SIZE))

  return (
    <>
      <PageHeader title={title}>
        <Button variant="default" leftSection={<IconRefresh size={16} />} onClick={() => void query.refetch()}>
          {t('common.refresh')}
        </Button>
        {can('ENCOUNTER_WRITE') && (
          <Button leftSection={<IconPlus size={16} />} onClick={() => setAdding(true)}>
            {t('encounter.new')}
          </Button>
        )}
      </PageHeader>
      <Card withBorder>
        <Group mb="md" align="end">
          <DateInput label={t('encounter.onDate')} value={on} onChange={(v) => { setOn(isoDate(v)); setPage(1) }} clearable
            valueFormat="DD/MM/YYYY" w={160} />
          <Select label={t('encounter.department')} clearable value={dept} onChange={(v) => { setDept(v); setPage(1) }} w={220}
            data={(deps.data ?? []).map((d) => ({ value: String(d.id), label: d.name }))} />
          <TextInput label={t('common.search')} leftSection={<IconSearch size={16} />} value={search}
            onChange={(e) => { setSearch(e.currentTarget.value); setPage(1) }} placeholder={t('patient.searchHint')} w={{ base: '100%', sm: 420 }} />
        </Group>
        {role !== 'NURSE' && (
          <Tabs value={tab} onChange={(v) => { setTab(v ?? 'ALL'); setPage(1) }} mb="sm">
            <Tabs.List>
              {role !== 'DOCTOR' && <Tabs.Tab value="ALL">{t('common.all')}</Tabs.Tab>}
              {(role === 'DOCTOR' ? DOCTOR_TABS : (['REGISTERED', ...DOCTOR_TABS] as EncounterStatus[])).map((s) => (
                <Tabs.Tab key={s} value={s}>
                  {t(`encStatus.${s}`)}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs>
        )}
        {query.isLoading ? (
          <Loading />
        ) : !rows.length ? (
          <Empty />
        ) : (
          <Table.ScrollContainer minWidth={900}>
            <Table highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('encounter.queue')}</Table.Th>
                  <Table.Th>{t('encounter.code')}</Table.Th>
                  <Table.Th>{t('patient.fullName')}</Table.Th>
                  <Table.Th>{t('patient.age')}</Table.Th>
                  <Table.Th>{t('encounter.department')}</Table.Th>
                  <Table.Th>{t('encounter.complaint')}</Table.Th>
                  <Table.Th>{t('common.status')}</Table.Th>
                  <Table.Th>{t('common.actions')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((e) => (
                  <Table.Tr key={e.id}>
                    <Table.Td>
                      <Group gap={4}>
                        <Text fw={700}>{e.queue_number}</Text>
                        {e.is_priority && <Badge color="red" size="xs">{t('encounter.priority')}</Badge>}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Text ff="monospace" size="sm">{e.code}</Text>
                    </Table.Td>
                    <Table.Td fw={500}>{e.patient.full_name}</Table.Td>
                    <Table.Td>{e.patient.age}</Table.Td>
                    <Table.Td>{e.department.name}</Table.Td>
                    <Table.Td maw={260}>
                      <Text size="sm" lineClamp={2}>{e.chief_complaint}</Text>
                    </Table.Td>
                    <Table.Td>
                      <EncStatus status={e.status} />
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        {can('VITALS_WRITE') && NURSE_STATUSES.includes(e.status) && (
                          <Button size="xs" onClick={() => setVitalsFor(e)}>
                            {t('vitals.record')}
                          </Button>
                        )}
                        {can('ENCOUNTER_START') && e.status === 'WAITING_EXAM' && (
                          <Button size="xs" loading={start.isPending && start.variables === e.id}
                            onClick={() => start.mutate(e.id)}>
                            {t('encounter.start')}
                          </Button>
                        )}
                        {can('CLINICAL_READ') && e.status !== 'REGISTERED' && (
                          <Button size="xs" variant="light" onClick={() => navigate(`/encounters/${e.id}`)}>
                            {t('encounter.open')}
                          </Button>
                        )}
                        {can('ENCOUNTER_WRITE') && e.status !== 'COMPLETED' && (
                          <Button size="xs" variant="subtle" onClick={() => setEditing(e)}>
                            {t('common.edit')}
                          </Button>
                        )}
                        {!can('CLINICAL_READ') && (
                          <Button size="xs" variant="light" onClick={() => navigate(`/patients/${e.patient.id}`)}>
                            {t('common.view')}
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
        <Group justify="space-between" mt="md">
          <Text size="sm" c="dimmed">
            {t('common.total')}: {query.data?.total ?? 0}
          </Text>
          <Pagination value={page} onChange={setPage} total={pages} size="sm" />
        </Group>
      </Card>
      {vitalsFor && (
        <VitalsModal encounterId={vitalsFor.id} opened onClose={() => setVitalsFor(null)} />
      )}
      {editing && <EditEncounterModal encounter={editing} onClose={() => setEditing(null)} />}
      {adding && <NewVisitModal onClose={() => setAdding(false)} />}
    </>
  )
}
