/** Chapter 4 – role-based access control, languages and the mobile layout (non-functional requirements). */
import { apiStatus, expect, shot, signIn, tc } from './support.ts'

const MENUS: [string, string, string[]][] = [
  ['letan', 'Receptionist', ['Reception', 'Patients']],
  ['dieuduong', 'Nurse', ['Vitals queue', 'Patients']],
  ['bsnoi', 'Doctor', ['Exam queue', 'Patients']],
  ['ktvxn', 'Paraclinical staff', ['Order worklist – Laboratory']],
  ['ktvcdha', 'Paraclinical staff', ['Order worklist – Imaging']],
]

tc({
  id: 'TC-RBAC-01', uc: 'Role-based access control', title: 'Each role sees only its own menu',
  input: 'Sign in as receptionist, nurse, doctor, laboratory staff, imaging staff and administrator',
  expected: 'Receptionist: Reception, Patients. Nurse: Vitals queue, Patients. Doctor: Exam queue, Patients. Staff: own worklist. Administrator: Reports, Accounts, Audit log.',
}, async ({ app, actual }) => {
  const seen: string[] = []
  for (const [user, role, expected] of MENUS) {
    const page = await app.login(user)
    await expect(page.getByText(role).first()).toBeVisible()
    const links = await page.locator('nav a').allInnerTexts()
    expect(links.map((l) => l.trim())).toEqual(expected)
    seen.push(`${user}: ${expected.join(', ')}`)
  }
  const admin = await app.login('admin', 'admin123')
  await expect(admin.locator('nav a')).toHaveText(['Reports', 'Accounts', 'Audit log'])
  seen.push('admin: Reports, Accounts, Audit log')
  actual(seen.join('; ') + '.')
})

tc({
  id: 'TC-RBAC-02', uc: 'Role-based access control', title: 'Forbidden pages and API calls are refused',
  input: 'A nurse opens /accounts and /reports; calls GET /api/accounts and POST /api/encounters/1/prescriptions; an anonymous call to GET /api/patients',
  expected: 'The pages redirect to the nurse\'s own queue; the API answers 403 FORBIDDEN for the nurse and 401 UNAUTHENTICATED without a token.',
}, async ({ app, baseURL, actual }) => {
  const nurse = await app.login('dieuduong')
  await nurse.goto('/accounts')
  await expect(nurse.getByRole('heading', { name: 'Vitals queue' })).toBeVisible()
  await nurse.goto('/reports')
  await expect(nurse.getByRole('heading', { name: 'Vitals queue' })).toBeVisible()
  const accounts = await apiStatus(baseURL!, 'dieuduong', 'get', '/accounts')
  expect(accounts.status).toBe(403)
  expect(accounts.body.error.code).toBe('FORBIDDEN')
  const prescribe = await apiStatus(baseURL!, 'dieuduong', 'post', '/encounters/1/prescriptions', { items: [] })
  expect(prescribe.status).toBe(403)
  const anonymous = await fetch(`${baseURL}/api/patients`)
  expect(anonymous.status).toBe(401)
  expect((await anonymous.json()).error.code).toBe('UNAUTHENTICATED')
  actual('Both pages redirect to "Vitals queue"; GET /api/accounts → 403 FORBIDDEN; POST prescriptions → 403; anonymous GET /api/patients → 401 UNAUTHENTICATED.')
})

tc({
  id: 'TC-I18N-01', uc: 'Multilingual interface', title: 'Switch the interface between Vietnamese and English',
  input: 'Press "VI" and then "EN" in the header',
  expected: 'Menus, headings and messages change language at once; the choice is remembered after a reload.',
}, async ({ app, actual }) => {
  const page = await app.login('letan')
  await expect(page.getByRole('link', { name: 'Patients' })).toBeVisible()
  await page.getByTestId('lang-switch').getByText('VI', { exact: true }).click()
  await expect(page.getByRole('link', { name: 'Bệnh nhân' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Thêm bệnh nhân' })).toBeVisible()
  await shot(page, 'language-vietnamese')
  await page.reload()
  await expect(page.getByRole('link', { name: 'Bệnh nhân' })).toBeVisible()
  await page.getByTestId('lang-switch').getByText('EN', { exact: true }).click()
  await expect(page.getByRole('link', { name: 'Patients' })).toBeVisible()
  actual('Menu "Patients" ⇄ "Bệnh nhân" and the button "New patient" ⇄ "Thêm bệnh nhân"; Vietnamese stays after a reload.')
})

tc({
  id: 'TC-RESP-01', uc: 'Responsive layout', title: 'The application is usable on a phone-sized screen',
  input: 'Viewport 390 × 844 px; open the patient list and the navigation menu',
  expected: 'The menu collapses behind a burger button and opens on tap; the patient table scrolls horizontally instead of overflowing the page.',
}, async ({ app, actual }) => {
  const page = await app.page('phone', { width: 390, height: 844 })
  await signIn(page, 'letan')
  await shot(page, 'mobile-patients')
  await expect(page.getByRole('link', { name: 'Reception' })).not.toBeInViewport()
  await page.locator('header button.mantine-Burger-root').click()
  await expect(page.getByRole('link', { name: 'Reception' })).toBeInViewport()
  await shot(page, 'mobile-menu')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  expect(overflow).toBe(false)
  actual('Menu hidden until the burger button is pressed; no horizontal overflow of the page (scrollWidth = clientWidth).')
})
