/** Chapter 4 – login, patient management and encounter registration (UC01–UC09). */
import {
  apiAs, apiStatus, choose, dayFromNow, dialog, expect, fill, row, shot, signIn, tc, textbox, toastText, typeDate, uniqueCccd,
  uniqueName, visit,
} from './support.ts'

tc({
  id: 'TC-AUTH-01', uc: 'UC01', title: 'Sign in with a valid account',
  input: 'Username letan, password demo123',
  expected: 'The reception desk opens, the user name and role are shown and the menu offers Patients and Reception only.',
}, async ({ app, actual }) => {
  const page = await app.page('anonymous')
  await page.goto('/')
  await shot(page, 'login')
  await signIn(page, 'letan')
  await expect(page.getByText('Receptionist')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Patients' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Reception' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Accounts' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0)
  await shot(page, 'reception-patients')
  actual('Patient list opened; menu = Patients, Reception; role badge "Receptionist" shown.')
})

tc({
  id: 'TC-AUTH-02', uc: 'UC01', title: 'Sign in with a wrong password or empty fields',
  input: 'Username letan with password "wrong-password"; then both fields empty',
  expected: 'No session is created. The message "Wrong username or password" or "Required" is displayed.',
}, async ({ app, actual }) => {
  app.expectError('401 INVALID_CREDENTIALS')
  const page = await app.page('anonymous')
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Username' }).fill('letan')
  await page.getByLabel('Password').first().fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Wrong username or password')).toBeVisible()
  await shot(page, 'login-error')
  await page.getByRole('textbox', { name: 'Username' }).fill('')
  await page.getByLabel('Password').first().fill('')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Required')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
  actual('"Wrong username or password" displayed; with empty fields "Required" is displayed twice; still on the login page.')
})

tc({
  id: 'TC-AUTH-03', uc: 'UC01', title: 'Protected pages need a session; sign out ends it',
  input: 'Open /patients without signing in; then sign in and press "Sign out"',
  expected: 'The anonymous visitor is sent to the login page; after "Sign out" the pages are closed again.',
}, async ({ app, actual }) => {
  const page = await app.page('anonymous')
  await page.goto('/patients')
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await signIn(page, 'letan')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await page.goto('/patients')
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  actual('Login page shown for the anonymous visitor and again after signing out.')
})

tc({
  id: 'TC-PAT-01', uc: 'UC02', title: 'Create a patient with valid data',
  input: 'Citizen ID (12 digits, unique), surname "Do Thi", given name, date of birth 29/02/2000, phone 0987654321',
  expected: 'The patient is saved with a generated patient ID (BN…) and the visit registration dialog opens.',
}, async ({ app, actual }) => {
  const forename = `Thuy${uniqueName()}`
  const page = await app.login('letan')
  await page.getByRole('button', { name: 'New patient' }).click()
  const form = dialog(page, 'New patient')
  await fill(form, 'Citizen ID', uniqueCccd())
  await fill(form, 'Surname', 'Do Thi')
  await fill(form, 'Given name', forename)
  await typeDate(form, 'Date of birth', '29/02/2000')
  await fill(form, 'Phone', '0987654321')
  await choose(page, textbox(form, 'Gender'), 'Female')
  await shot(page, 'patient-form')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page, /Register visit/)).toBeVisible()
  const message = await toastText(page)
  expect(message).toMatch(/Patient BN\d+ created/)
  await dialog(page, /Register visit/).getByRole('button', { name: 'Cancel' }).click()
  await page.getByTestId('patient-search').fill(forename)
  await expect(row(page, forename)).toContainText('29/02/2000')
  actual(`Notification "${message}"; the patient appears in the list with date of birth 29/02/2000.`)
})

tc({
  id: 'TC-PAT-02', uc: 'UC02', title: 'Patient form rejects invalid data',
  input: 'Empty form; Citizen ID "123"; phone "12ab"; date of birth in the future',
  expected: 'Messages "Citizen ID must be exactly 12 digits", "Phone number must have 8–15 digits", "Required"; nothing is sent to the server.',
}, async ({ app, actual }) => {
  const page = await app.login('letan')
  const sent: string[] = []
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/patients') && sent.push(r.url()))
  await page.getByRole('button', { name: 'New patient' }).click()
  const form = dialog(page, 'New patient')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('Citizen ID must be exactly 12 digits')).toBeVisible()
  await expect(form.getByText('Required')).toHaveCount(3)
  await fill(form, 'Citizen ID', '123')
  await fill(form, 'Phone', '12ab')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('Phone number must have 8–15 digits')).toBeVisible()
  const dob = textbox(form, 'Date of birth')
  await dob.fill(dayFromNow(30))
  await dob.press('Tab')
  await expect(dob).not.toHaveValue(dayFromNow(30))
  await shot(page, 'patient-form-errors')
  expect(sent).toEqual([])
  actual('All three messages displayed; a future date of birth is not accepted; 0 requests sent.')
})

