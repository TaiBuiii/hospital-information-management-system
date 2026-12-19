import { Accordion, Badge, Button, Card, Group, SimpleGrid, Stack, Table, Tabs, Text, TextInput, Title } from '@mantine/core'
import { LineChart } from '@mantine/charts'
import { DatePickerInput } from '@mantine/dates'
import { useDebouncedValue } from '@mantine/hooks'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client'
import type { Encounter, Page, Patient, PatientRecord, PatientStats, Prescription } from '../api/types'
import { useAuth } from '../auth'
import { EncStatus, Empty, Field, fmtDate, fmtDateTime, isoDate, Loading, OrderStatusBadge, PageHeader, PatientStatusBadge, Pending } from '../components/common'
import { icdName } from '../features/clinical'
import { DispositionList } from '../features/disposition'
import { HistoryPanel } from '../features/history'
import { EditEncounterModal, PatientFormModal, RegisterEncounterModal } from '../features/patients'
import { PrescriptionList } from '../features/prescriptions'
import { VitalsTable } from '../features/vitals'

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

      <Tabs defaultValue={can('CLINICAL_READ') ? 'record' : 'encounters'} keepMounted={false}>
        <Tabs.List mb="md">
          {can('CLINICAL_READ') && <Tabs.Tab value="record">{t('record.title')}</Tabs.Tab>}
          <Tabs.Tab value="encounters">{t('record.encounters')}</Tabs.Tab>
          {can('HISTORY_READ') && <Tabs.Tab value="history">{t('history.title')}</Tabs.Tab>}
          {can('RX_READ') && <Tabs.Tab value="rx">{t('rx.history')}</Tabs.Tab>}
          {can('PATIENT_STATS_READ') && <Tabs.Tab value="stats">{t('record.statistics')}</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value="record"><RecordView patientId={patientId} /></Tabs.Panel>
        <Tabs.Panel value="encounters"><EncounterList patientId={patientId} /></Tabs.Panel>
        <Tabs.Panel value="history"><Card withBorder><HistoryPanel patientId={patientId} /></Card></Tabs.Panel>
        <Tabs.Panel value="rx"><MedicationHistory patientId={patientId} /></Tabs.Panel>
        <Tabs.Panel value="stats"><StatsView patientId={patientId} /></Tabs.Panel>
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
  const [editing, setEditing] = useState<Encounter | null>(null)
  const q = useQuery({
    queryKey: ['encounters', 'patient', patientId],
    queryFn: () => api.get<Page<Encounter>>('/encounters', { patient_id: patientId, size: 200 }),
  })
  if (q.isLoading) return <Loading />
  if (!q.data?.items.length) return <Empty />
  return (
    <Card withBorder>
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
            {q.data.items.map((e) => (
              <Table.Tr key={e.id} style={{ cursor: can('CLINICAL_READ') ? 'pointer' : undefined }}
                onClick={() => can('CLINICAL_READ') && navigate(`/encounters/${e.id}`)}>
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
      {editing && <EditEncounterModal encounter={editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function RecordView({ patientId }: { patientId: number }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { can } = useAuth()
  const q = useQuery({
    queryKey: ['record', patientId],
    queryFn: () => api.get<PatientRecord>(`/patients/${patientId}/record`),
  })
  if (q.isLoading || !q.data) return <Loading />
  const r = q.data
  const allergies = r.history.filter((h) => h.category === 'ALLERGY' && h.status === 'ACTIVE')
  return (
    <Stack>
      {allergies.length > 0 && (
        <Card withBorder bg="red.0">
          <Text fw={600} c="red">{t('history.ALLERGY')}: {allergies.map((a) => a.ingredient?.name ?? a.name).join(', ')}</Text>
        </Card>
      )}
      {!r.encounters.length ? (
        <Empty />
      ) : (
        <Accordion variant="separated" defaultValue={String(r.encounters[0].encounter.id)}>
          {r.encounters.map((x) => {
            const primary = x.diagnoses.find((d) => d.is_primary)
            return (
              <Accordion.Item key={x.encounter.id} value={String(x.encounter.id)}>
                <Accordion.Control>
                  <Group justify="space-between" pr="md">
                    <Group gap="sm">
                      <Text fw={600}>{fmtDate(x.encounter.registered_at)}</Text>
                      <Text c="dimmed">{x.encounter.department.name}</Text>
                      <Text>{primary ? icdName(primary, i18n.language) : x.encounter.chief_complaint}</Text>
                    </Group>
                    <EncStatus status={x.encounter.status} />
                  </Group>
                </Accordion.Control>
                <Accordion.Panel>
                  <Stack>
                    <Group justify="space-between">
                      <Text size="sm"><b>{t('encounter.complaint')}:</b> {x.encounter.chief_complaint}</Text>
                      <Button size="xs" variant="light" onClick={() => navigate(`/encounters/${x.encounter.id}`)}>
                        {t('encounter.open')}
                      </Button>
                    </Group>
                    <Section title={t('vitals.title')}><VitalsTable rows={x.vitals} /></Section>
                    {x.examination && (
                      <Section title={t('exam.title')}>
                        <Text size="sm"><b>{t('exam.symptoms')}:</b> {x.examination.symptoms ?? '—'}</Text>
                        <Text size="sm"><b>{t('exam.findings')}:</b> {x.examination.findings ?? '—'}</Text>
                        <Text size="sm"><b>{t('exam.treatmentPlan')}:</b> {x.examination.treatment_plan ?? '—'}</Text>
                      </Section>
                    )}
                    <Section title={t('diagnosis.title')}>
                      {x.diagnoses.length ? x.diagnoses.map((d) => (
                        <Text size="sm" key={d.id}>
                          {d.is_primary ? '★ ' : '• '}{icdName(d, i18n.language)} ({t(`diagnosis.${d.type}`)})
                        </Text>
                      )) : <Empty />}
                    </Section>
                    {can('ORDER_READ') && (
                      <Section title={t('order.title')}>
                        {x.orders.length ? x.orders.map((o) => (
                          <Group key={o.id} gap="xs">
                            <Text size="sm">{o.service}</Text>
                            <OrderStatusBadge status={o.status} />
                          </Group>
                        )) : <Empty />}
                      </Section>
                    )}
                    {can('RX_READ') && (
                      <Section title={t('rx.title')}><PrescriptionList rows={x.prescriptions} /></Section>
                    )}
                    {can('DISPOSITION_READ') && (
                      <Section title={t('disposition.title')}><DispositionList rows={x.dispositions} /></Section>
                    )}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            )
          })}
        </Accordion>
      )}
    </Stack>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack gap={4}>
      <Title order={6} c="teal">{title}</Title>
      {children}
    </Stack>
  )
}

function MedicationHistory({ patientId }: { patientId: number }) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [drug] = useDebouncedValue(search, 250)
  const [[from, to], setRange] = useState<[string | null, string | null]>([null, null])
  const q = useQuery({
    queryKey: ['rx', 'patient', patientId, drug, from, to],
    queryFn: () => api.get<Prescription[]>(`/patients/${patientId}/prescriptions`,
      { q: drug, date_from: isoDate(from), date_to: isoDate(to) }),
  })
  return (
    <Stack>
      <Group>
        <TextInput w={260} placeholder={t('rx.searchDrug')} value={search}
          onChange={(e) => setSearch(e.currentTarget.value)} />
        <DatePickerInput type="range" allowSingleDateInRange w={260} clearable valueFormat="DD/MM/YYYY" placeholder={t('rx.prescribedAt')}
          aria-label={t('rx.prescribedAt')} value={[from, to]}
          onChange={(v) => setRange([isoDate(v[0]), isoDate(v[1])])} />
      </Group>
      {q.isLoading ? <Loading /> : <PrescriptionList rows={q.data ?? []} />}
    </Stack>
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
