import { Alert, Badge, Center, Group, Loader, Stack, Text, Title } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import dayjs from 'dayjs'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import type { EncounterStatus, OrderStatus } from '../api/types'
import i18n from '../i18n'

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const key = `errors.${e.code}`
    return i18n.exists(key) ? i18n.t(key) : e.message
  }
  if (e instanceof TypeError) return i18n.t('errors.NETWORK')
  return i18n.t('errors.UNKNOWN')
}

export function notifyError(e: unknown) {
  notifications.show({ color: 'red', title: i18n.t('common.error'), message: errorText(e) })
}

/** A list that failed to load must not pass for an empty one. One toast, however often it retries. */
export function notifyLoadError(e: unknown) {
  notifications.show({ id: 'load-error', color: 'red', title: i18n.t('common.error'), message: errorText(e) })
}

export function notifyOk(message?: string) {
  notifications.show({ color: 'teal', message: message ?? i18n.t('common.saved') })
}

/** Map API field errors (`fields`) onto a Mantine form. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError)) return {}
  const out: Record<string, string> = {}
  for (const k of Object.keys(e.fields)) out[k] = i18n.t('common.invalid')
  if (e.code === 'CCCD_EXISTS') out.cccd = errorText(e)
  if (e.code === 'USERNAME_EXISTS') out.username = errorText(e)
  return out
}

/** useMutation that shows a toast on error, invalidates keys on success. */
export function useAction<TVars, TRes>(
  fn: (v: TVars) => Promise<TRes>,
  opts: { invalidate?: QueryKey[]; success?: string | false; onSuccess?: (r: TRes) => void } = {},
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      opts.invalidate?.forEach((k) => qc.invalidateQueries({ queryKey: k }))
      if (opts.success !== false) notifyOk(opts.success)
      opts.onSuccess?.(r)
    },
    onError: notifyError,
  })
}

const ENC_COLORS: Record<EncounterStatus, string> = {
  REGISTERED: 'gray',
  WAITING_EXAM: 'yellow',
  IN_PROGRESS: 'blue',
  WAITING_RESULTS: 'orange',
  RESULTS_REVIEW: 'grape',
  COMPLETED: 'teal',
}
const ORDER_COLORS: Record<OrderStatus, string> = {
  ORDERED: 'gray',
  RECEIVED: 'yellow',
  IN_PROGRESS: 'blue',
  COMPLETED: 'teal',
  CANCELLED: 'red',
}

export function EncStatus({ status }: { status: EncounterStatus }) {
  const { t } = useTranslation()
  return (
    <Badge color={ENC_COLORS[status]} variant="light">
      {t(`encStatus.${status}`)}
    </Badge>
  )
}

export function PatientStatusBadge({ status }: { status: 'ALIVE' | 'DECEASED' }) {
  const { t } = useTranslation()
  return (
    <Badge color={status === 'ALIVE' ? 'teal' : 'dark'} variant={status === 'ALIVE' ? 'light' : 'filled'}
      data-testid="patient-status">
      {t(`patient.${status}`)}
    </Badge>
  )
}

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { t } = useTranslation()
  return (
    <Badge color={ORDER_COLORS[status]} variant="light">
      {t(`orderStatus.${status}`)}
    </Badge>
  )
}

export function FlagBadge({ flag }: { flag: 'L' | 'N' | 'H' | null }) {
  const { t } = useTranslation()
  if (!flag) return null
  const color = flag === 'N' ? 'teal' : flag === 'H' ? 'red' : 'blue'
  return (
    <Badge color={color} variant={flag === 'N' ? 'light' : 'filled'}>
      {t(`lab.${flag}`)}
    </Badge>
  )
}

export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <Group justify="space-between" mb="md" wrap="wrap">
      <Title order={2}>{title}</Title>
      <Group>{children}</Group>
    </Group>
  )
}

export function Loading() {
  return (
    <Center p="xl">
      <Loader />
    </Center>
  )
}

/** What a page shows until its main record is there: a spinner, or why it cannot be shown. */
export function Pending({ error }: { error: unknown }) {
  return error ? <Alert color="red">{errorText(error)}</Alert> : <Loading />
}

export function Empty({ text }: { text?: string }) {
  const { t } = useTranslation()
  return (
    <Text c="dimmed" ta="center" p="md">
      {text ?? t('common.noData')}
    </Text>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={0}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm">{children ?? '—'}</Text>
    </Stack>
  )
}

export const fmtDate = (d?: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '—')
export const fmtDateTime = (d?: string | null) => (d ? dayjs(d).format('DD/MM/YYYY HH:mm') : '—')
export const isoDate = (d: Date | string | null | undefined) => (d ? dayjs(d).format('YYYY-MM-DD') : null)
export const rangeText = (lo: number | null, hi: number | null) =>
  lo == null && hi == null ? '—' : lo == null ? `≤ ${hi}` : hi == null ? `≥ ${lo}` : `${lo} – ${hi}`
