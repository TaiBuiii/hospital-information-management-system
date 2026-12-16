import { BarChart } from '@mantine/charts'
import { Badge, Card, Grid, Group, SimpleGrid, Table, Title } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { ReportSummary } from '../api/types'
import { Empty, isoDate, Loading, PageHeader } from '../components/common'
import { Stat } from './PatientPage'

export default function ReportsPage() {
  const { t } = useTranslation()
  const [range, setRange] = useState<[string | null, string | null]>([
    dayjs().subtract(13, 'day').format('YYYY-MM-DD'),
    dayjs().format('YYYY-MM-DD'),
  ])
  const [from, to] = range
  const query = useQuery({
    queryKey: ['report', from, to],
    queryFn: () => api.get<ReportSummary>('/reports/summary', { date_from: isoDate(from), date_to: isoDate(to) }),
    enabled: !!from && !!to,
    placeholderData: keepPreviousData, // keep the charts while the second date is being picked
  })
  const r = query.data
  const countKey = t('report.count')

  return (
    <>
      <PageHeader title={t('report.title')}>
        <DatePickerInput type="range" allowSingleDateInRange value={range} valueFormat="DD/MM/YYYY" w={260} maxDate={new Date()}
          onChange={(v) => setRange([isoDate(v[0]), isoDate(v[1])])} />
      </PageHeader>
      {query.isLoading || !r ? (
        <Loading />
      ) : (
        <Grid>
          <Grid.Col span={12}>
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <Stat label={t('record.totalEncounters')} value={r.total_encounters} />
              <Stat label={t('record.totalOrders')} value={r.total_orders} />
              <Stat label={t('report.activeDepartments')} value={r.encounters_per_department.filter((d) => d.count).length} />
            </SimpleGrid>
          </Grid.Col>
          <Grid.Col span={12}>
            <Card withBorder>
              <Title order={5} mb="md">{t('report.perDay')}</Title>
              <BarChart h={260} dataKey="date" series={[{ name: countKey, color: 'teal.6' }]}
                data={r.encounters_per_day.map((d) => ({ date: dayjs(d.date).format('DD/MM'), [countKey]: d.count }))} />
            </Card>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 6 }}>
            <Card withBorder h="100%">
              <Title order={5} mb="md">{t('report.perDepartment')}</Title>
              <BarChart h={260} dataKey="name" orientation="vertical" yAxisProps={{ width: 140 }}
                series={[{ name: countKey, color: 'blue.6' }]}
                data={r.encounters_per_department.map((d) => ({ name: d.name, [countKey]: d.count }))} />
            </Card>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 6 }}>
            <Card withBorder h="100%">
              <Title order={5} mb="md">{t('report.topServices')}</Title>
              {!r.top_services.length ? (
                <Empty />
              ) : (
                <Table.ScrollContainer minWidth={320}>
                  <Table striped>
                    <Table.Tbody>
                      {r.top_services.map((s, i) => (
                        <Table.Tr key={s.code}>
                          <Table.Td w={30}>{i + 1}</Table.Td>
                          <Table.Td>
                            <Group gap="xs">
                              {s.name}
                              <Badge size="xs" variant="light">{t(`paraType.${s.type}`)}</Badge>
                            </Group>
                          </Table.Td>
                          <Table.Td fw={700} ta="right">{s.count}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              )}
            </Card>
          </Grid.Col>
        </Grid>
      )}
    </>
  )
}
