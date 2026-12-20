import { Badge, Button, Card, Group, Modal, PasswordInput, Select, Stack, Table, Text, TextInput } from '@mantine/core'
import { useForm } from '@mantine/form'
import { modals } from '@mantine/modals'
import { IconPlus } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import { useAuth } from '../auth'
import type { Account, Page, Role } from '../api/types'
import { Empty, fieldErrors, fmtDate, Loading, notifyError, notifyOk, PageHeader, useAction } from '../components/common'
import { DepartmentSelect } from '../components/pickers'

const ROLES: Role[] = ['ADMIN', 'RECEPTIONIST', 'NURSE', 'DOCTOR', 'PARACLINICAL']

export default function AccountsPage() {
  const { t } = useTranslation()
  const { user, logout } = useAuth()
  const [role, setRole] = useState<string | null>(null)
  const [editing, setEditing] = useState<Account | 'new' | null>(null)
  const query = useQuery({
    queryKey: ['accounts', role],
    queryFn: () => api.get<Page<Account>>('/accounts', { role, size: 200 }),
  })
  const lock = useAction((a: Account) => api.post(`/accounts/${a.id}/lock`), { invalidate: [['accounts']] })
  // An administrator may delete only their own account, which also ends their session
  const remove = useAction((a: Account) => api.del(`/accounts/${a.id}`), { success: false, onSuccess: logout })

  return (
    <>
      <PageHeader title={t('account.title')}>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>{t('account.new')}</Button>
      </PageHeader>
      <Card withBorder>
        <Group mb="md">
          <Select placeholder={t('account.role')} clearable value={role} onChange={setRole} w={220}
            data={ROLES.map((r) => ({ value: r, label: t(`role.${r}`) }))} />
        </Group>
        {query.isLoading ? (
          <Loading />
        ) : !query.data?.items.length ? (
          <Empty />
        ) : (
          <Table.ScrollContainer minWidth={760}>
            <Table striped highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('account.username')}</Table.Th>
                  <Table.Th>{t('account.fullName')}</Table.Th>
                  <Table.Th>{t('account.role')}</Table.Th>
                  <Table.Th>{t('account.department')}</Table.Th>
                  <Table.Th>{t('common.status')}</Table.Th>
                  <Table.Th>{t('common.date')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {query.data.items.map((a) => (
                  <Table.Tr key={a.id}>
                    <Table.Td ff="monospace">{a.username}</Table.Td>
                    <Table.Td>{a.full_name}</Table.Td>
                    <Table.Td>
                      {t(`role.${a.role}`)}
                      {a.paraclinical_type ? ` (${t(`paraType.${a.paraclinical_type}`)})` : ''}
                    </Table.Td>
                    <Table.Td>{a.department?.name ?? '—'}</Table.Td>
                    <Table.Td>
                      <Badge color={a.status === 'ACTIVE' ? 'teal' : 'red'} variant="light">{t(`account.${a.status}`)}</Badge>
                    </Table.Td>
                    <Table.Td>{fmtDate(a.created_at)}</Table.Td>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        {/* Locked is the final state of an account: it can no longer be edited or unlocked */}
                        {a.status === 'ACTIVE' && (
                          <Button size="xs" variant="subtle" onClick={() => setEditing(a)}>{t('common.edit')}</Button>
                        )}
                        {a.status === 'ACTIVE' && (
                          <Button size="xs" variant="subtle" color="red"
                            onClick={() => modals.openConfirmModal({
                              title: t('account.lockConfirm', { name: a.username }),
                              children: <Text size="sm">{t('account.lockWarn')}</Text>,
                              labels: { confirm: t('common.confirm'), cancel: t('common.cancel') },
                              confirmProps: { color: 'red' },
                              onConfirm: () => lock.mutate(a),
                            })}>
                            {t('account.lock')}
                          </Button>
                        )}
                        {a.id === user?.id && (
                          <Button size="xs" variant="subtle" color="red"
                            onClick={() => modals.openConfirmModal({
                              title: t('account.deleteConfirm', { name: a.username }),
                              children: <Text size="sm">{t('account.deleteWarn')}</Text>,
                              labels: { confirm: t('common.confirm'), cancel: t('common.cancel') },
                              confirmProps: { color: 'red' },
                              onConfirm: () => remove.mutate(a),
                            })}>
                            {t('account.delete')}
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
      </Card>
      {editing && <AccountModal item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function AccountModal({ item, onClose }: { item?: Account; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const form = useForm({
    initialValues: {
      username: item?.username ?? '',
      full_name: item?.full_name ?? '',
      role: (item?.role ?? 'DOCTOR') as string,
      paraclinical_type: item?.paraclinical_type ?? null,
      department_id: item?.department ? String(item.department.id) : null,
      password: '',
    },
    validate: {
      username: (v) => (/^[a-zA-Z0-9_.]{3,50}$/.test(v) ? null : t('account.usernameInvalid')),
      full_name: (v) => (v.trim() ? null : t('common.required')),
      password: (v) => ((!item && v.length < 6) || (v && v.length < 6) ? t('account.passwordShort') : null),
      paraclinical_type: (v, a) => (a.role === 'PARACLINICAL' && !v ? t('common.required') : null),
    },
  })
  const submit = form.onSubmit(async (v) => {
    setBusy(true)
    const body = {
      ...v,
      department_id: v.department_id ? Number(v.department_id) : null,
      paraclinical_type: v.role === 'PARACLINICAL' ? v.paraclinical_type : null,
      password: v.password || null,
    }
    try {
      if (item) await api.put(`/accounts/${item.id}`, { ...body, version: item.version })
      else await api.post('/accounts', body)
      notifyOk()
      void qc.invalidateQueries({ queryKey: ['accounts'] })
      onClose()
    } catch (e) {
      form.setErrors(fieldErrors(e))
      notifyError(e)
    } finally {
      setBusy(false)
    }
  })
  return (
    <Modal opened onClose={onClose} title={item ? t('account.edit') : t('account.new')}>
      <form noValidate onSubmit={submit}>
        <Stack>
          <TextInput label={t('account.username')} required {...form.getInputProps('username')} />
          <TextInput label={t('account.fullName')} required {...form.getInputProps('full_name')} />
          <Select label={t('account.role')} required data={ROLES.map((r) => ({ value: r, label: t(`role.${r}`) }))}
            {...form.getInputProps('role')} />
          {form.values.role === 'PARACLINICAL' && (
            <Select label={t('account.paraType')} required
              data={['LAB', 'IMAGING'].map((x) => ({ value: x, label: t(`paraType.${x}`) }))}
              {...form.getInputProps('paraclinical_type')} />
          )}
          <DepartmentSelect label={t('account.department')} clearable {...form.getInputProps('department_id')} />
          <PasswordInput label={item ? t('account.newPassword') : t('account.password')} required={!item}
            {...form.getInputProps('password')} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" loading={busy}>{t('common.save')}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}