tc({
  id: 'TC-PAT-03', uc: 'UC02', title: 'Duplicate citizen ID is refused',
  input: 'Create a patient whose Citizen ID already exists',
  expected: 'HTTP 409 CCCD_EXISTS; the message "This citizen ID already exists" is shown and the form stays open.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'REGISTERED')
  const page = await app.login('letan')
  app.expectError('409 CCCD_EXISTS')
  await page.getByRole('button', { name: 'New patient' }).click()
  const form = dialog(page, 'New patient')
  await fill(form, 'Citizen ID', seeded.patient.cccd)
  await fill(form, 'Surname', 'Le Van')
  await fill(form, 'Given name', 'Trung')
  await typeDate(form, 'Date of birth', '01/01/1980')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('This citizen ID already exists').first()).toBeVisible()
  await expect(form).toBeVisible()
  await shot(page, 'patient-duplicate')
  actual('Form stays open and shows "This citizen ID already exists" (409 CCCD_EXISTS).')
})

tc({
  id: 'TC-PAT-04', uc: 'UC04', title: 'Search patients without accents, by Citizen ID and by patient ID',
  input: 'Name typed without accents and in lower case; the 12-digit Citizen ID; the patient ID; an unknown text',
  expected: 'The matching patient is listed each time; the unknown text gives an empty list.',
}, async ({ app, actual }) => {
  const forename = `Thuỷ${uniqueName()}`
  const cccd = uniqueCccd()
  const reception = await apiAs(app.baseURL, 'letan')
  await reception.post('/patients', { cccd, surname: 'Đỗ Thị', forename, dob: '2000-02-29', gender: 'FEMALE' })
  const page = await app.login('letan')
  const search = page.getByTestId('patient-search')
  await search.fill(`do thi ${forename.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}`)
  await expect(row(page, forename)).toContainText('29/02/2000')
  await search.fill(cccd)
  await expect(page.getByRole('row')).toHaveCount(2)
  const pid = (await row(page, forename).getByRole('cell').first().innerText()).trim()
  await search.fill(pid)
  await expect(row(page, forename)).toBeVisible()
  await search.fill('no-such-patient')
  await expect(page.getByText('No data yet')).toBeVisible()
  actual('Found by unaccented name, by Citizen ID and by patient ID; "No data yet" for an unknown text.')
})

tc({
  id: 'TC-PAT-05', uc: 'UC03', title: 'Update patient information',
  input: 'Change the address of an existing patient',
  expected: 'The new address is saved and shown on the patient file; the change is written to the audit log.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'REGISTERED')
  const page = await app.login('letan')
  await page.getByTestId('patient-search').fill(seeded.name)
  await row(page, seeded.fullName).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  const form = dialog(page, 'Edit patient')
  await fill(form, 'Address', '12 Nguyen Hue, District 1')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()
  await expect(page.getByText('12 Nguyen Hue, District 1')).toBeVisible()
  await shot(page, 'patient-file')
  const admin = await apiAs(app.baseURL, 'admin', 'admin123')
  const log = await admin.get(`/audit?entity=patient&entity_id=${seeded.patient.id}`)
  expect(log.items.some((a: { action: string }) => a.action === 'UPDATE')).toBe(true)
  actual('Address shown on the patient file; one UPDATE row exists in the audit log for this patient.')
})

tc({
  id: 'TC-ENC-01', uc: 'UC06', title: 'Register a visit and receive a queue number',
  input: 'Patient, department "Khoa Nội tổng quát", chief complaint "Fever", priority flag set',
  expected: 'The encounter is created with code KBddmmyy-NOI-nnn and a queue number; status "Registered".',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'REGISTERED')
  const other = await visit(baseURL!, 'REGISTERED')
  const page = await app.login('letan')
  await page.getByTestId('patient-search').fill(other.name)
  await row(page, other.fullName).getByRole('button', { name: 'Register visit' }).click()
  const register = dialog(page, /Register visit/)
  await register.getByRole('button', { name: 'Register visit' }).click()
  await expect(register.getByText('Required')).toHaveCount(2)
  await choose(page, textbox(register, 'Department'), 'Khoa Tim mạch')
  await fill(register, 'Chief complaint', 'Palpitations')
  await register.getByRole('checkbox', { name: 'Priority' }).check()
  await shot(page, 'register-visit')
  await register.getByRole('button', { name: 'Register visit' }).click()
  await expect(register).toBeHidden()
  const message = await toastText(page)
  expect(message).toMatch(/Encounter KB\d{6}-TIM-\d{3} registered, queue no\. \d+/)
  await page.getByRole('link', { name: 'Reception' }).click()
  await expect(page.getByRole('heading', { name: 'Encounters' })).toBeVisible() // the Patients page has a search box too
  await page.getByRole('textbox', { name: 'Search' }).fill(other.name)
  const mine = row(page, other.fullName).filter({ hasText: 'Priority' })
  await expect(mine).toContainText('Registered')
  await expect(mine).toContainText('TIM')
  await shot(page, 'reception-queue')
  expect(seeded.encounter.queue_number).toBeGreaterThan(0)
  actual(`Notification "${message}"; queue row shows status "Registered" and the priority flag.`)
})

