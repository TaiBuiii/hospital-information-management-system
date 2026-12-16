import { AppShell, Avatar, Burger, Group, NavLink, SegmentedControl, Stack, Text, Title, UnstyledButton } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import {
  IconChartBar,
  IconClipboardList,
  IconHistory,
  IconLogout,
  IconMicroscope,
  IconStethoscope,
  IconUserPlus,
  IconUsers,
} from '@tabler/icons-react'
import type { ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../auth'

interface Item {
  to: string
  label: string
  perm: string
  icon: ComponentType<{ size?: number }>
}

export default function AppLayout() {
  const { t, i18n } = useTranslation()
  const { user, can, logout } = useAuth()
  const [opened, { toggle, close }] = useDisclosure()
  const { pathname } = useLocation()
  if (!user) return null

  const queueLabel = user.role === 'NURSE' ? t('nav.nurseQueue') : user.role === 'DOCTOR' ? t('nav.doctorQueue') : t('nav.reception')
  const items: Item[] = [
    { to: '/queue', label: queueLabel, perm: 'ENCOUNTER_READ', icon: IconStethoscope },
    { to: '/patients', label: t('nav.patients'), perm: 'PATIENT_READ', icon: IconUserPlus },
    { to: '/worklist', label: `${t('nav.worklist')}${user.paraclinical_type ? ` – ${t(`paraType.${user.paraclinical_type}`)}` : ''}`, perm: 'ORDER_RECEIVE', icon: IconMicroscope },
    { to: '/reports', label: t('nav.reports'), perm: 'REPORT_READ', icon: IconChartBar },
    { to: '/accounts', label: t('nav.accounts'), perm: 'ACCOUNT_MANAGE', icon: IconUsers },
    { to: '/audit', label: t('nav.audit'), perm: 'AUDIT_READ', icon: IconHistory },
  ]

  return (
    <AppShell header={{ height: 56 }} navbar={{ width: 250, breakpoint: 'sm', collapsed: { mobile: !opened } }} padding="md">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="xs">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" />
            <IconClipboardList size={26} color="var(--mantine-color-teal-6)" />
            <Title order={4}>{t('app.name')}</Title>
          </Group>
          <Group>
            <SegmentedControl
              size="xs"
              value={i18n.language}
              onChange={(l) => void i18n.changeLanguage(l)}
              data={[
                { value: 'vi', label: 'VI' },
                { value: 'en', label: 'EN' },
              ]}
              data-testid="lang-switch"
            />
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="sm">
        <AppShell.Section grow>
          {items
            .filter((i) => can(i.perm))
            .map((i) => (
              <NavLink
                key={i.to}
                component={Link}
                to={i.to}
                label={i.label}
                leftSection={<i.icon size={18} />}
                active={pathname.startsWith(i.to)}
                onClick={close}
              />
            ))}
        </AppShell.Section>
        <AppShell.Section>
          <Group justify="space-between" wrap="nowrap">
            <Group gap="xs" wrap="nowrap">
              <Avatar color="teal" radius="xl">
                {user.full_name.split(' ').pop()?.[0]}
              </Avatar>
              <Stack gap={0}>
                <Text size="sm" fw={500} lineClamp={1}>
                  {user.full_name}
                </Text>
                <Text size="xs" c="dimmed">
                  {t(`role.${user.role}`)}
                  {user.department ? ` · ${user.department.name}` : ''}
                </Text>
              </Stack>
            </Group>
            <UnstyledButton onClick={logout} title={t('auth.logout')} aria-label={t('auth.logout')}>
              <IconLogout size={20} />
            </UnstyledButton>
          </Group>
        </AppShell.Section>
      </AppShell.Navbar>
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  )
}
