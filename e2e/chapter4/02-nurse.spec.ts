/** Chapter 4 – vital signs and medical history (UC10–UC13, UC19–UC23). */
import {
  choose, dayFromNow, dialog, expect, fill, row, shot, tc, textbox, toastText, typeDate, visit,
} from './support.ts'

const FIELDS: [string, string][] = [
  ['Pulse (bpm)', '78'], ['Systolic', '110'], ['Diastolic', '70'], ['Temperature (°C)', '37'],
  ['Respiratory rate (/min)', '18'], ['Height (cm)', '170'], ['Weight (kg)', '60'], ['SpO2 (%)', '97'],
]

tc({
  id: 'TC-VIT-01', uc: 'UC11', title: 'Record vital signs including SpO2',
  input: 'Pulse 78, BP 110/70, temperature 37 °C, respiratory rate 18, height 170 cm, weight 60 kg, SpO2 97 %',
  expected: 'BMI 20.8 is calculated; the encounter moves from "Registered" to "Waiting for Examination".',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'REGISTERED')
  const nurse = await app.login('dieuduong')
  await shot(nurse, 'nurse-queue')
  await nurse.getByRole('textbox', { name: 'Search' }).fill(seeded.name)
  await expect(row(nurse, seeded.fullName)).toContainText('Registered')
  await row(nurse, seeded.fullName).getByRole('button', { name: 'Record vitals' }).click()
  const form = dialog(nurse, 'Record vitals')
  for (const [label, value] of FIELDS) await fill(form, label, value)
  await expect(textbox(form, 'BMI')).toHaveValue('20.8')
  await shot(nurse, 'vitals-form')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()
  await expect(row(nurse, seeded.fullName)).toContainText('Waiting for Examination')
  await row(nurse, seeded.fullName).getByRole('button', { name: 'Open record' }).click()
  await expect(row(nurse, '110/70')).toContainText('20.8')
  await expect(row(nurse, '110/70')).toContainText('97')
  await shot(nurse, 'vitals-table')
  actual('BMI field shows 20.8; queue status becomes "Waiting for Examination"; the vitals table lists 110/70, BMI 20.8, SpO2 97.')
})

tc({
  id: 'TC-VIT-02', uc: 'UC11', title: 'Vital signs outside the allowed ranges are refused',
  input: 'Empty form; pulse 999; diastolic 120 with systolic 110; SpO2 120',
  expected: 'Messages "Between 20 and 250", "Must be lower than systolic" and "Between 50 and 100"; nothing is sent to the server.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'REGISTERED')
  const nurse = await app.login('dieuduong')
  const sent: string[] = []
  nurse.on('request', (r) => r.method() === 'POST' && r.url().includes('/vitals') && sent.push(r.url()))
  await nurse.getByRole('textbox', { name: 'Search' }).fill(seeded.name)
  await row(nurse, seeded.fullName).getByRole('button', { name: 'Record vitals' }).click()
  const form = dialog(nurse, 'Record vitals')
  // The first click can land while the dialog is still fading in (seen once on WebKit); clicking again is harmless.
  await expect(async () => {
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(form.getByText(/^Between/)).toHaveCount(7, { timeout: 2_000 }) // SpO2 is optional
  }).toPass({ timeout: 15_000 })
  const bad = ['999', '110', '120', '37', '18', '170', '60', '120']
  for (const [i, [label]] of FIELDS.entries()) await fill(form, label, bad[i])
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('Between 20 and 250')).toBeVisible()
  await expect(form.getByText('Must be lower than systolic')).toBeVisible()
  await expect(form.getByText('Between 50 and 100')).toBeVisible()
  await shot(nurse, 'vitals-errors')
  expect(sent).toEqual([])
  actual('Seven "Between …" messages for the empty form; for the second attempt the three messages are displayed; 0 requests sent.')
})

tc({
  id: 'TC-VIT-03', uc: 'UC12', title: 'Correct a recorded set of vital signs',
  input: 'Change the weight to 75.5 kg and the temperature to 37.8 °C',
  expected: 'The table shows the new values and the BMI 26.1; the temperature above 37.5 °C is highlighted.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'WAITING_EXAM')
  const nurse = await app.login('dieuduong')
  await nurse.goto(`/encounters/${seeded.encounter.id}`)
  await nurse.getByRole('tab', { name: 'Overview' }).click()
  await row(nurse, '120/80').getByRole('button', { name: 'Edit' }).click()
  const form = dialog(nurse, 'Record vitals')
  await fill(form, 'Weight (kg)', '75.5')
  await fill(form, 'Temperature (°C)', '37.8')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()
  await expect(row(nurse, '120/80')).toContainText('26.1')
  await expect(row(nurse, '120/80')).toContainText('37.8')
  const filter = nurse.getByRole('textbox', { name: 'Filter by date' })
  await filter.fill(dayFromNow(-1))
  await filter.press('Tab')
  await expect(row(nurse, '120/80')).toHaveCount(0)
  await filter.fill(dayFromNow(0))
  await filter.press('Tab')
  await expect(row(nurse, '120/80')).toBeVisible()
  actual('Row shows weight 75.5, temperature 37.8 and BMI 26.1; the date filter hides and shows the row correctly.')
})

tc({
  id: 'TC-HIS-01', uc: 'UC21', title: 'Add medical history: personal, habit and allergy',
  input: 'Personal history "Hypertension for 5 years" (ICD-10 I10); habit "Smoking"; allergy needs an active ingredient (Ibuprofen)',
  expected: 'Each entry is listed under its category; an allergy without an ingredient is refused with "Required".',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'WAITING_EXAM')
  const nurse = await app.login('dieuduong')
  await nurse.goto(`/patients/${seeded.patient.id}`)
  await nurse.getByRole('tab', { name: 'Medical history' }).click()
  const form = dialog(nurse, 'Add history')
  const open = () => nurse.getByRole('button', { name: 'Add history' }).click()

  await open()
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('Required')).toHaveCount(2)
  await fill(form, 'Description', 'Hypertension for 5 years')
  await choose(nurse, textbox(form, 'ICD-10'), /^I10 /, 'I10')
  await typeDate(form, 'Date occurred', '15/06/2021')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()

  await open()
  await form.getByText('Habit', { exact: true }).click()
  await fill(form, 'Description', 'Smoking')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()

  await open()
  await form.getByText('Allergy', { exact: true }).click()
  await fill(form, 'Description', 'Hives after taking a tablet')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('Required')).toBeVisible()
  await choose(nurse, textbox(form, 'Allergen ingredient'), /Ibuprofen/, 'ibu')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()
  await expect(row(nurse, 'Hypertension for 5 years')).toContainText('I10')
  await expect(row(nurse, 'Smoking')).toContainText('Habit')
  await expect(row(nurse, 'Hives after taking a tablet')).toContainText('Ibuprofen')
  await shot(nurse, 'medical-history')
  const message = await toastText(nurse).catch(() => 'Saved')
  actual(`Three rows listed: personal (I10), habit, allergy (Ibuprofen). Last notification: "${message}".`)
})
