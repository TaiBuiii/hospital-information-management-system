import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { api, setUnauthorizedHandler, tokenStore } from './api/client'
import type { Me } from './api/types'

interface AuthState {
  user: Me | null
  loading: boolean
  login: (username: string, password: string) => Promise<Me>
  logout: () => void
  can: (perm: string) => boolean
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<Me>('/auth/me'),
    enabled: !!tokenStore.get(),
    retry: false,
    staleTime: Infinity,
  })

  const logout = useCallback(() => {
    tokenStore.clear()
    qc.setQueryData(['me'], null)
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
  }, [qc])

  useEffect(() => setUnauthorizedHandler(logout), [logout])

  const login = useCallback(
    async (username: string, password: string) => {
      const res = await api.post<{ access_token: string; user: Me }>('/auth/login', { username, password })
      tokenStore.set(res.access_token)
      qc.setQueryData(['me'], res.user)
      return res.user
    },
    [qc],
  )

  const value = useMemo<AuthState>(() => {
    const user = tokenStore.get() ? (me.data ?? null) : null
    return {
      user,
      loading: !!tokenStore.get() && me.isLoading,
      login,
      logout,
      can: (perm) => !!user?.permissions.includes(perm),
    }
  }, [me.data, me.isLoading, login, logout])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth outside AuthProvider')
  return ctx
}
