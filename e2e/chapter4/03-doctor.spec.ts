/** Chapter 4 – examination, diagnoses, prescriptions, paraclinical orders and disposition (UC14–UC33, UC59–UC66). */
import {
  apiAs, apiStatus, choose, confirmModal, dayFromNow, dialog, expect, fill, row, shot, signIn, tc, textbox, typeDate,
  visit,
} from './support.ts'

const encounterUrl = (id: number) => `/encounters/${id}`
const LINE = { drug_code: 'D001', dosage: '1 tablet', quantity: 10, instructions: 'After meals' }

tc({
  id: 'TC-EXAM-01', uc: 'UC14, UC15', title: 'Start the examination and save the clinical findings',
  input: 'Press "Start exam"; symptoms "Headache for 2 days"; findings "Alert, normal contact"; treatment plan',
  expected: 'The status becomes "In Progress" with the doctor as attending doctor; the findings are saved ("Saved").',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'WAITING_EXAM')
  const doctor = await app.login('bsnoi')
  await shot(doctor, 'doctor-queue')
  await doctor.goto(encounterUrl(seeded.encounter.id))
  await expect(doctor.getByRole('button', { name: 'Add diagnosis' })).toHaveCount(0) // exam not started yet
  await doctor.getByRole('button', { name: 'Start exam' }).click()
  await expect(doctor.getByText('In Progress', { exact: true })).toBeVisible()
  await shot(doctor, 'encounter-overview')
  await doctor.getByRole('tab', { name: 'Examination' }).click()
  await fill(doctor, 'Symptoms / history', 'Headache for 2 days')
  await fill(doctor, 'Physical findings', 'Alert, normal contact')
  await fill(doctor, 'Treatment plan', 'Rest, drink plenty of water')
  await shot(doctor, 'examination')
  await doctor.getByRole('button', { name: 'Save' }).click()
  await expect(doctor.getByText('Saved')).toBeVisible()
  await doctor.reload()
  await doctor.getByRole('tab', { name: 'Examination' }).click()
  await expect(textbox(doctor, 'Physical findings')).toHaveValue('Alert, normal contact')
  actual('Status "In Progress"; after a reload the three examination fields still hold the saved text.')
})

tc({
  id: 'TC-EXAM-02', uc: 'UC15', title: 'Two users edit the same examination: the second save is refused (optimistic locking)',
  input: 'Window A and window B open the same examination; A saves first, then B saves its own text',
  expected: 'HTTP 409 STALE_VERSION; B sees "Someone else changed this data. Reload and try again" and A\'s text is not overwritten.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const a = await app.login('bsnoi')
  await a.goto(encounterUrl(seeded.encounter.id))
  await a.getByRole('tab', { name: 'Examination' }).click()
  const b = await app.page('bsnoi-second-window')
  await signIn(b, 'bsnoi')
  await b.goto(encounterUrl(seeded.encounter.id))
  await b.getByRole('tab', { name: 'Examination' }).click()
  await expect(textbox(b, 'Symptoms / history')).toHaveValue('')

  await fill(a, 'Symptoms / history', 'Written in window A')
  await a.getByRole('button', { name: 'Save' }).click()
  await expect(a.getByText('Saved')).toBeVisible()

  app.expectError('409 STALE_VERSION')
  await fill(b, 'Symptoms / history', 'Written in window B')
  await b.getByRole('button', { name: 'Save' }).click()
  await expect(b.getByText('Someone else changed this data. Reload and try again')).toBeVisible()
  await shot(b, 'conflict')
  await expect(textbox(b, 'Symptoms / history')).toHaveValue('Written in window A') // reloaded from the server
  actual('Window B shows "Someone else changed this data. Reload and try again" and reloads window A\'s text.')
})

