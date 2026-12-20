/** Nurse: UC10–13 vital signs and UC19–23 medical history. */
import {
  choose, dayFromNow, dialog, expect, fill, row, test, textbox, typeDate, visit,
} from './support.ts'

const LABELS = ['Mạch (l/ph)', 'Tâm thu', 'Tâm trương', 'Nhiệt độ (°C)', 'Nhịp thở (l/ph)', 'Chiều cao (cm)', 'Cân nặng (kg)']

test('vital signs: validation, record, edit, filter by date', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'REGISTERED')
  const nurse = await app.login('dieuduong')
  const sent: string[] = []
  nurse.on('request', (r) => r.method() === 'POST' && r.url().includes('/vitals') && sent.push(r.url()))
  await nurse.getByRole('textbox', { name: 'Tìm kiếm' }).fill(seeded.name)
  await row(nurse, seeded.fullName).getByRole('button', { name: 'Đo sinh hiệu' }).click()
  const form = dialog(nurse, 'Đo sinh hiệu')

  // The first click can land while the dialog is still fading in (seen once on WebKit); clicking again is harmless.
  await expect(async () => {
    await form.getByRole('button', { name: 'Lưu' }).click()
    await expect(form.getByText(/^Trong khoảng/)).toHaveCount(7, { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
  for (const [label, value] of LABELS.map((l, i) => [l, ['999', '110', '120', '37', '18', '170', '60'][i]])) {
    await fill(form, label, value)
  }
  await fill(form, 'SpO2 (%)', '120') // optional, but limited to 50–100 when given
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('Trong khoảng 20–250')).toBeVisible()
  await expect(form.getByText('Phải thấp hơn huyết áp tâm thu')).toBeVisible()
  await expect(form.getByText('Trong khoảng 50–100')).toBeVisible()
  expect(sent).toEqual([])
  await fill(form, 'SpO2 (%)', '97')
  await fill(form, 'Mạch (l/ph)', '78')
  await fill(form, 'Tâm trương', '70')
  await expect(textbox(form, 'BMI')).toHaveValue('20.8')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form).toBeHidden()
  await expect(row(nurse, seeded.fullName)).toContainText('Chờ khám')

  await row(nurse, seeded.fullName).getByRole('button', { name: 'Xem' }).click()
  await expect(nurse).toHaveURL(new RegExp(`/patients/${seeded.patient.id}$`))
  await row(nurse, seeded.encounter.code).click()
  await expect(nurse).toHaveURL(new RegExp(`/encounters/${seeded.encounter.id}$`))
  await nurse.getByRole('tab', { name: 'Sinh hiệu' }).click()
  await expect(row(nurse, '110/70')).toContainText('20.8')
  await expect(row(nurse, '110/70')).toContainText('97')
  await row(nurse, '110/70').getByRole('button', { name: 'Sửa' }).click()
  await expect(textbox(form, 'Cân nặng (kg)')).toHaveValue('60')
  await fill(form, 'Cân nặng (kg)', '75.5')
  await fill(form, 'Nhiệt độ (°C)', '37.8')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(row(nurse, '110/70')).toContainText('26.1')
  await expect(row(nurse, '110/70')).toContainText('37.8')

  const filter = nurse.getByRole('textbox', { name: 'Lọc theo ngày đo' })
  await filter.fill(dayFromNow(-1))
  await filter.press('Tab')
  await expect(row(nurse, '110/70')).toHaveCount(0)
  await filter.fill(dayFromNow(0))
  await filter.press('Tab')
  await expect(row(nurse, '110/70')).toBeVisible()

  // Nurses manage vitals and medical history; diagnosis and examination are not on this page.
  await expect(nurse.getByRole('tab')).toHaveText(['Tổng quan', 'Sinh hiệu'])
  await nurse.getByRole('tab', { name: 'Tổng quan' }).click()
  await expect(nurse.getByRole('tab', { name: 'Chẩn đoán' })).toHaveCount(0)
  await expect(nurse.getByRole('tab', { name: 'Khám bệnh' })).toHaveCount(0)
  await nurse.getByRole('link', { name: /^BN\d+/ }).click()
  await nurse.getByRole('tab', { name: 'Tiền sử' }).click()
  await expect(nurse.getByRole('button', { name: 'Thêm tiền sử' })).toBeVisible()
  await expect(nurse.getByText('Sinh hiệu', { exact: true })).toHaveCount(0)
  await expect(nurse.getByText('Đơn thuốc', { exact: true })).toHaveCount(0)
  await expect(nurse.getByText('Hướng xử trí', { exact: true })).toHaveCount(0)
})

