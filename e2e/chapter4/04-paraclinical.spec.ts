/** Chapter 4 – paraclinical worklist, laboratory and imaging results (UC30–UC44) and the order state diagram. */
import {
  apiAs, apiStatus, confirmModal, dayFromNow, dialog, expect, fill, png, row, shot, tc, textbox, visit,
} from './support.ts'

async function ordered(baseURL: string, codes: string[]) {
  const seeded = await visit(baseURL, 'IN_PROGRESS')
  const api = await apiAs(baseURL, 'bsnoi')
  const orders = await api.post(`/encounters/${seeded.encounter.id}/orders`, { service_codes: codes })
  return { ...seeded, orders, api }
}

tc({
  id: 'TC-LAB-01', uc: 'UC36, UC37', title: 'The worklist shows only the unit\'s own orders; receiving an order opens the result page',
  input: 'Orders XN002 (laboratory) and HA001 (imaging) for one patient; laboratory staff searches the patient and presses "Receive"',
  expected: 'Only the laboratory order is listed ("Ordered"); after "Receive" the result entry page opens with the Glucose parameter.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await ordered(baseURL!, ['XN002', 'HA001'])
  const lab = await app.login('ktvxn')
  await lab.getByRole('textbox', { name: 'Search' }).fill(seeded.name)
  await expect(lab.locator('tbody tr')).toHaveCount(1)
  await expect(lab.locator('tbody tr')).toContainText('Ordered')
  await shot(lab, 'worklist')
  const date = lab.getByRole('textbox', { name: 'Date', exact: true })
  await date.fill(dayFromNow(-1))
  await date.press('Tab')
  await expect(lab.getByText('No data yet')).toBeVisible()
  await date.fill(dayFromNow(0))
  await date.press('Tab')
  await lab.locator('tbody tr').getByRole('button', { name: 'Receive' }).click()
  await expect(lab.getByTestId('lab-value-GLU')).toBeVisible()
  await expect(lab.getByRole('button', { name: 'Submit result' })).toBeDisabled()
  await shot(lab, 'lab-result-empty')
  actual('One row (the X-ray is hidden); status "Ordered"; after "Receive" the result page shows the Glucose input and a disabled "Submit result" button.')
})

tc({
  id: 'TC-LAB-02', uc: 'UC42, UC43, UC46', title: 'Enter laboratory values: flags are calculated and a draft moves the order to In progress',
  input: 'Glucose 5.1 (reference range 3.9–6.4), then 11.3; the same parameter twice; "Save draft"',
  expected: 'Flag "Normal" for 5.1 and "High" for 11.3; a duplicate parameter is refused (422 DUPLICATE_TEST_PARAMETER); the draft sets the order to "In progress".',
}, async ({ app, baseURL, actual }) => {
  const seeded = await ordered(baseURL!, ['XN002'])
  const lab = await app.login('ktvxn')
  await lab.getByRole('textbox', { name: 'Search' }).fill(seeded.name)
  await row(lab, seeded.fullName).getByRole('button', { name: 'Receive' }).click()
  const value = (code: string) => lab.getByTestId(`lab-value-${code}`)
  const line = (code: string) => lab.getByRole('row').filter({ has: value(code) })
  await value('GLU').fill('5.1')
  await expect(line('GLU')).toContainText('Normal')
  await value('GLU').fill('11.3')
  await expect(line('GLU')).toContainText('High')
  await shot(lab, 'lab-result-flags')

  app.expectError('422 DUPLICATE_TEST_PARAMETER')
  await lab.getByRole('button', { name: 'Add parameter' }).click()
  const extra = lab.locator('tbody tr').last()
  await extra.getByRole('combobox').click()
  await lab.getByRole('option', { name: /glucose/i }).first().click()
  await extra.getByTestId(/^lab-value-/).fill('6')
  await lab.getByRole('button', { name: 'Save draft' }).click()
  await expect(lab.getByText('Each test parameter can appear once')).toBeVisible()
  await extra.getByRole('button', { name: /^Delete/ }).click()
  await lab.getByRole('button', { name: 'Save draft' }).click()
  await expect(lab.getByText('In progress', { exact: true })).toBeVisible()
  actual('Flags "Normal" then "High"; "Each test parameter can appear once" for the duplicate; status "In progress" after the draft.')
})

