/** Chapter 4 – account management, reports and the audit log (UC47–UC58) and role-based access control. */
import {
  apiAs, apiStatus, choose, confirmModal, dayFromNow, dialog, expect, fill, row, shot, signIn, tc, textbox, uniqueName,
  visit,
} from './support.ts'

tc({
  id: 'TC-ACC-01', uc: 'UC48', title: 'Create an account; the new user can sign in with the assigned role and department',
  input: 'Username new nurse, full name, role Nurse, department "Khoa Nhi", password matkhau1',
  expected: 'The account is listed as Active; signing in shows "Nurse · Khoa Nhi".',
}, async ({ app, actual }) => {
  const username = `dd_${uniqueName().toLowerCase()}`
  const admin = await app.login('admin', 'admin123')
  await admin.getByRole('link', { name: 'Accounts' }).click()
  await shot(admin, 'accounts')
  await admin.getByRole('button', { name: 'New account' }).click()
  const form = dialog(admin, 'New account')
  await choose(admin, textbox(form, 'Role'), 'Nurse')
  await fill(form, 'Username', username)
  await fill(form, 'Full name', 'New Nurse')
  await choose(admin, textbox(form, 'Department'), 'Khoa Nhi')
  await form.getByLabel('Password').first().fill('matkhau1')
  await shot(admin, 'account-form')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()
  await expect(row(admin, username)).toContainText('Active')
  const nurse = await app.page(username)
  await signIn(nurse, username, 'matkhau1')
  await expect(nurse.getByText('Nurse · Khoa Nhi')).toBeVisible()
  actual('Row shows status "Active"; after signing in the user box reads "Nurse · Khoa Nhi".')
})

tc({
  id: 'TC-ACC-02', uc: 'UC48', title: 'Account form validation and duplicate username',
  input: 'Username with accents and 3-character password; paraclinical role without type; existing username "letan"',
  expected: 'Messages for the username, the password, the missing type and 409 USERNAME_EXISTS "This username already exists".',
}, async ({ app, actual }) => {
  const admin = await app.login('admin', 'admin123')
  await admin.getByRole('link', { name: 'Accounts' }).click()
  await admin.getByRole('button', { name: 'New account' }).click()
  const form = dialog(admin, 'New account')
  const password = form.getByLabel('Password').first()
  await fill(form, 'Username', 'có dấu')
  await password.fill('123')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('3–50 characters: letters, digits, _ or .')).toBeVisible()
  await expect(form.getByText('At least 6 characters')).toBeVisible()
  await expect(form.getByText('Required')).toBeVisible()
  await shot(admin, 'account-form-errors')
  await choose(admin, textbox(form, 'Role'), 'Paraclinical staff')
  await fill(form, 'Username', 'letan')
  await fill(form, 'Full name', 'Duplicate User')
  await password.fill('matkhau1')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('Required')).toBeVisible() // paraclinical type
  await choose(admin, textbox(form, 'Role'), 'Nurse')
  app.expectError('409 USERNAME_EXISTS')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('This username already exists').first()).toBeVisible()
  actual('All validation messages displayed; "This username already exists" for the duplicate; the form stays open.')
})