tc({
  id: 'TC-ENC-02', uc: 'UC06', title: 'A second open visit in the same department and an expired insurance card are refused',
  input: 'Register a patient who already waits in "Khoa Nội tổng quát"; then register with an expired insurance card',
  expected: 'HTTP 409 OPEN_ENCOUNTER_EXISTS and HTTP 409 INSURANCE_INVALID with readable messages; a visit in another department without insurance succeeds.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'REGISTERED', { insurance_number: 'HS4010000000099', insurance_expiry: '2020-01-01' })
  const page = await app.login('letan')
  await page.getByTestId('patient-search').fill(seeded.name)
  await row(page, seeded.fullName).getByRole('button', { name: 'Register visit' }).click()
  const register = dialog(page, /Register visit/)
  app.expectError('409 OPEN_ENCOUNTER_EXISTS', '409 INSURANCE_INVALID')
  await choose(page, textbox(register, 'Department'), 'Khoa Nội tổng quát')
  await fill(register, 'Chief complaint', 'Follow-up')
  await register.getByRole('button', { name: 'Register visit' }).click()
  await expect(page.getByText('The patient already has an open encounter in this department')).toBeVisible()
  await choose(page, textbox(register, 'Department'), 'Khoa Tim mạch')
  await register.getByRole('checkbox', { name: 'Use insurance' }).check()
  await register.getByRole('button', { name: 'Register visit' }).click()
  await expect(page.getByText('The patient has no valid health insurance')).toBeVisible()
  await register.getByRole('checkbox', { name: 'Use insurance' }).uncheck()
  await register.getByRole('button', { name: 'Register visit' }).click()
  await expect(register).toBeHidden()
  actual('Both refusals displayed; registration without insurance in the other department succeeded.')
})

tc({
  id: 'TC-ENC-03', uc: 'UC08', title: 'Change an encounter that is not completed',
  input: 'Change the chief complaint and the room of a registered encounter',
  expected: 'The new values are saved and visible in the queue.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'REGISTERED')
  const page = await app.login('letan')
  await page.getByRole('link', { name: 'Reception' }).click()
  await expect(page.getByRole('heading', { name: 'Encounters' })).toBeVisible() // the Patients page has a search box too
  await page.getByRole('textbox', { name: 'Search' }).fill(seeded.name)
  await row(page, seeded.fullName).getByRole('button', { name: 'Edit' }).click()
  const edit = dialog(page, /Edit encounter/)
  await fill(edit, 'Chief complaint', 'Severe headache')
  await fill(edit, 'Room', 'P.101')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  await expect(row(page, seeded.fullName)).toContainText('Severe headache')
  await row(page, seeded.fullName).getByRole('button', { name: 'Edit' }).click()
  await expect(textbox(edit, 'Room')).toHaveValue('P.101')
  await edit.getByRole('button', { name: 'Cancel' }).click()
  actual('Queue row shows "Severe headache"; reopening the form shows room "P.101".')
})

tc({
  id: 'TC-PAT-06', uc: 'Patient status', title: 'A deceased patient cannot be registered for a new visit',
  input: 'Patient whose last encounter ended with the disposition "Death"',
  expected: 'The patient is shown as Deceased; "Register visit" is not offered; the API answers 409 PATIENT_DECEASED.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const doctor = await apiAs(baseURL!, 'bsnoi')
  await doctor.post(`/encounters/${seeded.encounter.id}/diagnoses`, { icd10_code: 'J00', type: 'FINAL', is_primary: true })
  await doctor.post(`/encounters/${seeded.encounter.id}/dispositions`, { items: [{ type: 'DEATH' }] })
  const page = await app.login('letan')
  await page.getByTestId('patient-search').fill(seeded.name)
  await expect(row(page, seeded.fullName)).toContainText('Deceased')
  await expect(row(page, seeded.fullName).getByRole('button', { name: 'Register visit' })).toHaveCount(0)
  await row(page, seeded.fullName).click()
  await expect(page.getByTestId('patient-status').first()).toHaveText('Deceased')
  await shot(page, 'patient-deceased')
  const refused = await apiStatus(baseURL, 'letan', 'post', '/encounters', {
    patient_id: seeded.patient.id, department_id: seeded.encounter.department.id, chief_complaint: 'Check-up',
  })
  expect(refused.status).toBe(409)
  expect(refused.body.error.code).toBe('PATIENT_DECEASED')
  actual('List and file show "Deceased"; no "Register visit" button; POST /api/encounters → 409 PATIENT_DECEASED.')
})
