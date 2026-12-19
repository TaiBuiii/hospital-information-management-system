import { Button, Card, Group, Pagination, Table, Text, TextInput } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { IconPlus, IconSearch } from '@tabler/icons-react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { Page, Patient } from '../api/types'
import { useAuth } from '../auth'
import { Empty, fmtDate, Loading, PageHeader, PatientStatusBadge } from '../components/common'
import { PatientFormModal, RegisterEncounterModal } from '../features/patients'

export default function PatientsPage() {
  const { t } = useTranslation()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [q] = useDebouncedValue(search, 300)
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [registering, setRegistering] = useState<Patient | null>(null)

  const query = useQuery({
    queryKey: ['patients', q, page],
    queryFn: () => api.get<Page<Patient>>('/patients', { q, page, size: 20 }),
    placeholderData: keepPreviousData,
  })
  const pages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.size)) : 1

  return (
    <>
      <PageHeader title={t('patient.title')}>
        {can('PATIENT_WRITE') && (
          <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
            {t('patient.new')}
          </Button>
        )}
      </PageHeader>
      <Card withBorder>
        <TextInput
          leftSection={<IconSearch size={16} />}
          placeholder={t('patient.searchHint')}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value)
            setPage(1)
          }}
          mb="md"
          data-testid="patient-search"
        />
        {query.isLoading ? (
          <Loading />
        ) : !query.data?.items.length ? (
          <Empty />
        ) : (
          <Table.ScrollContainer minWidth={800}>
            <Table highlightOnHover striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('patient.pid')}</Table.Th>
                  <Table.Th>{t('patient.fullName')}</Table.Th>
                  <Table.Th>{t('patient.cccd')}</Table.Th>
                  <Table.Th>{t('patient.dob')}</Table.Th>
                  <Table.Th>{t('patient.gender')}</Table.Th>
                  <Table.Th>{t('common.status')}</Table.Th>
                  <Table.Th>{t('patient.phone')}</Table.Th>
                  <Table.Th>{t('patient.insuranceNumber')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {query.data.items.map((p) => (
                  <Table.Tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/patients/${p.id}`)}>
                    <Table.Td>
                      <Text ff="monospace" size="sm">
                        {p.pid}
                      </Text>
                    </Table.Td>
                    <Table.Td fw={500}>{p.full_name}</Table.Td>
                    <Table.Td>{p.cccd}</Table.Td>
                    <Table.Td>
                      {fmtDate(p.dob)} ({p.age})
                    </Table.Td>
                    <Table.Td>{t(`gender.${p.gender}`)}</Table.Td>
                    <Table.Td><PatientStatusBadge status={p.status} /></Table.Td>
                    <Table.Td>{p.phone ?? '—'}</Table.Td>
                    <Table.Td>{p.insurance_number ?? '—'}</Table.Td>
                    <Table.Td onClick={(e) => e.stopPropagation()}>
                      {can('ENCOUNTER_WRITE') && p.status === 'ALIVE' && (
                        <Button size="xs" variant="light" onClick={() => setRegistering(p)}>
                          {t('patient.register')}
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
      {creating && (
        <PatientFormModal opened onClose={() => setCreating(false)}
          onSaved={(p) => can('ENCOUNTER_WRITE') && setRegistering(p)} />
      )}
      {registering && <RegisterEncounterModal patient={registering} onClose={() => setRegistering(null)} />}
    </>
  )
}