tc({
  id: 'TC-DX-01', uc: 'UC16, UC17, UC18', title: 'Add diagnoses with the ICD-10 catalog and switch the primary diagnosis',
  input: 'Add J00 (first one becomes primary), then I10 as primary; search "hypertension"; add a note to J00',
  expected: 'Only one primary diagnosis exists at any time (marked with a star); the search narrows the list; the note is saved.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const doctor = await app.login('bsnoi')
  await doctor.goto(encounterUrl(seeded.encounter.id))
  await doctor.getByRole('tab', { name: 'Diagnoses' }).click()
  const add = async (code: string, primary?: boolean) => {
    await doctor.getByRole('button', { name: 'Add diagnosis' }).click()
    const form = dialog(doctor, 'Add diagnosis')
    await choose(doctor, textbox(form, 'ICD-10 code'), new RegExp(`^${code} `), code)
    if (primary !== undefined) await form.getByRole('checkbox', { name: 'Primary diagnosis' }).setChecked(primary)
    if (code === 'J00') await shot(doctor, 'diagnosis-form')
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(form).toBeHidden()
  }
  await add('J00')
  await add('I10', true)
  const star = (code: string) => row(doctor, code).locator('svg')
  await expect(star('I10')).toHaveCount(1)
  await expect(star('J00')).toHaveCount(0)
  await row(doctor, 'J00').getByRole('button', { name: 'Edit' }).click()
  const edit = dialog(doctor, 'Edit')
  await fill(edit, 'Note', 'Watch for 3 more days')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  await expect(row(doctor, 'J00')).toContainText('Watch for 3 more days')
  const find = doctor.getByPlaceholder('Filter by code or disease name')
  await find.fill('hypertension')
  await expect(doctor.locator('tbody tr')).toHaveCount(1)
  await expect(doctor.locator('tbody tr')).toContainText('I10')
  await find.fill('')
  await expect(doctor.locator('tbody tr')).toHaveCount(2)
  await shot(doctor, 'diagnoses')
  actual('Star shown only next to I10 after it was made primary; filter "hypertension" lists one row; J00 row shows the note.')
})

tc({
  id: 'TC-RX-01', uc: 'UC25, UC27', title: 'Prescribe drugs (drug, dose, quantity, usage instructions)',
  input: 'Amlodipin, dose "1 tablet", quantity 30, usage "Take in the morning"; optional days 30; a second drug Paracetamol',
  expected: 'The prescription is saved with status "Ordered" and lists both lines with their usage instructions; no diagnosis has to be chosen.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const doctor = await app.login('bsnoi')
  await doctor.goto(encounterUrl(seeded.encounter.id))
  await doctor.getByRole('tab', { name: 'Prescriptions' }).click()
  await doctor.getByRole('button', { name: 'Prescribe' }).click()
  const rx = dialog(doctor, 'Prescriptions')
  await choose(doctor, textbox(rx, 'Drug'), /Amlodipin/, 'amlo')
  await fill(rx, 'Quantity', '30')
  await fill(rx, 'Usage instructions', 'Take in the morning')
  await fill(rx, 'Days (optional)', '30')
  await rx.getByRole('button', { name: 'Add drug' }).click()
  await choose(doctor, textbox(rx, 'Drug').nth(1), /Paracetamol 500mg/, 'para')
  await textbox(rx, 'Usage instructions').nth(1).fill('Take when fever is above 38.5 °C')
  await shot(doctor, 'prescription-form')
  await rx.getByRole('button', { name: 'Save' }).click()
  await expect(rx).toBeHidden()
  const card = doctor.getByTestId('rx-ORDERED')
  await expect(card).toHaveCount(1)
  await expect(card).toContainText('Amlodipin')
  await expect(card).toContainText('Take in the morning')
  await expect(card).toContainText('Paracetamol')
  await shot(doctor, 'prescription-list')
  actual('One card with status "Ordered" and two lines, each with its usage instructions.')
})

