import { Badge, Card, Code, Group, Pagination, Select, Table, Text, TextInput } from '@mantine/core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { Page } from '../api/types'
import { Empty, fmtDateTime, Loading, PageHeader } from '../components/common'

interface Audit {
  id: number
  entity: string
  entity_id: string
  action: 'INSERT' | 'UPDATE' | 'DELETE'
  actor_id: number | null
  actor_name: string | null
  actor_username: string | null
  at: string
  changes: Record<string, unknown>
}

const ENTITIES = ['account', 'patient', 'encounter', 'vital_signs', 'examination', 'diagnosis', 'medical_history',
  'prescription', 'prescription_item', 'paraclinical_order', 'lab_result', 'lab_result_item', 'imaging_result',
  'imaging_result_image', 'encounter_disposition']

export default function AuditPage() {
  const { t } = useTranslation()
  const [entity, setEntity] = useState<string | null>(null)
  const [entityId, setEntityId] = useState('')
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['audit', entity, entityId, page],
    queryFn: () => api.get<Page<Audit>>('/audit', { entity, entity_id: entityId, page, size: 50 }),
    placeholderData: keepPreviousData,
  })
  const pages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.size)) : 1
  return (
    <>
      <PageHeader title={t('nav.audit')} />
      <Card withBorder>
        <Group mb="md">
          <Select placeholder={t('audit.entity')} data={ENTITIES.map((e) => ({ value: e, label: t(`audit.entities.${e}`) }))}
            clearable searchable value={entity}
            onChange={(v) => { setEntity(v); setPage(1) }} w={240} />
          <TextInput placeholder="ID" value={entityId} onChange={(e) => { setEntityId(e.currentTarget.value); setPage(1) }} w={120} />
        </Group>
        {query.isLoading ? (
          <Loading />
        ) : !query.data?.items.length ? (
          <Empty />
        ) : (
          <Table.ScrollContainer minWidth={760}>
            <Table striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('audit.at')}</Table.Th>
                  <Table.Th>{t('audit.entity')}</Table.Th>
                  <Table.Th>{t('audit.action')}</Table.Th>
                  <Table.Th>{t('audit.actor')}</Table.Th>
                  <Table.Th>{t('audit.changes')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {query.data.items.map((a) => (
                  <Table.Tr key={a.id}>
                    <Table.Td>{fmtDateTime(a.at)}</Table.Td>
                    <Table.Td>{t(`audit.entities.${a.entity}`)} #{a.entity_id}</Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={a.action === 'INSERT' ? 'teal' : a.action === 'UPDATE' ? 'blue' : 'red'}>
                        {t(`audit.actions.${a.action}`)}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      {a.actor_name ? <>{a.actor_name}<Text size="xs" c="dimmed">{a.actor_username}</Text></> : '—'}
                    </Table.Td>
                    <Table.Td maw={520}>
                      <Code block style={{ whiteSpace: 'pre-wrap', fontSize: 11 }}>{JSON.stringify(a.changes)}</Code>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        <Group justify="flex-end" mt="md">
          <Pagination value={page} onChange={setPage} total={pages} size="sm" />
        </Group>
      </Card>
    </>
  )
}
