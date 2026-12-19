import { Button, Checkbox, Grid, Group, Modal, Select, Stack, Text, TextInput, Textarea } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { useForm } from '@mantine/form'
import { useDebouncedValue } from '@mantine/hooks'
import { IconPlus, IconSearch } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { Encounter, Page, Patient } from '../api/types'
import { Empty, fieldErrors, fmtDate, isoDate, Loading, notifyError, notifyOk, PatientStatusBadge } from '../components/common'
import { DepartmentSelect } from '../components/pickers'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

const EMPTY = {
  cccd: '',
  surname: '',
  forename: '',
  dob: null as string | null,
  gender: 'MALE',
  address: '',
  phone: '',
  insurance_number: '',
  insurance_expiry: null as string | null,
  private_insurance: '',
}

export function PatientFormModal({ opened, onClose, patient, onSaved }: {
  opened: boolean
  onClose: () => void
  patient?: Patient
  onSaved?: (p: Patient) => void
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const form = useForm({
    initialValues: patient
      ? {
          ...EMPTY,
          ...Object.fromEntries(Object.entries(patient).filter(([k]) => k in EMPTY).map(([k, v]) => [k, v ?? ''])),
          dob: patient.dob,
          insurance_expiry: patient.insurance_expiry,
        }
      : EMPTY,
    validate: {
      cccd: (v) => (/^\d{12}$/.test(v) ? null : t('patient.cccdInvalid')),
      surname: (v) => (v.trim() ? null : t('common.required')),
      forename: (v) => (v.trim() ? null : t('common.required')),
      dob: (v) => (v ? null : t('common.required')),
      phone: (v) => (!v || /^\+?\d{8,15}$/.test(v) ? null : t('patient.phoneInvalid')),
    },
  })

  const submit = form.onSubmit(async (values) => {
    setBusy(true)
    const body = { ...values, dob: isoDate(values.dob), insurance_expiry: isoDate(values.insurance_expiry) }
    try {
      const saved = patient
        ? await api.put<Patient>(`/patients/${patient.id}`, { ...body, version: patient.version })
        : await api.post<Patient>('/patients', body)
      notifyOk(patient ? undefined : t('patient.created', { pid: saved.pid }))
      void qc.invalidateQueries({ queryKey: ['patients'] })
      void qc.invalidateQueries({ queryKey: ['patient', saved.id] })
      void qc.invalidateQueries({ queryKey: ['record', saved.id] })
      onSaved?.(saved)
      onClose()
    } catch (e) {
      form.setErrors(fieldErrors(e))
      notifyError(e)
    } finally {
      setBusy(false)
    }
  })

  return (
    <Modal opened={opened} onClose={onClose} title={patient ? t('patient.editTitle') : t('patient.new')} size="lg">
      <form noValidate onSubmit={submit}>
        <Grid>
          <Grid.Col span={6}>
            <TextInput label={t('patient.cccd')} required maxLength={12} {...form.getInputProps('cccd')} />
          </Grid.Col>
          <Grid.Col span={6}>
            <Select
              label={t('patient.gender')}
              required
              data={['MALE', 'FEMALE', 'OTHER'].map((g) => ({ value: g, label: t(`gender.${g}`) }))}
              {...form.getInputProps('gender')}
            />
          </Grid.Col>
          <Grid.Col span={8}>
            <TextInput label={t('patient.surname')} required {...form.getInputProps('surname')} />
          </Grid.Col>
          <Grid.Col span={4}>
            <TextInput label={t('patient.forename')} required {...form.getInputProps('forename')} />
          </Grid.Col>
          <Grid.Col span={6}>
            <DateInput label={t('patient.dob')} required valueFormat="DD/MM/YYYY" maxDate={new Date()}
              {...form.getInputProps('dob')} />
          </Grid.Col>
          <Grid.Col span={6}>
            <TextInput label={t('patient.phone')} {...form.getInputProps('phone')} />
          </Grid.Col>
          <Grid.Col span={12}>
            <TextInput label={t('patient.address')} {...form.getInputProps('address')} />
          </Grid.Col>
          <Grid.Col span={6}>
            <TextInput label={t('patient.insuranceNumber')} {...form.getInputProps('insurance_number')} />
          </Grid.Col>
          <Grid.Col span={6}>
            <DateInput label={t('patient.insuranceExpiry')} valueFormat="DD/MM/YYYY" clearable
              {...form.getInputProps('insurance_expiry')} />
          </Grid.Col>
          <Grid.Col span={12}>
            <TextInput label={t('patient.privateInsurance')} {...form.getInputProps('private_insurance')} />
          </Grid.Col>
        </Grid>
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={busy}>
            {t('common.save')}
          </Button>
        </Group>
      </form>
    </Modal>
  )
}

export function RegisterEncounterModal({ patient, onClose }: { patient: Patient; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const form = useForm({
    initialValues: { department_id: null as string | null, chief_complaint: '', room: '', is_priority: false,
      insurance_used: false },
    validate: {
      department_id: (v) => (v ? null : t('common.required')),
      chief_complaint: (v) => (v.trim() ? null : t('common.required')),
    },
  })

  const submit = form.onSubmit(async (v) => {
    setBusy(true)
    try {
      const enc = await api.post<Encounter>('/encounters', {
        ...v,
        department_id: Number(v.department_id),
        patient_id: patient.id,
      })
      notifyOk(t('encounter.registered', { code: enc.code, queue: enc.queue_number }))
      void qc.invalidateQueries({ queryKey: ['encounters'] })
      void qc.invalidateQueries({ queryKey: ['record', patient.id] })
      onClose()
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
    }
  })

  return (
    <Modal opened onClose={onClose} title={`${t('patient.register')} – ${patient.full_name}`}>
      <form noValidate onSubmit={submit}>
        <Stack>
          <DepartmentSelect label={t('encounter.department')} required {...form.getInputProps('department_id')} />
          <Textarea label={t('encounter.complaint')} required autosize minRows={2}
            {...form.getInputProps('chief_complaint')} />
          <TextInput label={t('encounter.room')} {...form.getInputProps('room')} />
          <Group>
            <Checkbox label={t('encounter.priority')} {...form.getInputProps('is_priority', { type: 'checkbox' })} />
            <Checkbox label={t('encounter.insuranceUsed')} disabled={!patient.insurance_number}
              {...form.getInputProps('insurance_used', { type: 'checkbox' })} />
          </Group>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={busy}>
              {t('patient.register')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

/** The whole reception step from the queue screen (UC02, UC06): find or add the patient, then register the visit. */
export function NewVisitModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [q] = useDebouncedValue(search, 300)
  const [creating, setCreating] = useState(false)
  const [patient, setPatient] = useState<Patient | null>(null)
  const query = useQuery({
    queryKey: ['patients', 'pick', q],
    queryFn: () => api.get<Page<Patient>>('/patients', { q, size: 8 }),
    placeholderData: keepPreviousData,
  })

  if (patient) return <RegisterEncounterModal patient={patient} onClose={onClose} />
  if (creating) return <PatientFormModal opened onClose={() => setCreating(false)} onSaved={setPatient} />
  return (
    <Modal opened onClose={onClose} title={t('encounter.new')} size="lg">
      <Stack>
        <Group align="end" wrap="nowrap">
          <TextInput data-autofocus style={{ flex: 1 }} label={t('encounter.pickPatient')}
            placeholder={t('patient.searchHint')} leftSection={<IconSearch size={16} />}
            value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
          <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
            {t('patient.new')}
          </Button>
        </Group>
        {query.isLoading ? (
          <Loading />
        ) : !query.data?.items.length ? (
          <Empty />
        ) : (
          query.data.items.map((p) => (
            <Group key={p.id} justify="space-between" wrap="nowrap" data-testid="pick-patient">
              <div>
                <Group gap="xs">
                  <Text fw={500}>{p.full_name}</Text>
                  {p.status === 'DECEASED' && <PatientStatusBadge status={p.status} />}
                </Group>
                <Text size="xs" c="dimmed">{`${p.pid} · ${fmtDate(p.dob)} · ${p.cccd}`}</Text>
              </div>
              <Button size="xs" disabled={p.status === 'DECEASED'} onClick={() => setPatient(p)}>
                {t('patient.register')}
              </Button>
            </Group>
          ))
        )}
      </Stack>
    </Modal>
  )
}

/** UC08: change the information of an encounter that is not completed yet. */
export function EditEncounterModal({ encounter, onClose }: { encounter: Encounter; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const form = useForm({
    initialValues: {
      chief_complaint: encounter.chief_complaint,
      room: encounter.room ?? '',
      is_priority: encounter.is_priority,
      insurance_used: encounter.insurance_used,
    },
    validate: { chief_complaint: (v) => (v.trim() ? null : t('common.required')) },
  })

  const submit = form.onSubmit(async (values) => {
    setBusy(true)
    try {
      await api.put(`/encounters/${encounter.id}`, { ...values, version: encounter.version })
      notifyOk()
      void qc.invalidateQueries({ queryKey: ['encounters'] })
      void qc.invalidateQueries({ queryKey: ['encounter', encounter.id] })
      onClose()
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
    }
  })

  return (
    <Modal opened onClose={onClose} title={`${t('encounter.edit')} – ${encounter.code}`}>
      <form noValidate onSubmit={submit}>
        <Stack>
          <Textarea label={t('encounter.complaint')} required autosize minRows={2}
            {...form.getInputProps('chief_complaint')} />
          <TextInput label={t('encounter.room')} {...form.getInputProps('room')} />
          <Group>
            <Checkbox label={t('encounter.priority')} {...form.getInputProps('is_priority', { type: 'checkbox' })} />
            <Checkbox label={t('encounter.insuranceUsed')}
              {...form.getInputProps('insurance_used', { type: 'checkbox' })} />
          </Group>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={busy}>
              {t('common.save')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}