tc({
  id: 'TC-RX-02', uc: 'UC25', title: 'A prescription line needs a drug and usage instructions',
  input: 'Save the prescription form without a drug and without usage instructions',
  expected: 'Two "Required" messages are displayed; the quantity field never keeps a value below 1; nothing is saved.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const doctor = await app.login('bsnoi')
  await doctor.goto(encounterUrl(seeded.encounter.id))
  await doctor.getByRole('tab', { name: 'Prescriptions' }).click()
  await doctor.getByRole('button', { name: 'Prescribe' }).click()
  const rx = dialog(doctor, 'Prescriptions')
  await fill(rx, 'Quantity', '0')
  await rx.getByRole('button', { name: 'Save' }).click()
  await expect(rx.getByText('Required')).toHaveCount(2)
  await expect(textbox(rx, 'Quantity')).toHaveValue('1')
  await shot(doctor, 'prescription-errors')
  await rx.getByRole('button', { name: 'Cancel' }).click()
  await expect(doctor.getByTestId('rx-ORDERED')).toHaveCount(0)
  actual('Two "Required" messages (drug, usage instructions); quantity 0 is corrected to 1; no prescription card exists.')
})

tc({
  id: 'TC-RX-03', uc: 'Prescription state diagram', title: 'Cancel a prescription: Ordered → Cancelled, then it can no longer be changed',
  input: 'Press "Cancel" on an ordered prescription and confirm; then try to edit it through the API',
  expected: 'The card shows "Cancelled" without Edit/Cancel buttons; PUT answers 409 PRESCRIPTION_CANCELLED; cancelling again answers 409.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const api = await apiAs(baseURL!, 'bsnoi')
  const rx = await api.post(`${encounterUrl(seeded.encounter.id)}/prescriptions`, { items: [LINE] })
  const doctor = await app.login('bsnoi')
  await doctor.goto(encounterUrl(seeded.encounter.id))
  await doctor.getByRole('tab', { name: 'Prescriptions' }).click()
  await doctor.getByTestId('rx-ORDERED').getByRole('button', { name: 'Cancel' }).click()
  await shot(doctor, 'prescription-cancel-confirm')
  await confirmModal(doctor, 'Cancel this prescription?')
  const card = doctor.getByTestId('rx-CANCELLED')
  await expect(card).toContainText('Cancelled')
  await expect(card.getByRole('button')).toHaveCount(0)
  await shot(doctor, 'prescription-cancelled')
  const edit = await apiStatus(baseURL!, 'bsnoi', 'put', `/prescriptions/${rx.id}`, { items: [LINE], version: rx.version + 1 })
  expect(edit.status).toBe(409)
  expect(edit.body.error.code).toBe('PRESCRIPTION_CANCELLED')
  const again = await apiStatus(baseURL!, 'bsnoi', 'post', `/prescriptions/${rx.id}/cancel`)
  expect(again.status).toBe(409)
  actual('Card marked "Cancelled" with no buttons; PUT → 409 PRESCRIPTION_CANCELLED; second cancel → 409.')
})

tc({
  id: 'TC-ORD-01', uc: 'UC31, UC32', title: 'Order laboratory tests; the encounter waits for the results',
  input: 'Services XN002 and XN009 chosen from the service catalog',
  expected: 'Two orders with status "Ordered"; the encounter status becomes "Waiting for Test Results".',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const doctor = await app.login('bsnoi')
  await doctor.goto(encounterUrl(seeded.encounter.id))
  await doctor.getByRole('tab', { name: 'Paraclinical orders' }).click()
  await doctor.getByRole('button', { name: 'Order', exact: true }).click()
  const order = dialog(doctor, 'Paraclinical orders')
  await expect(order.getByRole('button', { name: 'Order (0)' })).toBeDisabled()
  await choose(doctor, textbox(order, 'Services'), /^XN002 /, 'XN002')
  await choose(doctor, textbox(order, 'Services'), /^XN009 /, 'XN009')
  await doctor.keyboard.press('Tab')
  await shot(doctor, 'order-form')
  await order.getByRole('button', { name: 'Order (2)' }).click()
  await expect(order).toBeHidden()
  await expect(doctor.locator('tbody tr')).toHaveCount(2)
  await expect(doctor.getByText('Waiting for Test Results')).toBeVisible()
  await shot(doctor, 'orders')
  actual('Two rows with status "Ordered"; encounter badge "Waiting for Test Results".')
})