test('medical history: add each category, search, filter and update', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'WAITING_EXAM')
  const nurse = await app.login('dieuduong')
  await nurse.goto(`/patients/${seeded.patient.id}`)
  await nurse.getByRole('tab', { name: 'Tiền sử' }).click()

  const form = dialog(nurse, 'Thêm tiền sử')
  const openAdd = () => nurse.getByRole('button', { name: 'Thêm tiền sử' }).click()

  await openAdd()
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('Bắt buộc nhập')).toHaveCount(2) // description and ICD-10
  await fill(form, 'Mô tả', 'Tăng huyết áp 5 năm')
  await choose(nurse, textbox(form, 'ICD-10'), /^I10 /, 'I10')
  await typeDate(form, 'Ngày xảy ra', '15/06/2021')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form).toBeHidden()

  await openAdd()
  await form.getByText('Thói quen', { exact: true }).click()
  await fill(form, 'Mô tả', 'Hút thuốc lá')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form).toBeHidden()

  await openAdd()
  await form.getByText('Dị ứng', { exact: true }).click()
  await fill(form, 'Mô tả', 'Nổi mề đay sau uống thuốc')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('Bắt buộc nhập')).toBeVisible() // an allergy names a substance or a code
  await choose(nurse, textbox(form, 'Hoạt chất gây dị ứng'), /Ibuprofen/, 'ibu')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form).toBeHidden()

  await openAdd()
  await form.getByText('Gia đình', { exact: true }).click()
  await fill(form, 'Mô tả', 'Mẹ bị đái tháo đường')
  await choose(nurse, textbox(form, 'ICD-10'), /^E11 /, 'E11')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form).toBeHidden()

  const entries = nurse.locator('tbody tr')
  await expect(entries).toHaveCount(4)
  await nurse.getByText('Dị ứng', { exact: true }).first().click() // category filter
  await expect(entries).toHaveCount(1)
  await expect(entries).toContainText('Ibuprofen')
  await nurse.getByText('Tất cả', { exact: true }).click()

  const search = nurse.getByPlaceholder('Tìm theo mô tả')
  await search.fill('huyet ap')
  await expect(entries).toHaveCount(1)
  await expect(entries).toContainText('Tăng huyết áp 5 năm')
  await search.fill('')
  const on = nurse.getByRole('textbox', { name: 'Ngày xảy ra' })
  await on.fill('15/06/2021')
  await on.press('Tab')
  await expect(entries).toHaveCount(1)
  await on.fill('')
  await on.press('Tab')
  await expect(entries).toHaveCount(4)

  await row(nurse, 'Hút thuốc lá').getByRole('button', { name: 'Sửa' }).click()
  const edit = dialog(nurse, 'Sửa')
  await expect(textbox(edit, 'Mô tả')).toHaveValue('Hút thuốc lá')
  await fill(edit, 'Mô tả', 'Đã bỏ thuốc lá')
  await choose(nurse, textbox(edit, 'Trạng thái'), 'Đã khỏi')
  await edit.getByRole('button', { name: 'Lưu' }).click()
  await expect(edit).toBeHidden()
  await expect(row(nurse, 'Đã bỏ thuốc lá')).toContainText('Đã khỏi')

  // editing an entry keeps its codes
  await row(nurse, 'Mẹ bị đái tháo đường').getByRole('button', { name: 'Sửa' }).click()
  await expect(textbox(edit, 'ICD-10')).toHaveValue(/^E11 – /)
  await edit.getByRole('button', { name: 'Lưu' }).click()
  await expect(edit).toBeHidden()
  await expect(row(nurse, 'Mẹ bị đái tháo đường')).toContainText('E11')
})
