import { Alert, Anchor, Badge, Button, Card, Group, Paper, SimpleGrid, Stack, Tabs, Text, ThemeIcon, Title } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { IconLock } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api/client'
import type { Diagnosis, Disposition, Encounter, Order, Prescription, Vitals } from '../api/types'
import { useAuth } from '../auth'
import { EncStatus, Field, fmtDate, fmtDateTime, isoDate, Loading, PageHeader, Pending, useAction } from '../components/common'
import { DiagnosisPanel, icdName } from '../features/clinical'
import { DispositionPanel } from '../features/disposition'
import { OrdersPanel } from '../features/orders'
import { PrescriptionPanel } from '../features/prescriptions'
import { VitalsModal, VitalsTable } from '../features/vitals'

const DOCTOR_ACTIVE = ['IN_PROGRESS', 'WAITING_RESULTS', 'RESULTS_REVIEW']

export default function EncounterPage() {
  const { t, i18n } = useTranslation()
  const { id } = useParams()
  const encounterId = Number(id)
  const { user, can } = useAuth()
  const [vitalsEdit, setVitalsEdit] = useState<Vitals | 'new' | null>(null)
  const enc = useQuery({
    queryKey: ['encounter', encounterId],
    queryFn: () => api.get<Encounter>(`/encounters/${encounterId}`),
    refetchInterval: 20_000,
  })
  const [vitalsOn, setVitalsOn] = useState<string | null>(null)
  const vitals = useQuery({
    queryKey: ['vitals', encounterId, vitalsOn],
    queryFn: () => api.get<Vitals[]>(`/encounters/${encounterId}/vitals`, { on: isoDate(vitalsOn) }),
    enabled: can('VITALS_READ'),
  })
  const diagnoses = useQuery({
    queryKey: ['diagnoses', encounterId, ''],
    queryFn: () => api.get<Diagnosis[]>(`/encounters/${encounterId}/diagnoses`),
    enabled: can('DIAGNOSIS_READ'),
  })
  const orders = useQuery({
    queryKey: ['orders', encounterId],
    queryFn: () => api.get<Order[]>(`/encounters/${encounterId}/orders`),
    enabled: can('ORDER_READ'),
  })
  const prescriptions = useQuery({
    queryKey: ['rx', encounterId, '', null],
    queryFn: () => api.get<Prescription[]>(`/encounters/${encounterId}/prescriptions`),
    enabled: can('RX_READ'),
  })
  const dispositions = useQuery({
    queryKey: ['dispositions', encounterId],
    queryFn: () => api.get<Disposition[]>(`/encounters/${encounterId}/dispositions`),
    enabled: can('DISPOSITION_READ'),
  })
  const start = useAction(() => api.post(`/encounters/${encounterId}/start`), {
    invalidate: [['encounter', encounterId], ['encounters']],
    success: false,
  })

  if (!enc.data) return <Pending error={enc.error} />
  const e = enc.data
  const completed = e.status === 'COMPLETED'
  const isAttending = e.attending_doctor?.id === user?.id
  const latestVitals = vitals.data?.[0]
  // Q6: completed records are editable only by the attending doctor
  const doctorEdit = can('CLINICAL_WRITE') && (DOCTOR_ACTIVE.includes(e.status) || (completed && isAttending))
  const nurseEdit = can('VITALS_WRITE') && !completed

  return (
    <>
      <PageHeader
        title={
          <Group gap="sm">
            <span>{e.patient.full_name}</span>
            <EncStatus status={e.status} />
            {e.is_priority && <Badge color="red">{t('encounter.priority')}</Badge>}
          </Group>
        }
      >
        {can('ENCOUNTER_START') && e.status === 'WAITING_EXAM' && (
          <Button loading={start.isPending} onClick={() => start.mutate(undefined)}>
            {t('encounter.start')}
          </Button>
        )}
      </PageHeader>

      {completed && (
        <Alert icon={<IconLock size={16} />} color={isAttending ? 'yellow' : 'gray'} mb="md">
          {t('workspace.locked')}
        </Alert>
      )}
      {can('CLINICAL_WRITE') && e.status === 'WAITING_EXAM' && (
        <Alert color="blue" mb="md">{t('workspace.notStarted')}</Alert>
      )}

      <Tabs defaultValue="overview" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="overview">{t('workspace.overview')}</Tabs.Tab>
          {can('VITALS_READ') && <Tabs.Tab value="vitals">{t('vitals.title')}</Tabs.Tab>}
          {can('DIAGNOSIS_READ') && <Tabs.Tab value="diagnoses">{t('diagnosis.title')}</Tabs.Tab>}
          {can('ORDER_READ') && <Tabs.Tab value="orders">{t('order.title')}</Tabs.Tab>}
          {can('RX_READ') && <Tabs.Tab value="rx">{t('rx.title')}</Tabs.Tab>}
          {can('DISPOSITION_READ') && <Tabs.Tab value="disposition">{t('disposition.title')}</Tabs.Tab>}
        </Tabs.List>

        <Tabs.Panel value="overview">
          <Stack>
            <Card withBorder>
              <SimpleGrid cols={{ base: 2, sm: 4, lg: 7 }}>
                <Field label={t('encounter.code')}>{e.code}</Field>
                <Field label={t('patient.pid')}>
                  <Anchor component={Link} to={`/patients/${e.patient.id}`}>{e.patient.pid}</Anchor>
                </Field>
                <Field label={t('patient.dob')}>{`${fmtDate(e.patient.dob)} (${e.patient.age})`}</Field>
                <Field label={t('patient.gender')}>{t(`gender.${e.patient.gender}`)}</Field>
                <Field label={t('encounter.department')}>{e.department.name}{e.room ? ` · ${e.room}` : ''}</Field>
                <Field label={t('encounter.registeredAt')}>{fmtDateTime(e.registered_at)}</Field>
                <Field label={t('encounter.doctor')}>{e.attending_doctor?.full_name ?? '—'}</Field>
              </SimpleGrid>
            </Card>
            <Card withBorder p={0}>
              <Stack gap={0}>
                <SoapRow letter="S" name={t('soap.subjective')} color="blue">
                  <Text size="sm" fw={500}>{e.chief_complaint}</Text>
                </SoapRow>
                {can('VITALS_READ') && (
                  <SoapRow letter="O" name={t('soap.objective')} color="teal">
                    {vitals.isLoading ? <Loading /> : latestVitals ? (
                      <Stack gap="xs">
                        <Text size="xs" c="dimmed">{t('vitals.measuredAt')}: {fmtDateTime(latestVitals.measured_at)}</Text>
                        <SimpleGrid cols={{ base: 2, xs: 3, md: 5, xl: 9 }} spacing="xs">
                          {([
                            [t('vitals.pulse'), latestVitals.pulse],
                            [t('vitals.bp'), `${latestVitals.systolic_bp}/${latestVitals.diastolic_bp}`],
                            [t('vitals.temperature'), latestVitals.temperature],
                            [t('vitals.respiratoryRate'), latestVitals.respiratory_rate],
                            [t('vitals.height'), latestVitals.height_cm],
                            [t('vitals.weight'), latestVitals.weight_kg],
                            ...(latestVitals.spo2 != null ? [[t('vitals.spo2'), latestVitals.spo2]] : []),
                            [t('vitals.bmi'), latestVitals.bmi],
                          ] as [string, string | number][]).map(([label, value]) => (
                            <Paper key={label} bg="gray.0" px="sm" py={6} radius="md">
                              <Text size="xs" c="dimmed" lh={1.3}>{label}</Text>
                              <Text size="sm" fw={600}>{value}</Text>
                            </Paper>
                          ))}
                        </SimpleGrid>
                      </Stack>
                    ) : <Text size="sm" c="dimmed">—</Text>}
                  </SoapRow>
                )}
                {can('DIAGNOSIS_READ') && (
                  <SoapRow letter="A" name={t('soap.assessment')} color="orange">
                    {diagnoses.isLoading ? <Loading /> : diagnoses.data?.length ? (
                      <Stack gap={6}>
                        {diagnoses.data.map((d) => (
                          <Group key={d.id} gap="xs" align="center">
                            <Text size="sm" fw={d.is_primary ? 600 : 400}>
                              {d.is_primary ? '★ ' : ''}{icdName(d, i18n.language)}
                            </Text>
                            <Badge size="sm" variant="light" color={d.type === 'FINAL' ? 'teal' : 'yellow'}>
                              {t(`diagnosis.${d.type}`)}
                            </Badge>
                          </Group>
                        ))}
                      </Stack>
                    ) : <Text size="sm" c="dimmed">—</Text>}
                  </SoapRow>
                )}
                {(can('ORDER_READ') || can('RX_READ') || can('DISPOSITION_READ')) && (
                  <SoapRow letter="P" name={t('soap.plan')} color="grape">
                    {orders.isLoading || prescriptions.isLoading || dispositions.isLoading ? <Loading /> : (
                      <Stack gap="sm">
                        <PlanGroup title={t('order.title')} color="blue"
                          items={(orders.data ?? []).map((o) => `${o.service.name} (${t(`orderStatus.${o.status}`)})`)} />
                        <PlanGroup title={t('rx.title')} color="grape"
                          items={(prescriptions.data ?? []).flatMap((p) => p.items.map((item) => item.drug.name))} />
                        <PlanGroup title={t('disposition.title')} color="teal"
                          items={(dispositions.data ?? []).map((d) => t(`disposition.${d.type}`))} />
                        {!orders.data?.length && !prescriptions.data?.length && !dispositions.data?.length && (
                          <Text size="sm" c="dimmed">—</Text>
                        )}
                      </Stack>
                    )}
                  </SoapRow>
                )}
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>
        {can('VITALS_READ') && (
          <Tabs.Panel value="vitals">
            <Card withBorder>
              <Group justify="space-between" mb="sm">
                <Title order={5}>{t('vitals.title')}</Title>
                <Group>
                  <DateInput size="xs" w={180} clearable valueFormat="DD/MM/YYYY" placeholder={t('vitals.filterDate')}
                    aria-label={t('vitals.filterDate')} value={vitalsOn} onChange={(v) => setVitalsOn(isoDate(v))} />
                  {nurseEdit && (
                    <Button size="xs" onClick={() => setVitalsEdit('new')}>{t('vitals.record')}</Button>
                  )}
                </Group>
              </Group>
              <VitalsTable rows={vitals.data ?? []} onEdit={nurseEdit ? setVitalsEdit : undefined} />
            </Card>
          </Tabs.Panel>
        )}
        {can('DIAGNOSIS_READ') && (
          <Tabs.Panel value="diagnoses">
            <Card withBorder><DiagnosisPanel encounterId={encounterId} editable={doctorEdit} /></Card>
          </Tabs.Panel>
        )}
        <Tabs.Panel value="orders">
          <Card withBorder><OrdersPanel encounterId={encounterId} editable={doctorEdit && !completed} /></Card>
        </Tabs.Panel>
        <Tabs.Panel value="rx">
          <Card withBorder><PrescriptionPanel encounterId={encounterId} editable={doctorEdit} /></Card>
        </Tabs.Panel>
        <Tabs.Panel value="disposition">
          <Card withBorder>
            <Stack>
              <DispositionPanel encounterId={encounterId} completed={completed}
                editable={can('DISPOSITION_WRITE') && DOCTOR_ACTIVE.includes(e.status)} />
            </Stack>
          </Card>
        </Tabs.Panel>
      </Tabs>
      {vitalsEdit && (
        <VitalsModal encounterId={encounterId} vitals={vitalsEdit === 'new' ? null : vitalsEdit} opened
          onClose={() => setVitalsEdit(null)} />
      )}
    </>
  )
}

function SoapRow({ letter, name, color, children }: { letter: string; name: string; color: string; children: ReactNode }) {
  return (
    <Group gap="md" align="flex-start" wrap="nowrap" px="md" py="md"
      style={{ borderTop: letter === 'S' ? undefined : '1px solid var(--mantine-color-gray-2)' }}>
      <Stack gap={4} align="center" w={72} style={{ flexShrink: 0 }}>
        <ThemeIcon size={32} radius="xl" variant="light" color={color}>
          <Text fw={700} size="sm">{letter}</Text>
        </ThemeIcon>
        <Text size="xs" c="dimmed" ta="center" lh={1.2}>{name}</Text>
      </Stack>
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </Group>
  )
}

function PlanGroup({ title, color, items }: { title: string; color: string; items: string[] }) {
  if (!items.length) return null
  return (
    <div>
      <Text size="xs" c="dimmed" fw={600} mb={4}>{title}</Text>
      <Group gap={6}>
        {items.map((item, i) => (
          <Badge key={`${item}-${i}`} variant="light" color={color} size="md" tt="none" fw={500}>{item}</Badge>
        ))}
      </Group>
    </div>
  )
}
