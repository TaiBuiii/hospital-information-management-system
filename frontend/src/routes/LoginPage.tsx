import { Alert, Button, Center, Paper, PasswordInput, SegmentedControl, Stack, Text, TextInput, Title } from '@mantine/core'
import { useForm } from '@mantine/form'
import { IconClipboardList } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { homeFor } from '../App'
import { useAuth } from '../auth'
import { errorText } from '../components/common'

export default function LoginPage() {
  const { t, i18n } = useTranslation()
  const { login } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const form = useForm({
    initialValues: { username: '', password: '' },
    validate: {
      username: (v) => (v.trim() ? null : t('common.required')),
      password: (v) => (v ? null : t('common.required')),
    },
  })
  const health = useQuery({ queryKey: ['health'], queryFn: () => api.get<{ demo: boolean }>('/health') })

  const submit = form.onSubmit(async ({ username, password }) => {
    setBusy(true)
    setError(null)
    try {
      const user = await login(username, password)
      navigate(homeFor(user.role), { replace: true })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  })

  return (
    <Center mih="100vh" bg="gray.0">
      <Paper withBorder shadow="sm" p="xl" w={400} radius="lg">
        <form noValidate onSubmit={submit}>
          <Stack>
            <Stack gap={4} align="center">
              <IconClipboardList size={40} color="var(--mantine-color-teal-6)" />
              <Title order={3}>{t('app.name')}</Title>
              <Text c="dimmed" size="sm">
                {t('app.subtitle')}
              </Text>
            </Stack>
            {error && <Alert color="red">{error}</Alert>}
            <TextInput label={t('auth.username')} autoFocus required {...form.getInputProps('username')} />
            <PasswordInput label={t('auth.password')} required {...form.getInputProps('password')} />
            <Button type="submit" loading={busy} fullWidth>
              {t('auth.login')}
            </Button>
            <SegmentedControl
              size="xs"
              value={i18n.language}
              onChange={(l) => void i18n.changeLanguage(l)}
              data={[
                { value: 'vi', label: 'Tiếng Việt' },
                { value: 'en', label: 'English' },
              ]}
            />
            {health.data?.demo && (
              <Text size="xs" c="dimmed" ta="center" style={{ whiteSpace: 'pre-line' }}>
                {t('auth.demoHint')}
              </Text>
            )}
          </Stack>
        </form>
      </Paper>
    </Center>
  )
}