tc({
  id: 'TC-ORD-02', uc: 'UC33, Order state diagram', title: 'Update an order while it is Ordered, then cancel it',
  input: 'Change the service of an ordered test and add a clinical note; then cancel both orders',
  expected: 'The change is saved while the status is Ordered; both orders become "Cancelled" and the encounter returns to "Test Results Under Review".',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const api = await apiAs(baseURL!, 'bsnoi')
  await api.post(`${encounterUrl(seeded.encounter.id)}/orders`, { service_codes: ['XN002', 'XN009'] })
  const doctor = await app.login('bsnoi')
  await doctor.goto(encounterUrl(seeded.encounter.id))
  await doctor.getByRole('tab', { name: 'Paraclinical orders' }).click()
  await doctor.locator('tbody tr').first().getByRole('button', { name: 'Edit' }).click()
  const edit = dialog(doctor, 'Edit order')
  await choose(doctor, textbox(edit, 'Service'), /^XN001 /, 'XN001')
  await fill(edit, 'Clinical note', 'Fasting for 8 hours')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  const waiting = () => doctor.getByRole('row').filter({ has: doctor.getByText('Ordered', { exact: true }) })
  await expect(row(doctor, 'Fasting for 8 hours').getByText('Ordered', { exact: true })).toBeVisible()
  for (let left = 2; left > 0; left--) {
    await waiting().first().getByRole('button', { name: 'Cancel' }).click()
    await confirmModal(doctor, 'Cancel this order?')
    await expect(waiting()).toHaveCount(left - 1)
  }
  await expect(row(doctor, 'Cancelled')).toHaveCount(2)
  await expect(doctor.getByText('Test Results Under Review', { exact: true })).toBeVisible()
  actual('Order edited (note shown); both orders "Cancelled"; encounter status "Test Results Under Review".')
})

tc({
  id: 'TC-DISP-01', uc: 'UC66', title: 'Disposition is refused while the diagnosis, the orders or the prescription are missing',
  input: 'Confirm "Admission" without a final diagnosis; with an open order; confirm "Discharge with prescription" without prescription',
  expected: 'HTTP 409 FINAL_DIAGNOSIS_REQUIRED, OPEN_ORDERS and PRESCRIPTION_REQUIRED with readable messages; nothing is stored.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const api = await apiAs(baseURL!, 'bsnoi')
  const url = encounterUrl(seeded.encounter.id)
  const doctor = await app.login('bsnoi')
  await doctor.goto(url)
  await doctor.getByRole('tab', { name: 'Disposition' }).click()
  const box = (name: string) => doctor.getByRole('checkbox', { name })
  const confirm = doctor.getByRole('button', { name: 'Confirm disposition and close encounter' })
  const submit = async () => {
    await confirm.click()
    await confirmModal(doctor, 'Confirm disposition and close encounter')
  }
  await expect(confirm).toBeDisabled()
  await box('Admission').check()
  app.expectError('409 FINAL_DIAGNOSIS_REQUIRED')
  await submit()
  await expect(doctor.getByText('A final primary ICD-10 diagnosis is required')).toBeVisible()
  await shot(doctor, 'disposition-error')

  await api.post(`${url}/diagnoses`, { icd10_code: 'J00', type: 'FINAL', is_primary: true })
  const [order] = await api.post(`${url}/orders`, { service_codes: ['XN002'] })
  app.expectError('409 OPEN_ORDERS')
  await submit()
  await expect(doctor.getByText('Some paraclinical orders are still open')).toBeVisible()
  await api.post(`/orders/${order.id}/cancel`)

  app.expectError('409 PRESCRIPTION_REQUIRED')
  await box('Admission').uncheck()
  await box('Discharge with prescription').check()
  await submit()
  await expect(doctor.getByText('Issue a prescription before discharging with prescription')).toBeVisible()
  actual('The three readable messages were displayed in turn; the encounter is still open.')
})

