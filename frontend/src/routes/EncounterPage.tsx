import { Alert, Anchor, Badge, Button, Card, Grid, Group, SimpleGrid, Stack, Tabs, Text, Title } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { IconLock } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api/client'
import type { Encounter, Vitals } from '../api/types'
import { useAuth } from '../auth'
import { EncStatus, Field, fmtDate, fmtDateTime, isoDate, PageHeader, Pending, useAction } from '../components/common'
import { DiagnosisPanel, ExamPanel } from '../features/clinical'
import { DispositionPanel } from '../features/disposition'
import { HistoryPanel } from '../features/history'
import { OrdersPanel } from '../features/orders'
import { PrescriptionPanel } from '../features/prescriptions'
import { VitalsModal, VitalsTable } from '../features/vitals'

const DOCTOR_ACTIVE = ['IN_PROGRESS', 'WAITING_RESULTS', 'RESULTS_REVIEW']

export default function EncounterPage() {
  const { t } = useTranslation()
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
  const start = useAction(() => api.post(`/encounters/${encounterId}/start`), {
    invalidate: [['encounter', encounterId], ['encounters']],
    success: false,
  })

  if (!enc.data) return <Pending error={enc.error} />
  const e = enc.data
  const completed = e.status === 'COMPLETED'
  const isAttending = e.attending_doctor?.id === user?.id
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

      <Card withBorder mb="md">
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
        <Text mt="sm" size="sm">
          <b>{t('encounter.complaint')}:</b> {e.chief_complaint}
        </Text>
      </Card>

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
          <Tabs.Tab value="exam">{t('exam.title')}</Tabs.Tab>
          <Tabs.Tab value="diagnoses">{t('diagnosis.title')}</Tabs.Tab>
          {can('ORDER_READ') && <Tabs.Tab value="orders">{t('order.title')}</Tabs.Tab>}
          {can('RX_READ') && <Tabs.Tab value="rx">{t('rx.title')}</Tabs.Tab>}
          {can('DISPOSITION_READ') && <Tabs.Tab value="disposition">{t('disposition.title')}</Tabs.Tab>}
        </Tabs.List>

        <Tabs.Panel value="overview">
          <Grid>
            <Grid.Col span={12}>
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
            </Grid.Col>
            <Grid.Col span={12}>
              <Card withBorder>
                <Title order={5} mb="sm">{t('history.title')}</Title>
                <HistoryPanel patientId={e.patient.id} />
              </Card>
            </Grid.Col>
          </Grid>
        </Tabs.Panel>
        <Tabs.Panel value="exam">
          <Card withBorder><ExamPanel encounterId={encounterId} editable={doctorEdit} /></Card>
        </Tabs.Panel>
        <Tabs.Panel value="diagnoses">
          <Card withBorder><DiagnosisPanel encounterId={encounterId} editable={doctorEdit} /></Card>
        </Tabs.Panel>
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
