import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth'
import { Loading } from './components/common'
import AppLayout from './layouts/AppLayout'
import AccountsPage from './routes/AccountsPage'
import AuditPage from './routes/AuditPage'
import EncounterPage from './routes/EncounterPage'
import LoginPage from './routes/LoginPage'
import PatientPage from './routes/PatientPage'
import PatientsPage from './routes/PatientsPage'
import QueuePage from './routes/QueuePage'
import ReportsPage from './routes/ReportsPage'
import WorklistPage from './routes/WorklistPage'
import OrderResultPage from './routes/OrderResultPage'

/** Landing page per role. */
export function homeFor(role: string) {
  return (
    {
      ADMIN: '/reports',
      RECEPTIONIST: '/patients',
      NURSE: '/queue',
      DOCTOR: '/queue',
      PARACLINICAL: '/worklist',
    }[role] ?? '/patients'
  )
}

function Guard({ perm, children }: { perm: string; children: ReactNode }) {
  const { can, user } = useAuth()
  if (!user) return null
  return can(perm) ? children : <Navigate to={homeFor(user.role)} replace />
}

export default function App() {
  const { user, loading } = useAuth()
  if (loading) return <Loading />
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    )
  }
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<Navigate to={homeFor(user.role)} replace />} />
        <Route path="/patients" element={<Guard perm="PATIENT_READ"><PatientsPage /></Guard>} />
        <Route path="/patients/:id" element={<Guard perm="PATIENT_READ"><PatientPage /></Guard>} />
        <Route path="/queue" element={<Guard perm="ENCOUNTER_READ"><QueuePage /></Guard>} />
        <Route path="/encounters/:id" element={<Guard perm="CLINICAL_READ"><EncounterPage /></Guard>} />
        <Route path="/worklist" element={<Guard perm="ORDER_RECEIVE"><WorklistPage /></Guard>} />
        <Route path="/worklist/:id" element={<Guard perm="RESULT_WRITE"><OrderResultPage /></Guard>} />
        <Route path="/accounts" element={<Guard perm="ACCOUNT_MANAGE"><AccountsPage /></Guard>} />
        <Route path="/reports" element={<Guard perm="REPORT_READ"><ReportsPage /></Guard>} />
        <Route path="/audit" element={<Guard perm="AUDIT_READ"><AuditPage /></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