tc({
  id: 'TC-ORD-03', uc: 'Order state diagram', title: 'A received order can be cancelled but not edited; an order in progress can no longer be cancelled',
  input: 'Doctor looks at an order after the staff received it, and after the staff saved a draft',
  expected: 'Received: "Edit" is hidden, "Cancel" is offered. In progress: neither is offered and the draft result is invisible to the doctor.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await ordered(baseURL!, ['XN002'])
  const labApi = await apiAs(baseURL!, 'ktvxn')
  const [order] = seeded.orders
  const doctor = await app.login('bsnoi')
  await doctor.goto(`/encounters/${seeded.encounter.id}`)
  await doctor.getByRole('tab', { name: 'Paraclinical orders' }).click()
  await expect(doctor.getByRole('button', { name: 'Edit' })).toBeVisible()

  await labApi.post(`/orders/${order.id}/receive`)
  await doctor.reload()
  await doctor.getByRole('tab', { name: 'Paraclinical orders' }).click()
  await expect(doctor.locator('tbody tr')).toContainText('Received')
  await expect(doctor.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await expect(doctor.getByRole('button', { name: 'Cancel' })).toBeVisible()
  await shot(doctor, 'order-received')

  await labApi.put(`/orders/${order.id}/lab-result`, { items: [{ loinc_internal_code: 'GLU', value: 5 }] })
  await doctor.reload()
  await doctor.getByRole('tab', { name: 'Paraclinical orders' }).click()
  await expect(doctor.locator('tbody tr')).toContainText('In progress')
  await expect(doctor.getByRole('button', { name: 'Cancel' })).toHaveCount(0)
  await expect(doctor.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await doctor.getByRole('button', { name: 'View result' }).click()
  await expect(doctor.getByRole('dialog').getByText('No result yet')).toBeVisible()
  const refused = await apiStatus(baseURL!, 'bsnoi', 'post', `/orders/${order.id}/cancel`)
  expect(refused.status).toBe(409)
  expect(refused.body.error.code).toBe('ORDER_NOT_CANCELLABLE')
  actual('Received: only "Cancel"; In progress: no buttons, draft hidden ("No result yet"); API cancel → 409 ORDER_NOT_CANCELLABLE.')
})

tc({
  id: 'TC-LAB-03', uc: 'UC42, UC44, UC34', title: 'Submit the laboratory result, the doctor reads it, the staff corrects it',
  input: 'Submit Glucose 5.1 with a comment; the doctor opens "View result"; the staff corrects the value to 11.3',
  expected: 'Order status "Completed"; the doctor sees the value and its flag; after the correction the doctor sees 11.3 "High" and the status stays "Completed".',
}, async ({ app, baseURL, actual }) => {
  const seeded = await ordered(baseURL!, ['XN002'])
  const lab = await app.login('ktvxn')
  await lab.getByRole('textbox', { name: 'Search' }).fill(seeded.name)
  await row(lab, seeded.fullName).getByRole('button', { name: 'Receive' }).click()
  const value = (code: string) => lab.getByTestId(`lab-value-${code}`)
  await value('GLU').fill('5.1')
  await fill(lab, 'Comment', 'Glucose within the normal range')
  await lab.getByRole('button', { name: 'Submit result' }).click()
  await confirmModal(lab, 'Submit result')
  await expect(lab).toHaveURL(/\/worklist$/)
  await lab.getByRole('textbox', { name: 'Search' }).fill(seeded.name)
  await lab.getByText('Completed', { exact: true }).click()
  await expect(row(lab, seeded.fullName)).toContainText('Completed')
  await shot(lab, 'worklist-completed')

  const doctor = await app.login('bsnoi')
  await doctor.goto(`/encounters/${seeded.encounter.id}`)
  await doctor.getByRole('tab', { name: 'Paraclinical orders' }).click()
  await doctor.getByRole('button', { name: 'View result' }).click()
  const dlg = doctor.getByRole('dialog')
  await expect(dlg).toContainText('5.1')
  await expect(dlg).toContainText('Normal')
  await expect(dlg).toContainText('Glucose within the normal range')
  await shot(doctor, 'lab-result-doctor')
  await doctor.keyboard.press('Escape')

  await row(lab, seeded.fullName).getByRole('button', { name: 'View result' }).click()
  await lab.getByRole('button', { name: 'Edit result' }).click()
  await value('GLU').fill('11.3')
  await lab.getByRole('button', { name: 'Save changes' }).click()
  await expect(lab.getByRole('button', { name: 'Edit result' })).toBeVisible()
  await doctor.getByRole('button', { name: 'View result' }).click()
  await expect(doctor.getByRole('dialog')).toContainText('11.3')
  await expect(doctor.getByRole('dialog')).toContainText('High')
  actual('Doctor sees 5.1 "Normal" with the comment; after the correction 11.3 "High"; the order stays "Completed".')
})

tc({
  id: 'TC-IMG-01', uc: 'UC38, UC39', title: 'Upload imaging images, write the conclusion and submit',
  input: 'Two PNG images and one PDF; conclusion "Heart size is normal."; the first attempt has a conclusion but no image',
  expected: '"Submit result" stays disabled until an image and a conclusion exist; after submission the order is "Completed" and the doctor sees the images and the conclusion.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await ordered(baseURL!, ['HA001'])
  const imaging = await app.login('ktvcdha')
  await row(imaging, seeded.fullName).getByRole('button', { name: 'Receive' }).click()
  const files = imaging.locator('input[type=file]')
  const submit = imaging.getByRole('button', { name: 'Submit result' })
  const picture = (name: string) => imaging.getByRole('img', { name })
  await fill(imaging, 'Description and conclusion', 'Heart size is normal.')
  await expect(submit).toBeDisabled()
  await files.setInputFiles([
    { name: 'frontal.png', mimeType: 'image/png', buffer: png() },
    { name: 'lateral.png', mimeType: 'image/png', buffer: png(120, 160) },
  ])
  await expect(picture('frontal.png')).toBeVisible()
  await expect(picture('lateral.png')).toBeVisible()
  await files.setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') })
  await expect(imaging.getByRole('link', { name: 'report.pdf' })).toBeVisible()
  await expect(submit).toBeEnabled()
  await expect(imaging.locator('.mantine-Notification-root')).toHaveCount(0) // let the "Saved" notices fade, they cover the title
  await shot(imaging, 'imaging-result')
  await submit.click()
  await confirmModal(imaging, 'Submit result')
  await expect(imaging).toHaveURL(/\/worklist$/)

  const doctor = await app.login('bsnoi')
  await doctor.goto(`/encounters/${seeded.encounter.id}`)
  await doctor.getByRole('tab', { name: 'Paraclinical orders' }).click()
  await expect(doctor.locator('tbody tr')).toContainText('Completed')
  await doctor.getByRole('button', { name: 'View result' }).click()
  const dlg = doctor.getByRole('dialog')
  await expect(dlg.getByText('Heart size is normal.')).toBeVisible()
  await expect.poll(() => dlg.getByRole('img', { name: 'frontal.png' }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(160)
  await shot(doctor, 'imaging-result-doctor')
  actual('Submit disabled without images; enabled with images; doctor sees the conclusion and the 160 px wide image; order "Completed".')
})

tc({
  id: 'TC-IMG-02', uc: 'UC39', title: 'Reject unsupported and oversized files',
  input: 'A .txt file; a PNG of 11 MB',
  expected: '422 UNSUPPORTED_FILE "Only JPG, PNG or PDF files are accepted" and 422 FILE_TOO_LARGE "The file exceeds 10MB"; nothing is stored.',
}, async ({ app, baseURL, actual }) => {
  const seeded = await ordered(baseURL!, ['HA001'])
  const imaging = await app.login('ktvcdha')
  await row(imaging, seeded.fullName).getByRole('button', { name: 'Receive' }).click()
  const files = imaging.locator('input[type=file]')
  app.expectError('422 UNSUPPORTED_FILE', '422 FILE_TOO_LARGE')
  await files.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') })
  await expect(imaging.getByText('Only JPG, PNG or PDF files are accepted')).toBeVisible()
  await files.setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(11 * 1024 * 1024) })
  await expect(imaging.getByText('The file exceeds 10MB').first()).toBeVisible()
  await shot(imaging, 'imaging-errors')
  await expect(imaging.getByRole('img', { name: /\.(png|txt)$/ })).toHaveCount(0)
  actual('Both refusal messages displayed; no image thumbnail was added.')
})
