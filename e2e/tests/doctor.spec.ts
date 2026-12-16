/** Doctor: UC14–18 examination and diagnosis, UC24–33 prescriptions and orders, UC65–66 disposition. */
import {
  apiAs, choose, confirmModal, dayFromNow, dialog, expect, fill, row, signIn, test, textbox, typeDate, visit,
} from './support.ts'

test('examination, diagnoses, orders and prescriptions can be changed and searched', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const doctor = await app.login('bsnoi')
  await doctor.goto(`/encounters/${seeded.encounter.id}`)
  const tab = (name: string) => doctor.getByRole('tab', { name }).click()

  // ----- examination, then the same record edited in a second window -----
  await tab('Khám bệnh')
  const save = doctor.getByRole('button', { name: 'Lưu' })
  await expect(save).toBeDisabled()
  const other = await app.page('bsnoi-2')
  await signIn(other, 'bsnoi')
  await other.goto(`/encounters/${seeded.encounter.id}`)
  await other.getByRole('tab', { name: 'Khám bệnh' }).click()
  await expect(textbox(other, 'Triệu chứng / bệnh sử')).toHaveValue('')

  await fill(doctor, 'Triệu chứng / bệnh sử', 'Đau đầu 2 ngày')
  // hold the save in flight and keep typing: what is typed meanwhile must survive the response
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await doctor.route('**/examination', async (route) => {
    if (route.request().method() === 'PUT') await held
    await route.continue()
  })
  await save.click()
  await fill(doctor, 'Khám thực thể', 'Tỉnh, tiếp xúc tốt')
  release()
  await expect(doctor.getByText('Đã lưu')).toBeVisible()
  await expect(textbox(doctor, 'Khám thực thể')).toHaveValue('Tỉnh, tiếp xúc tốt')
  await doctor.unroute('**/examination')
  await save.click()
  await expect(save).toBeDisabled()

  app.expectError('409 STALE_VERSION')
  await fill(other, 'Triệu chứng / bệnh sử', 'Bản ghi đè')
  await other.getByRole('button', { name: 'Lưu' }).click()
  await expect(other.getByText('Dữ liệu đã được người khác thay đổi')).toBeVisible()
  await expect(textbox(other, 'Triệu chứng / bệnh sử')).toHaveValue('Đau đầu 2 ngày') // reloaded
  await doctor.reload()
  await tab('Khám bệnh')
  await expect(textbox(doctor, 'Triệu chứng / bệnh sử')).toHaveValue('Đau đầu 2 ngày')
  await expect(textbox(doctor, 'Khám thực thể')).toHaveValue('Tỉnh, tiếp xúc tốt')

  // ----- prescription needs a diagnosis -----
  await tab('Đơn thuốc')
  await doctor.getByRole('button', { name: 'Kê đơn' }).click()
  const rx = dialog(doctor, 'Đơn thuốc')
  await expect(rx.getByText('Cần thêm chẩn đoán trước khi kê đơn')).toBeVisible()
  await rx.getByRole('button', { name: 'Hủy' }).click()

  // ----- diagnoses -----
  await tab('Chẩn đoán')
  const addDx = async (code: string, primary?: boolean) => {
    await doctor.getByRole('button', { name: 'Thêm chẩn đoán' }).click()
    const form = dialog(doctor, 'Thêm chẩn đoán')
    await choose(doctor, textbox(form, 'Mã ICD-10'), new RegExp(`^${code} `), code)
    if (primary !== undefined) await form.getByRole('checkbox', { name: 'Chẩn đoán chính' }).setChecked(primary)
    await form.getByRole('button', { name: 'Lưu' }).click()
    await expect(form).toBeHidden()
  }
  await addDx('J00') // the first one is primary by default
  await addDx('I10', true) // takes over as primary
  const star = (code: string) => row(doctor, code).locator('svg')
  await expect(star('I10')).toHaveCount(1)
  await expect(star('J00')).toHaveCount(0)
  await row(doctor, 'J00').getByRole('button', { name: 'Sửa' }).click()
  const editDx = dialog(doctor, 'Sửa')
  await fill(editDx, 'Ghi chú', 'Theo dõi thêm')
  await editDx.getByRole('button', { name: 'Lưu' }).click()
  await expect(editDx).toBeHidden()
  await expect(row(doctor, 'J00')).toContainText('Theo dõi thêm')
  const find = doctor.getByPlaceholder('Tìm theo mã hoặc tên bệnh')
  await find.fill('tang huyet ap')
  await expect(doctor.locator('tbody tr')).toHaveCount(1)
  await expect(doctor.locator('tbody tr')).toContainText('I10')
  await find.fill('')
  await expect(doctor.locator('tbody tr')).toHaveCount(2)

  // ----- orders: create, change, cancel -----
  await tab('Chỉ định cận lâm sàng')
  await doctor.getByRole('button', { name: 'Chỉ định', exact: true }).click()
  const order = dialog(doctor, 'Chỉ định cận lâm sàng')
  await expect(order.getByRole('button', { name: 'Chỉ định (0)' })).toBeDisabled()
  await choose(doctor, textbox(order, 'Dịch vụ'), /^XN002 /, 'XN002')
  await choose(doctor, textbox(order, 'Dịch vụ'), /^XN009 /, 'XN009')
  await doctor.keyboard.press('Tab') // close the option list, which hangs over the buttons
  await order.getByRole('button', { name: 'Chỉ định (2)' }).click()
  await expect(order).toBeHidden()
  const orders = doctor.locator('tbody tr')
  await expect(orders).toHaveCount(2)
  await expect(doctor.getByText('Chờ kết quả CLS')).toBeVisible()

  await orders.first().getByRole('button', { name: 'Xem kết quả' }).click()
  await expect(doctor.getByRole('dialog').getByText('Chưa có kết quả')).toBeVisible()
  await doctor.keyboard.press('Escape')

  await orders.first().getByRole('button', { name: 'Sửa' }).click()
  const editOrder = dialog(doctor, 'Sửa chỉ định')
  await choose(doctor, textbox(editOrder, 'Dịch vụ'), /^XN001 /, 'XN001')
  await fill(editOrder, 'Ghi chú lâm sàng', 'Nhịn ăn 8 giờ')
  await editOrder.getByRole('button', { name: 'Lưu' }).click()
  await expect(editOrder).toBeHidden()
  await expect(row(doctor, 'Nhịn ăn 8 giờ')).toContainText('Tổng phân tích tế bào máu')

  for (let left = 2; left > 0; left--) {
    await doctor.getByRole('row').filter({ hasText: 'Mới chỉ định' }).first()
      .getByRole('button', { name: 'Hủy' }).click()
    await confirmModal(doctor, 'Hủy chỉ định này?')
    await expect(doctor.getByRole('row').filter({ hasText: 'Mới chỉ định' })).toHaveCount(left - 1)
  }
  await expect(row(doctor, 'Đã hủy')).toHaveCount(2)
  await expect(doctor.getByText('Có kết quả CLS', { exact: true })).toBeVisible() // nothing left to wait for

  // ----- prescriptions -----
  await tab('Đơn thuốc')
  await doctor.getByRole('button', { name: 'Kê đơn' }).click()
  await expect(textbox(rx, 'Chẩn đoán chỉ định')).toHaveValue(/^I10 /)
  await fill(rx, 'Số ngày', '')
  await rx.getByRole('button', { name: 'Lưu' }).click()
  await expect(rx.getByText('Bắt buộc nhập')).toBeVisible() // no drug chosen
  await expect(rx.getByText('Phải lớn hơn 0')).toBeVisible()
  await choose(doctor, textbox(rx, 'Thuốc'), /Amlodipin/, 'amlo')
  await fill(rx, 'Số ngày', '30')
  await fill(rx, 'Số lượng', '30')
  await rx.getByPlaceholder('Hướng dẫn').fill('Uống buổi sáng')
  await rx.getByRole('button', { name: 'Lưu' }).click()
  await expect(rx).toBeHidden()
  await expect(row(doctor, 'Amlodipin')).toContainText('30 ')

  await doctor.getByRole('button', { name: 'Sửa' }).click()
  await expect(textbox(rx, 'Thuốc')).toHaveValue(/^Amlodipin/)
  await expect(rx.getByPlaceholder('Hướng dẫn')).toHaveValue('Uống buổi sáng')
  await fill(rx, 'Số lượng', '60')
  await rx.getByRole('button', { name: 'Thêm thuốc' }).click()
  await choose(doctor, textbox(rx, 'Thuốc').nth(1), /Paracetamol 500mg/, 'para')
  await rx.getByRole('button', { name: 'Lưu' }).click()
  await expect(rx).toBeHidden()
  await expect(row(doctor, 'Amlodipin')).toContainText('60 ')
  await expect(row(doctor, 'Paracetamol')).toBeVisible()

  const drug = doctor.getByPlaceholder('Tìm theo tên thuốc')
  await drug.fill('khongco')
  await expect(doctor.getByText('Chưa có dữ liệu')).toBeVisible()
  await drug.fill('amlo')
  await expect(row(doctor, 'Amlodipin')).toBeVisible()
  await drug.fill('')
  const on = doctor.getByRole('textbox', { name: 'Ngày kê' })
  await on.fill(dayFromNow(-1))
  await on.press('Tab')
  await expect(doctor.getByText('Chưa có dữ liệu')).toBeVisible()
  await on.fill(dayFromNow(0))
  await on.press('Tab')
  await expect(row(doctor, 'Amlodipin')).toBeVisible()

  // medication history on the patient page (UC29)
  await doctor.getByRole('link', { name: /^BN\d+/ }).click()
  await doctor.getByRole('tab', { name: 'Lịch sử dùng thuốc' }).click()
  await expect(row(doctor, 'Amlodipin')).toBeVisible()
  await doctor.getByPlaceholder('Tìm theo tên thuốc').fill('khongco')
  await expect(doctor.getByText('Chưa có dữ liệu')).toBeVisible()
})