tc({
  id: 'TC-DISP-02', uc: 'UC65, UC66', title: 'Confirm several dispositions: the record is closed and locked',
  input: 'Transfer to "Khoa Tim mạch" and follow-up appointment in 14 days with a note',
  expected: 'Both dispositions are stored; status "Completed"; the record is locked for other roles and other doctors; the attending doctor can still correct it.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const api = await apiAs(baseURL!, 'bsnoi')
  const url = encounterUrl(seeded.encounter.id)
  await api.post(`${url}/diagnoses`, { icd10_code: 'J00', type: 'FINAL', is_primary: true })
  const doctor = await app.login('bsnoi')
  await doctor.goto(url)
  await doctor.getByRole('tab', { name: 'Disposition' }).click()
  const box = (name: string) => doctor.getByRole('checkbox', { name })
  await box('Transfer').check()
  await choose(doctor, textbox(doctor, 'Transfer to department'), 'Khoa Tim mạch')
  await box('Follow-up appointment').check()
  await typeDate(doctor, 'Follow-up date', dayFromNow(14))
  await fill(doctor, 'Note', 'Cardiology referral')
  await shot(doctor, 'disposition-form')
  await doctor.getByRole('button', { name: 'Confirm disposition and close encounter' }).click()
  await shot(doctor, 'disposition-confirm')
  await confirmModal(doctor, 'Confirm disposition and close encounter')
  await expect(doctor.getByText(/This record is completed and locked/)).toBeVisible()
  await expect(row(doctor, 'Transfer')).toContainText('Khoa Tim mạch')
  await expect(row(doctor, 'Follow-up appointment')).toContainText(dayFromNow(14))
  await shot(doctor, 'disposition-done')

  const cardio = await app.login('bstim')
  await cardio.goto(url)
  await cardio.getByRole('tab', { name: 'Examination' }).click()
  await expect(textbox(cardio, 'Treatment plan')).not.toBeEditable()
  await expect(cardio.getByRole('button', { name: 'Save' })).toHaveCount(0)
  const nurse = await app.login('dieuduong')
  await nurse.goto(url)
  await expect(nurse.getByRole('button', { name: 'Record vitals' })).toHaveCount(0)
  actual('Status "Completed"; both dispositions listed; another doctor and the nurse have no editing controls.')
})

tc({
  id: 'TC-DISP-03', uc: 'UC66, Patient state diagram', title: 'Disposition "Death" changes the patient status to Deceased',
  input: 'Confirm the disposition "Death" for a patient with a final diagnosis',
  expected: 'The patient file shows the status "Deceased"; "Death" cannot be combined with another disposition.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const api = await apiAs(baseURL!, 'bsnoi')
  const url = encounterUrl(seeded.encounter.id)
  await api.post(`${url}/diagnoses`, { icd10_code: 'J00', type: 'FINAL', is_primary: true })
  const doctor = await app.login('bsnoi')
  await doctor.goto(url)
  await doctor.getByRole('tab', { name: 'Disposition' }).click()
  await doctor.getByRole('checkbox', { name: 'Admission' }).check()
  await doctor.getByRole('checkbox', { name: 'Death' }).check()
  await expect(doctor.getByRole('checkbox', { name: 'Admission' })).not.toBeChecked()
  await doctor.getByRole('button', { name: 'Confirm disposition and close encounter' }).click()
  await confirmModal(doctor, 'Confirm disposition and close encounter')
  await expect(doctor.getByText(/This record is completed and locked/)).toBeVisible()
  await doctor.getByRole('link', { name: /^BN\d+/ }).click()
  await expect(doctor.getByTestId('patient-status').first()).toHaveText('Deceased')
  actual('"Admission" is unchecked when "Death" is chosen; the patient file shows the badge "Deceased".')
})