tc({
  id: 'TC-ACC-03', uc: 'UC49, UC50, Account state diagram', title: 'Lock an account: it can no longer sign in, be edited or be unlocked (final state)',
  input: 'Admin locks a nurse account while the nurse is signed in; the nurse signs in again; admin tries to edit the locked account',
  expected: 'The nurse is signed out and gets "This account is locked"; the row has no Edit/Unlock buttons; PUT answers 409 ACCOUNT_LOCKED_READONLY.',
}, async ({ app, baseURL, actual }) => {
  const username = `dd_${uniqueName().toLowerCase()}`
  const admin = await app.login('admin', 'admin123')
  const adminApi = await apiAs(baseURL!, 'admin', 'admin123')
  const account = await adminApi.post('/accounts', { username, full_name: 'To Be Locked', role: 'NURSE', password: 'matkhau1' })
  const nurse = await app.page(username)
  await signIn(nurse, username, 'matkhau1')

  await admin.getByRole('link', { name: 'Accounts' }).click()
  await row(admin, username).getByRole('button', { name: 'Lock' }).click()
  await shot(admin, 'account-lock-confirm')
  await confirmModal(admin, `Lock account ${username}?`)
  await expect(row(admin, username)).toContainText('Locked')
  await expect(row(admin, username).getByRole('button')).toHaveCount(0)
  await shot(admin, 'account-locked')

  app.expectError('401 UNAUTHENTICATED', '401 ACCOUNT_LOCKED', '401 INVALID_CREDENTIALS')
  await nurse.getByRole('link', { name: 'Patients' }).click()
  await expect(nurse.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await nurse.getByRole('textbox', { name: 'Username' }).fill(username)
  await nurse.getByLabel('Password').first().fill('matkhau1')
  await nurse.getByRole('button', { name: 'Sign in' }).click()
  await expect(nurse.getByText('This account is locked')).toBeVisible()

  const edit = await apiStatus(baseURL!, 'admin', 'put', `/accounts/${account.id}`,
    { username, full_name: 'Renamed', role: 'NURSE', version: account.version + 1 }, 'admin123')
  expect(edit.status).toBe(409)
  expect(edit.body.error.code).toBe('ACCOUNT_LOCKED_READONLY')
  const unlock = await apiStatus(baseURL!, 'admin', 'post', `/accounts/${account.id}/unlock`, undefined, 'admin123')
  expect([404, 405]).toContain(unlock.status)
  actual('The nurse is sent to the login page and sees "This account is locked"; no buttons on the row; PUT → 409 ACCOUNT_LOCKED_READONLY; unlock route does not exist.')
})

tc({
  id: 'TC-ACC-04', uc: 'UC49, UC50', title: 'An administrator can lock their own account but cannot demote it',
  input: 'Admin opens the own row; tries to change the own role to Doctor',
  expected: 'The own row has a Lock button; 409 CANNOT_DEMOTE_SELF prevents role change; confirming Lock signs the admin out.',
}, async ({ app, baseURL, actual }) => {
  // Locking is final and `admin` is shared by every other test, so a throw-away administrator does it.
  const ownName = `dd_${uniqueName().toLowerCase()}`
  const api = await apiAs(baseURL!, 'admin', 'admin123')
  await api.post('/accounts', { username: ownName, full_name: 'Temporary Admin', role: 'ADMIN', password: 'matkhau1' })
  const admin = await app.login(ownName, 'matkhau1')
  await admin.getByRole('link', { name: 'Accounts' }).click()
  await choose(admin, admin.getByPlaceholder('Role'), 'Administrator')
  const own = row(admin, ownName)
  await expect(own.getByRole('button', { name: 'Lock' })).toBeVisible()
  app.expectError('409 CANNOT_DEMOTE_SELF', '401 UNAUTHENTICATED')
  await own.getByRole('button', { name: 'Edit' }).click()
  const edit = dialog(admin, 'Edit account')
  await choose(admin, textbox(edit, 'Role'), 'Doctor')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(admin.getByText('You cannot change your own role')).toBeVisible()
  await edit.getByRole('button', { name: 'Cancel' }).click()
  await own.getByRole('button', { name: 'Lock' }).click()
  await confirmModal(admin, `Lock account ${ownName}?`)
  await expect(admin.getByRole('button', { name: 'Sign in' })).toBeVisible()
  actual('The admin cannot change their own role, but can confirm self-lock and is returned to the sign-in screen.')
})

tc({
  id: 'TC-RPT-01', uc: 'UC55–UC58', title: 'Reports follow the chosen date range',
  input: 'Open the reports page (last 14 days), then choose today only',
  expected: 'Totals, "Encounters per day", "Encounters per department" and "Most ordered paraclinical services" are displayed; today\'s total is smaller than the 14-day total.',
}, async ({ app, baseURL, actual }) => {
  await visit(baseURL!, 'WAITING_EXAM')
  const admin = await app.login('admin', 'admin123')
  await expect(admin.getByRole('heading', { name: 'Reports' })).toBeVisible()
  await expect(admin.getByText('Encounters per day')).toBeVisible()
  await expect(admin.getByText('Encounters per department')).toBeVisible()
  await expect(admin.getByText('Most ordered paraclinical services')).toBeVisible()
  const total = () => admin.getByText('Encounters', { exact: true }).first().locator('xpath=following-sibling::*[1]')
  await expect(total()).not.toHaveText('0')
  const all = Number(await total().innerText())
  await shot(admin, 'reports')
  await admin.getByRole('button', { name: /\d{2}\/\d{2}\/\d{4}/ }).click()
  await admin.locator('button[data-today]').click()
  await admin.locator('button[data-today]').click()
  await expect(admin.getByRole('button', { name: `${dayFromNow(0)} – ${dayFromNow(0)}` })).toBeVisible()
  await expect(total()).not.toHaveText(String(all))
  const today = Number(await total().innerText())
  expect(today).toBeGreaterThan(0)
  expect(today).toBeLessThan(all)
  actual(`14-day total ${all}; today's total ${today}.`)
})

tc({
  id: 'TC-AUD-01', uc: 'Audit trail', title: 'The audit log shows who changed what, filtered by entity and ID',
  input: 'Filter: entity "Encounter", ID of an encounter that was registered, measured and examined',
  expected: 'Three rows: Create by letan, Update by dieuduong (vital signs) and Update by the doctor, newest first; an unknown ID gives an empty list.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const admin = await app.login('admin', 'admin123')
  await admin.getByRole('link', { name: 'Audit log' }).click()
  await choose(admin, admin.getByPlaceholder('Entity'), 'Encounter')
  await admin.getByPlaceholder('ID').fill(String(seeded.encounter.id))
  const entries = admin.locator('tbody tr')
  await expect(entries).toHaveCount(3)
  await expect(entries.nth(0)).toContainText('Update')
  await expect(entries.nth(1)).toContainText('dieuduong')
  await expect(entries.nth(2)).toContainText('letan')
  await expect(entries.nth(2)).toContainText('Create')
  await shot(admin, 'audit-log')
  await admin.getByPlaceholder('ID').fill('999999')
  await expect(admin.getByText('No data yet')).toBeVisible()
  actual('Three rows (Update, Update by dieuduong, Create by letan); "No data yet" for ID 999999.')
})