test('disposition rules, then the closed record stays with its doctor', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const api = await apiAs(baseURL!, 'bsnoi')
  const url = `/encounters/${seeded.encounter.id}`
  await api.post(`${url}/diagnoses`, { icd10_code: 'J00', type: 'FINAL', is_primary: true })
  const [order] = await api.post(`${url}/orders`, { service_codes: ['XN002'] })

  const doctor = await app.login('bsnoi')
  await doctor.goto(url)
  await doctor.getByRole('tab', { name: 'Hướng xử trí' }).click()
  const box = (name: string) => doctor.getByRole('checkbox', { name })
  const confirm = doctor.getByRole('button', { name: 'Xác nhận xử trí và kết thúc lượt khám' })
  const submit = async () => {
    await confirm.click()
    await confirmModal(doctor, 'Xác nhận xử trí và kết thúc lượt khám')
  }

  await expect(confirm).toBeDisabled()
  await box('Chuyển khoa').check()
  await expect(confirm).toBeDisabled() // no target department yet
  await box('Tử vong').check()
  await expect(box('Chuyển khoa')).not.toBeChecked()
  await box('Nhập viện').check()
  await expect(box('Tử vong')).not.toBeChecked()

  app.expectError('409 OPEN_ORDERS')
  await submit()
  await expect(doctor.getByText('Còn chỉ định CLS chưa có kết quả hoặc chưa hủy')).toBeVisible()
  await api.post(`/orders/${order.id}/cancel`)

  app.expectError('409 PRESCRIPTION_REQUIRED')
  await box('Nhập viện').uncheck()
  await box('Cho về, kê đơn').check()
  await submit()
  await expect(doctor.getByText('Cần kê đơn trước khi chọn "Cho về, kê đơn"')).toBeVisible()
  await box('Cho về, kê đơn').uncheck()

  await box('Chuyển khoa').check()
  await choose(doctor, textbox(doctor, 'Khoa chuyển đến'), 'Khoa Tim mạch')
  await box('Hẹn tái khám').check()
  await typeDate(doctor, 'Ngày tái khám', dayFromNow(14))
  await fill(doctor, 'Ghi chú', 'Chuyển khám chuyên khoa')
  await submit()
  await expect(doctor.getByText(/Hồ sơ đã hoàn tất và bị khóa/)).toBeVisible()
  await expect(row(doctor, 'Chuyển khoa')).toContainText('Khoa Tim mạch')
  await expect(row(doctor, 'Hẹn tái khám')).toContainText(dayFromNow(14))
  await expect(doctor.getByRole('checkbox')).toHaveCount(0)

  // Q6: the attending doctor may still correct the closed record, but cannot order anything
  await doctor.getByRole('tab', { name: 'Khám bệnh' }).click()
  await fill(doctor, 'Hướng điều trị', 'Bổ sung sau khi đóng hồ sơ')
  await doctor.getByRole('button', { name: 'Lưu' }).click()
  await expect(doctor.getByRole('button', { name: 'Lưu' })).toBeDisabled()
  await doctor.getByRole('tab', { name: 'Chỉ định cận lâm sàng' }).click()
  await expect(doctor.getByRole('button', { name: 'Chỉ định', exact: true })).toHaveCount(0)

  // the queue lists it under "completed"
  await doctor.getByRole('link', { name: 'Hàng chờ khám' }).click()
  await doctor.getByRole('tab', { name: 'Hoàn tất' }).click()
  await doctor.getByRole('textbox', { name: 'Tìm kiếm' }).fill(seeded.name)
  await expect(row(doctor, seeded.fullName)).toContainText('Hoàn tất')

  // another doctor can read it and nothing else
  const cardio = await app.login('bstim')
  await cardio.goto(url)
  await expect(cardio.getByText(/Hồ sơ đã hoàn tất và bị khóa/)).toBeVisible()
  await cardio.getByRole('tab', { name: 'Khám bệnh' }).click()
  await expect(textbox(cardio, 'Hướng điều trị')).toHaveValue('Bổ sung sau khi đóng hồ sơ')
  await expect(textbox(cardio, 'Hướng điều trị')).not.toBeEditable()
  await expect(cardio.getByRole('button', { name: 'Lưu' })).toHaveCount(0)
  await cardio.getByRole('tab', { name: 'Chẩn đoán' }).click()
  await expect(row(cardio, 'J00')).toBeVisible()
  await expect(cardio.getByRole('button', { name: 'Thêm chẩn đoán' })).toHaveCount(0)
  await expect(cardio.getByRole('button', { name: 'Sửa' })).toHaveCount(0)
  await cardio.getByRole('tab', { name: 'Đơn thuốc' }).click()
  await expect(cardio.getByRole('button', { name: 'Kê đơn' })).toHaveCount(0)

  // a nurse cannot touch a closed record either
  const nurse = await app.login('dieuduong')
  await nurse.goto(url)
  await expect(row(nurse, '120/80')).toBeVisible()
  await expect(nurse.getByRole('button', { name: 'Đo sinh hiệu' })).toHaveCount(0)
  await expect(nurse.getByRole('button', { name: 'Sửa' })).toHaveCount(0)
})

test('a patient who is only registered cannot be examined yet', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'WAITING_EXAM')
  const doctor = await app.login('bsnoi')
  await doctor.goto(`/encounters/${seeded.encounter.id}`)
  await expect(doctor.getByText(/Chưa bắt đầu khám/)).toBeVisible()
  await doctor.getByRole('tab', { name: 'Chẩn đoán' }).click()
  await expect(doctor.getByRole('button', { name: 'Thêm chẩn đoán' })).toHaveCount(0)
  await doctor.getByRole('button', { name: 'Bắt đầu khám' }).click()
  await expect(doctor.getByText('Đang khám')).toBeVisible()
  await expect(doctor.getByRole('button', { name: 'Thêm chẩn đoán' })).toBeVisible()
})
