import { Badge, Button, Card, Group, SimpleGrid, Stack, Table, Tabs, Text, TextInput, Title } from '@mantine/core'
import { LineChart } from '@mantine/charts'
import { DateInput } from '@mantine/dates'
import { useDebouncedValue } from '@mantine/hooks'
import { IconSearch } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client'
import type { Encounter, Page, Patient, PatientStats } from '../api/types'
import { useAuth } from '../auth'
import { EncStatus, Empty, Field, fmtDate, fmtDateTime, isoDate, Loading, PageHeader, PatientStatusBadge, Pending } from '../components/common'
import { HistoryPanel } from '../features/history'
import { EditEncounterModal, PatientFormModal, RegisterEncounterModal } from '../features/patients'

export default function PatientPage() {
  const { t } = useTranslation()
  const { id } = useParams()
  const patientId = Number(id)
  const { can } = useAuth()
  const [editing, setEditing] = useState(false)
  const [registering, setRegistering] = useState(false)
  const query = useQuery({ queryKey: ['patient', patientId], queryFn: () => api.get<Patient>(`/patients/${patientId}`) })
  if (!query.data) return <Pending error={query.error} />
  const p = query.data

  return (
    <>
      <PageHeader title={
        <Group gap="sm">
          <span>{p.full_name}</span>
          <Badge variant="outline">{p.pid}</Badge>
          <PatientStatusBadge status={p.status} />
        </Group>}>
        {can('PATIENT_WRITE') && <Button variant="default" onClick={() => setEditing(true)}>{t('common.edit')}</Button>}
        {can('ENCOUNTER_WRITE') && p.status === 'ALIVE' && (
          <Button onClick={() => setRegistering(true)}>{t('patient.register')}</Button>
        )}
      </PageHeader>
      <Card withBorder mb="md">
        <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }}>
          <Field label={t('patient.cccd')}>{p.cccd}</Field>
          <Field label={t('patient.dob')}>{`${fmtDate(p.dob)} (${p.age})`}</Field>
          <Field label={t('patient.gender')}>{t(`gender.${p.gender}`)}</Field>
          <Field label={t('common.status')}><PatientStatusBadge status={p.status} /></Field>
          <Field label={t('patient.phone')}>{p.phone}</Field>
          <Field label={t('patient.address')}>{p.address}</Field>
          <Field label={t('patient.insuranceNumber')}>{p.insurance_number}</Field>
          <Field label={t('patient.insuranceExpiry')}>{p.insurance_expiry ? fmtDate(p.insurance_expiry) : null}</Field>
          <Field label={t('patient.privateInsurance')}>{p.private_insurance}</Field>
        </SimpleGrid>
      </Card>

      <Tabs defaultValue="encounters" keepMounted={false}>
        <Tabs.List mb="md">
          {can('ENCOUNTER_READ') && <Tabs.Tab value="encounters">{t('record.encounters')}</Tabs.Tab>}
          {can('HISTORY_READ') && <Tabs.Tab value="history">{t('history.title')}</Tabs.Tab>}
          {can('PATIENT_STATS_READ') && <Tabs.Tab value="stats">{t('record.statistics')}</Tabs.Tab>}
        </Tabs.List>
        {can('ENCOUNTER_READ') && <Tabs.Panel value="encounters"><EncounterList patientId={patientId} /></Tabs.Panel>}
        {can('HISTORY_READ') && <Tabs.Panel value="history"><Card withBorder><HistoryPanel patientId={patientId} /></Card></Tabs.Panel>}
        {can('PATIENT_STATS_READ') && <Tabs.Panel value="stats"><StatsView patientId={patientId} /></Tabs.Panel>}
      </Tabs>
      {editing && <PatientFormModal opened patient={p} onClose={() => setEditing(false)} />}
      {registering && <RegisterEncounterModal patient={p} onClose={() => setRegistering(false)} />}
    </>
  )
}

