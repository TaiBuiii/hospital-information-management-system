import { Badge, Button, Grid, Group, Modal, NumberInput, Table } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { Vitals } from '../api/types'
import { Empty, fieldErrors, fmtDateTime, notifyError, notifyOk } from '../components/common'

const FIELDS = [
  ['pulse', 'vitals.pulse', 20, 250],
  ['systolic_bp', 'vitals.systolic', 50, 300],
  ['diastolic_bp', 'vitals.diastolic', 20, 200],
  ['temperature', 'vitals.temperature', 30, 45],
  ['respiratory_rate', 'vitals.respiratoryRate', 5, 80],
  ['height_cm', 'vitals.height', 30, 250],
  ['weight_kg', 'vitals.weight', 1, 400],
  ['spo2', 'vitals.spo2', 50, 100],
] as const

type Values = Record<(typeof FIELDS)[number][0], number | string>
const OPTIONAL = new Set<string>(['spo2']) // SpO2 may be left empty

export function VitalsModal({ encounterId, vitals, opened, onClose }: {
  encounterId: number
  vitals?: Vitals | null
  opened: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const init = Object.fromEntries(FIELDS.map(([k]) => [k, vitals?.[k] ?? ''])) as Values
  const form = useForm<Values>({
    initialValues: init,
    validate: {
      ...Object.fromEntries(
        FIELDS.map(([k, , min, max]) => [
          k,
          (v: number | string) =>
            v === '' ? (OPTIONAL.has(k) ? null : t('vitals.range', { min, max })) : +v < min || +v > max ? t('vitals.range', { min, max }) : null,
        ]),
      ),
      diastolic_bp: (v, all) =>
        v === '' || +v < 20 || +v > 200
          ? t('vitals.range', { min: 20, max: 200 })
          : +v >= +all.systolic_bp
            ? t('vitals.diastolicLow')
            : null,
    },
  })
  const h = +form.values.height_cm / 100
  const bmi = h > 0 && +form.values.weight_kg > 0 ? (+form.values.weight_kg / (h * h)).toFixed(1) : '—'

  const submit = form.onSubmit(async (values) => {
    setBusy(true)
    try {
      const body = { ...values, spo2: values.spo2 === '' ? null : values.spo2 }
      if (vitals) await api.put(`/vitals/${vitals.id}`, { ...body, version: vitals.version })
      else await api.post(`/encounters/${encounterId}/vitals`, body)
      notifyOk()
      void qc.invalidateQueries({ queryKey: ['vitals', encounterId] })
      void qc.invalidateQueries({ queryKey: ['encounters'] })
      void qc.invalidateQueries({ queryKey: ['encounter', encounterId] })
      form.reset()
      onClose()
    } catch (e) {
      form.setErrors(fieldErrors(e))
      notifyError(e)
    } finally {
      setBusy(false)
    }
  })

  return (
    <Modal opened={opened} onClose={onClose} title={t('vitals.record')} size="lg">
      <form noValidate onSubmit={submit}>
        <Grid>
          {FIELDS.map(([k, label]) => (
            <Grid.Col span={{ base: 6, sm: 4 }} key={k}>
              <NumberInput label={t(label)} decimalScale={k === 'temperature' || k.endsWith('kg') ? 1 : 0}
                hideControls data-testid={`vitals-${k}`} {...form.getInputProps(k)} />
            </Grid.Col>
          ))}
          <Grid.Col span={{ base: 6, sm: 4 }}>
            <NumberInput label={t('vitals.bmi')} value={bmi} readOnly variant="filled" hideControls />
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

function bmiColor(b: number) {
  return b < 18.5 ? 'blue' : b < 23 ? 'teal' : b < 25 ? 'yellow' : 'red'
}

export function VitalsTable({ rows, onEdit }: { rows: Vitals[]; onEdit?: (v: Vitals) => void }) {
  const { t } = useTranslation()
  if (!rows.length) return <Empty />
  return (
    <Table.ScrollContainer minWidth={700}>
      <Table striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('vitals.measuredAt')}</Table.Th>
            <Table.Th>{t('vitals.pulse')}</Table.Th>
            <Table.Th>{t('vitals.bp')}</Table.Th>
            <Table.Th>{t('vitals.temperature')}</Table.Th>
            <Table.Th>{t('vitals.respiratoryRate')}</Table.Th>
            <Table.Th>{t('vitals.height')}</Table.Th>
            <Table.Th>{t('vitals.weight')}</Table.Th>
            <Table.Th>{t('vitals.spo2')}</Table.Th>
            <Table.Th>{t('vitals.bmi')}</Table.Th>
            {onEdit && <Table.Th />}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((v) => (
            <Table.Tr key={v.id}>
              <Table.Td>{fmtDateTime(v.measured_at)}</Table.Td>
              <Table.Td>{v.pulse}</Table.Td>
              <Table.Td c={v.systolic_bp >= 140 || v.diastolic_bp >= 90 ? 'red' : undefined}>
                {v.systolic_bp}/{v.diastolic_bp}
              </Table.Td>
              <Table.Td c={v.temperature >= 37.5 ? 'red' : undefined}>{v.temperature}</Table.Td>
              <Table.Td>{v.respiratory_rate}</Table.Td>
              <Table.Td>{v.height_cm}</Table.Td>
              <Table.Td>{v.weight_kg}</Table.Td>
              <Table.Td c={v.spo2 !== null && v.spo2 < 94 ? 'red' : undefined}>{v.spo2 ?? '—'}</Table.Td>
              <Table.Td>
                <Badge color={bmiColor(v.bmi)} variant="light">
                  {v.bmi}
                </Badge>
              </Table.Td>
              {onEdit && (
                <Table.Td>
                  <Button size="xs" variant="subtle" onClick={() => onEdit(v)}>
                    {t('common.edit')}
                  </Button>
                </Table.Td>
              )}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  )
}