tc({
  id: 'TC-REC-01', uc: 'UC59–UC63', title: 'Overall medical record and patient statistics with SpO2 chart',
  input: 'Open the patient file of a patient with a completed encounter, a lab order, a prescription and five vital-sign measurements incl. SpO2 over four weeks',
  expected: 'The record lists diagnoses, vitals, prescription and orders; the statistics tab shows the counters (1 encounter, 1 order, 1 prescription) and the line charts of the five measurements including SpO2.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await visit(baseURL!, 'WAITING_EXAM')
  const nurse = await apiAs(baseURL!, 'dieuduong')
  const [vitals] = await nurse.get(`${encounterUrl(seeded.encounter.id)}/vitals`)
  await nurse.put(`/vitals/${vitals.id}`, { pulse: 80, systolic_bp: 120, diastolic_bp: 80, temperature: 37, respiratory_rate: 18,
    height_cm: 170, weight_kg: 65, spo2: 96, version: vitals.version })
  // earlier measurements of the same patient, so that the statistics tab has a trend to draw
  const history = [[-28, 132, 86, 88, 37.4, 94], [-21, 128, 84, 84, 37.1, 95], [-14, 126, 82, 82, 36.9, 96], [-7, 122, 80, 78, 36.8, 97]]
  for (const [days, sys, dia, pulse, temp, spo2] of history) {
    await nurse.post(`${encounterUrl(seeded.encounter.id)}/vitals`, { pulse, systolic_bp: sys, diastolic_bp: dia, temperature: temp,
      respiratory_rate: 18, height_cm: 170, weight_kg: 65 + days / 14, spo2, measured_at: new Date(Date.now() + days * 86_400_000).toISOString() })
  }
  const api = await apiAs(baseURL!, 'bsnoi')
  const url = encounterUrl(seeded.encounter.id)
  await api.post(`${url}/start`)
  await api.post(`${url}/diagnoses`, { icd10_code: 'J00', type: 'FINAL', is_primary: true })
  await api.post(`${url}/prescriptions`, { items: [LINE] })
  const [order] = await api.post(`${url}/orders`, { service_codes: ['XN002'] })
  await api.post(`/orders/${order.id}/cancel`)
  await api.post(`${url}/dispositions`, { items: [{ type: 'DISCHARGED_WITH_RX' }] })

  const doctor = await app.login('bsnoi')
  await doctor.goto(`/patients/${seeded.patient.id}`)
  await expect(doctor.getByText(/J00 –/).first()).toBeVisible()
  await shot(doctor, 'medical-record')
  await doctor.getByRole('tab', { name: 'Medication history' }).click()
  await expect(doctor.getByTestId('rx-ORDERED')).toHaveCount(1)
  await shot(doctor, 'medication-history')
  await doctor.getByRole('tab', { name: 'Statistics' }).click()
  const stat = (label: string) => doctor.getByText(label, { exact: true }).locator('xpath=following-sibling::*[1]')
  await expect(stat('Encounters')).toHaveText('1')
  await expect(stat('Paraclinical orders')).toHaveText('1')
  await expect(stat('Prescriptions')).toHaveText('1')
  await expect(doctor.locator('.recharts-surface')).toHaveCount(3)
  await expect(doctor.getByText('SpO2 (%)').first()).toBeVisible()
  await expect(doctor.locator('.recharts-line-dot')).toHaveCount(30) // 5 measurements x 6 plotted series
  await shot(doctor, 'statistics', true)
  actual('Counters 1 / 1 / 1; three line charts with five points each (blood pressure and pulse, temperature and BMI, SpO2).')
})