function EncounterList({ patientId }: { patientId: number }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { can } = useAuth()
  const [search, setSearch] = useState('')
  const [q] = useDebouncedValue(search, 300)
  const [on, setOn] = useState<string | null>(null)
  const [editing, setEditing] = useState<Encounter | null>(null)
  const query = useQuery({
    queryKey: ['encounters', 'patient', patientId, on, q],
    queryFn: () => api.get<Page<Encounter>>('/encounters', { patient_id: patientId, on: isoDate(on), q, size: 200 }),
  })
  return (
    <Card withBorder>
      <Group mb="md" align="end">
        <DateInput
          label={t('encounter.onDate')}
          value={on}
          onChange={(value) => setOn(isoDate(value))}
          clearable
          valueFormat="DD/MM/YYYY"
          w={160}
        />
        <TextInput
          leftSection={<IconSearch size={16} />}
          label={t('common.search')}
          placeholder={t('encounter.searchHint')}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
          w={{ base: '100%', sm: 420 }}
        />
      </Group>
      {query.isLoading ? <Loading /> : !query.data?.items.length ? <Empty /> : (
        <Table.ScrollContainer minWidth={640}>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('encounter.code')}</Table.Th>
                <Table.Th>{t('encounter.registeredAt')}</Table.Th>
                <Table.Th>{t('encounter.department')}</Table.Th>
                <Table.Th>{t('encounter.complaint')}</Table.Th>
                <Table.Th>{t('common.status')}</Table.Th>
                {can('ENCOUNTER_WRITE') && <Table.Th />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {query.data.items.map((e) => (
                <Table.Tr key={e.id} style={{ cursor: can('CLINICAL_READ') || can('VITALS_READ') ? 'pointer' : undefined }}
                  onClick={() => (can('CLINICAL_READ') || can('VITALS_READ')) && navigate(`/encounters/${e.id}`)}>
                  <Table.Td ff="monospace">{e.code}</Table.Td>
                  <Table.Td>{fmtDateTime(e.registered_at)}</Table.Td>
                  <Table.Td>{e.department.name}</Table.Td>
                  <Table.Td>{e.chief_complaint}</Table.Td>
                  <Table.Td><EncStatus status={e.status} /></Table.Td>
                  {can('ENCOUNTER_WRITE') && (
                    <Table.Td>
                      {e.status !== 'COMPLETED' && (
                        <Button size="xs" variant="subtle" onClick={() => setEditing(e)}>{t('common.edit')}</Button>
                      )}
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {editing && <EditEncounterModal encounter={editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function StatsView({ patientId }: { patientId: number }) {
  const { t } = useTranslation()
  const q = useQuery({
    queryKey: ['stats', patientId],
    queryFn: () => api.get<PatientStats>(`/patients/${patientId}/statistics`),
  })
  if (q.isLoading || !q.data) return <Loading />
  const s = q.data
  const data = s.vitals.map((v) => ({
    date: dayjs(v.measured_at).format('DD/MM/YY'),
    [t('vitals.systolic')]: v.systolic_bp,
    [t('vitals.diastolic')]: v.diastolic_bp,
    [t('vitals.pulse')]: v.pulse,
    [t('vitals.temperature')]: v.temperature,
    [t('vitals.bmi')]: v.bmi,
    [t('vitals.spo2')]: v.spo2,
  }))
  return (
    <Stack>
      <SimpleGrid cols={3}>
        <Stat label={t('record.totalEncounters')} value={s.total_encounters} />
        <Stat label={t('record.totalOrders')} value={s.total_orders} />
        <Stat label={t('record.totalPrescriptions')} value={s.total_prescriptions} />
      </SimpleGrid>
      <Card withBorder>
        <Title order={5} mb="md">{t('record.vitalsChart')}</Title>
        {data.length ? (
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <LineChart h={260} data={data} dataKey="date" withLegend curveType="monotone"
              series={[
                { name: t('vitals.systolic'), color: 'red.6' },
                { name: t('vitals.diastolic'), color: 'blue.6' },
                { name: t('vitals.pulse'), color: 'grape.6' },
              ]} />
            <LineChart h={260} data={data} dataKey="date" withLegend curveType="monotone" yAxisProps={{ domain: ['auto', 'auto'] }}
              series={[
                { name: t('vitals.temperature'), color: 'orange.6' },
                { name: t('vitals.bmi'), color: 'teal.6' },
              ]} />
            <LineChart h={260} data={data} dataKey="date" withLegend curveType="monotone" connectNulls
              yAxisProps={{ domain: [80, 100] }} series={[{ name: t('vitals.spo2'), color: 'cyan.6' }]} />
          </SimpleGrid>
        ) : (
          <Empty />
        )}
      </Card>
    </Stack>
  )
}

export function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <Card withBorder>
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{label}</Text>
      <Text size="xl" fw={700}>{value}</Text>
    </Card>
  )
}
