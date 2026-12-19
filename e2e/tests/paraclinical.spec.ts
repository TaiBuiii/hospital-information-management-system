/** Laboratory and imaging: UC36–44, worklist filters, drafts, corrections and locked results. */
import { apiAs, confirmModal, dayFromNow, dialog, expect, fill, png, row, test, textbox, visit } from './support.ts'

async function ordered(baseURL: string, codes: string[]) {
  const seeded = await visit(baseURL, 'IN_PROGRESS')
  const api = await apiAs(baseURL, 'bsnoi')
  const orders = await api.post(`/encounters/${seeded.encounter.id}/orders`, { service_codes: codes })
  return { ...seeded, orders, api }
}

test('laboratory: own orders only, parameters, submit, correct, then locked', async ({ app, baseURL }) => {
  const seeded = await ordered(baseURL!, ['XN002', 'HA001'])
  const lab = await app.login('ktvxn')
  await lab.getByRole('textbox', { name: 'Tìm kiếm' }).fill(seeded.name)
  await expect(lab.locator('tbody tr')).toHaveCount(1) // the X-ray belongs to the other unit
  await expect(lab.locator('tbody tr')).toContainText('Mới chỉ định')
  const date = lab.getByRole('textbox', { name: 'Ngày', exact: true })
  await date.fill(dayFromNow(-1))
  await date.press('Tab')
  await expect(lab.getByText('Chưa có dữ liệu')).toBeVisible()
  await date.fill(dayFromNow(0))
  await date.press('Tab')
  await lab.locator('tbody tr').getByRole('button', { name: 'Nhận' }).click()

  const value = (code: string) => lab.getByTestId(`lab-value-${code}`)
  const line = (code: string) => lab.getByRole('row').filter({ has: value(code) })
  await expect(value('GLU')).toBeVisible()
  await expect(lab.getByRole('button', { name: 'Gửi kết quả' })).toBeDisabled()
  await expect(lab.getByRole('button', { name: 'Lưu nháp' })).toBeDisabled()

  // the same parameter twice is refused
  app.expectError('422 DUPLICATE_TEST_PARAMETER')
  await value('GLU').fill('5.1')
  await expect(line('GLU')).toContainText('Bình thường')
  await lab.getByRole('button', { name: 'Thêm thông số' }).click()
  const extra = lab.locator('tbody tr').last()
  await extra.getByRole('combobox').click()
  await lab.getByRole('option', { name: /glucose/i }).first().click()
  await extra.getByTestId(/^lab-value-/).fill('6')
  await lab.getByRole('button', { name: 'Lưu nháp' }).click()
  await expect(lab.getByText('Mỗi thông số xét nghiệm chỉ được nhập một lần')).toBeVisible()
  await extra.getByRole('button', { name: /^Xóa/ }).click()
  await lab.getByRole('button', { name: 'Lưu nháp' }).click()
  await expect(lab.getByText('Đang thực hiện')).toBeVisible()

  // a draft is invisible to the doctor and can no longer be cancelled
  const doctor = await app.login('bsnoi')
  await doctor.goto(`/encounters/${seeded.encounter.id}`)
  await doctor.getByRole('tab', { name: 'Chỉ định cận lâm sàng' }).click()
  const glucose = () => doctor.getByRole('row').filter({ hasText: /glucose/i })
  await expect(glucose().getByRole('button', { name: 'Hủy' })).toHaveCount(0)
  await expect(glucose().getByRole('button', { name: 'Sửa' })).toHaveCount(0)
  await glucose().getByRole('button', { name: 'Xem kết quả' }).click()
  await expect(doctor.getByRole('dialog').getByText('Chưa có kết quả')).toBeVisible()
  await doctor.keyboard.press('Escape')

  await lab.getByRole('button', { name: 'Gửi kết quả' }).click()
  await confirmModal(lab, 'Gửi kết quả')
  await expect(lab).toHaveURL(/\/worklist$/)
  await lab.getByRole('textbox', { name: 'Tìm kiếm' }).fill(seeded.name)
  await expect(lab.getByText('Chưa có dữ liệu')).toBeVisible() // done orders are hidden by default
  await lab.getByText('Có kết quả', { exact: true }).click()
  await lab.locator('tbody tr').getByRole('button', { name: 'Xem kết quả' }).click()

  // correct the sent result (UC44)
  await expect(lab.getByRole('button', { name: 'Gửi kết quả' })).toHaveCount(0)
  await lab.getByRole('button', { name: 'Sửa kết quả' }).click()
  await expect(value('GLU')).toHaveValue('5.1')
  await value('GLU').fill('11.3')
  await fill(lab, 'Nhận xét', 'Đường huyết tăng')
  await lab.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect(lab.getByRole('button', { name: 'Sửa kết quả' })).toBeVisible()
  await expect(row(lab, /glucose/i)).toContainText('11.3')
  await expect(row(lab, /glucose/i)).toContainText('Cao')

  await glucose().getByRole('button', { name: 'Xem kết quả' }).click()
  await expect(doctor.getByRole('dialog')).toContainText('11.3')
  await expect(doctor.getByRole('dialog')).toContainText('Đường huyết tăng')
  await doctor.keyboard.press('Escape')

  // once the encounter is closed the result is final
  await seeded.api.post(`/orders/${seeded.orders.find((o: { type: string }) => o.type === 'IMAGING').id}/cancel`)
  await seeded.api.post(`/encounters/${seeded.encounter.id}/diagnoses`, { icd10_code: 'J00', type: 'FINAL' , is_primary: true })
  await seeded.api.post(`/encounters/${seeded.encounter.id}/dispositions`, { items: [{ type: 'ADMISSION' }] })
  await lab.reload()
  await expect(row(lab, /glucose/i)).toContainText('11.3')
  await expect(lab.getByRole('button', { name: 'Sửa kết quả' })).toHaveCount(0)
})

test('imaging: file rules, delete an image, PDF, and a sent result keeps at least one file', async ({ app, baseURL }) => {
  const seeded = await ordered(baseURL!, ['HA001'])
  const imaging = await app.login('ktvcdha')
  await row(imaging, seeded.fullName).getByRole('button', { name: 'Nhận' }).click()
  const files = imaging.locator('input[type=file]')
  const submit = imaging.getByRole('button', { name: 'Gửi kết quả' })
  const picture = (name: string) => imaging.getByRole('img', { name })
  const remove = imaging.getByRole('button', { name: 'Xóa' })

  app.expectError('422 UNSUPPORTED_FILE')
  await files.setInputFiles({ name: 'ghi-chu.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') })
  await expect(imaging.getByText('Chỉ chấp nhận tệp JPG, PNG hoặc PDF')).toBeVisible()

  // over the 10 MB limit: refused by the API, and far over it already by the web server, with the same words
  app.expectError('422 FILE_TOO_LARGE', '413 undefined')
  const tooLarge = imaging.getByText('Tệp vượt quá 10MB')
  for (const megabytes of [11, 13]) {
    await files.setInputFiles({ name: 'lon.png', mimeType: 'image/png', buffer: Buffer.alloc(megabytes * 1024 * 1024) })
    await expect(tooLarge.first()).toBeVisible()
    for (const close of await imaging.locator('.mantine-Notification-closeButton').all()) await close.click()
    await expect(tooLarge).toHaveCount(0)
  }

  await fill(imaging, 'Mô tả và kết luận', 'Bóng tim không to.')
  await expect(submit).toBeDisabled() // a conclusion without an image is not a result
  await files.setInputFiles([
    { name: 'thang.png', mimeType: 'image/png', buffer: png() },
    { name: 'nghieng.png', mimeType: 'image/png', buffer: png(120, 160) },
  ])
  await expect(picture('thang.png')).toBeVisible()
  await expect(picture('nghieng.png')).toBeVisible()
  await expect(textbox(imaging, 'Mô tả và kết luận')).toHaveValue('Bóng tim không to.') // kept across the upload
  await expect(submit).toBeEnabled()
  await remove.last().click()
  await expect(picture('nghieng.png')).toHaveCount(0)
  await files.setInputFiles({ name: 'phieu.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') })
  await expect(imaging.getByRole('link', { name: 'phieu.pdf' })).toBeVisible()

  await imaging.getByRole('button', { name: 'Lưu nháp' }).click()
  await imaging.reload()
  await expect(textbox(imaging, 'Mô tả và kết luận')).toHaveValue('Bóng tim không to.')
  await expect(picture('thang.png')).toBeVisible()
  await submit.click()
  await confirmModal(imaging, 'Gửi kết quả')
  await expect(imaging).toHaveURL(/\/worklist$/)

  // the label of the filter, not the badge "Có kết quả" of the page that is still on screen while the list opens
  await imaging.locator('label', { hasText: /^Có kết quả$/ }).click()
  await row(imaging, seeded.fullName).getByRole('button', { name: 'Xem kết quả' }).click()
  await expect(picture('thang.png')).toBeVisible()
  const download = imaging.waitForEvent('download')
  await imaging.getByRole('link', { name: 'phieu.pdf' }).click()
  expect((await download).suggestedFilename()).toBe('phieu.pdf')

  await imaging.getByRole('button', { name: 'Sửa kết quả' }).click()
  await remove.last().click() // the PDF may go, the image is then the last one
  await expect(remove).toHaveCount(1) // the file links only appear once the files are downloaded, so count the buttons
  await expect(imaging.getByRole('link', { name: 'phieu.pdf' })).toHaveCount(0)
  app.expectError('409 LAST_IMAGE')
  await remove.click()
  await expect(imaging.getByText('Không thể xóa ảnh cuối cùng của kết quả đã gửi')).toBeVisible()
  await fill(imaging, 'Mô tả và kết luận', '')
  await expect(imaging.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled()
  await fill(imaging, 'Mô tả và kết luận', 'Bóng tim không to. Đã đối chiếu phim cũ.')
  await imaging.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect(imaging.getByText('Đã đối chiếu phim cũ.')).toBeVisible()
  await expect(picture('thang.png')).toBeVisible()

  const doctor = await app.login('bsnoi')
  await doctor.goto(`/encounters/${seeded.encounter.id}`)
  await doctor.getByRole('tab', { name: 'Chỉ định cận lâm sàng' }).click()
  await doctor.getByRole('button', { name: 'Xem kết quả' }).click()
  const result = dialog(doctor, /X-quang ngực/)
  await expect(result).toContainText('Đã đối chiếu phim cũ.')
  await expect(result.getByRole('img', { name: 'thang.png' })).toBeVisible()
})

test('a cancelled order shows as cancelled to the unit', async ({ app, baseURL }) => {
  const seeded = await ordered(baseURL!, ['XN002'])
  await seeded.api.post(`/orders/${seeded.orders[0].id}/cancel`)
  const lab = await app.login('ktvxn')
  await lab.getByRole('textbox', { name: 'Tìm kiếm' }).fill(seeded.name)
  await expect(lab.getByText('Chưa có dữ liệu')).toBeVisible()
  await lab.getByText('Đã hủy', { exact: true }).click()
  await expect(row(lab, seeded.fullName)).toContainText('Đã hủy')
  await expect(row(lab, seeded.fullName).getByRole('button')).toHaveCount(0)
})

test('two technicians on one order: the later save is refused, not silently applied', async ({ app, baseURL }) => {
  const seeded = await ordered(baseURL!, ['XN002'])
  const url = `/worklist/${seeded.orders[0].id}`
  const first = await app.login('ktvxn')
  const second = await app.login('ktvxn')
  for (const page of [first, second]) {
    await page.goto(url)
    await expect(page.getByTestId('lab-value-GLU')).toBeVisible()
  }

  await first.getByTestId('lab-value-GLU').fill('5.1')
  await first.getByRole('button', { name: 'Lưu nháp' }).click()
  await expect(first.getByText('Đang thực hiện')).toBeVisible()

  app.expectError('409 STALE_VERSION')
  await second.getByTestId('lab-value-GLU').fill('9.9')
  await second.getByRole('button', { name: 'Lưu nháp' }).click()
  await expect(second.getByText('Dữ liệu đã được người khác thay đổi')).toBeVisible()

  // reloading shows the colleague's value, and saving works again; so does a second save from the same form
  await second.reload()
  await expect(second.getByTestId('lab-value-GLU')).toHaveValue('5.1')
  for (const value of ['6.2', '6.4']) {
    await second.getByTestId('lab-value-GLU').fill(value)
    const saved = second.waitForResponse((r) => r.request().method() === 'PUT')
    await second.getByRole('button', { name: 'Lưu nháp' }).click()
    expect((await saved).status()).toBe(200)
  }
})

test('a long worklist is paged instead of being cut off', async ({ app }) => {
  const lab = await app.login('ktvxn')
  const asked: string[] = []
  // the server is replaced by an answer for 450 orders, so that the test does not have to create them
  await lab.route((url) => url.pathname === '/api/orders/worklist', async (route) => {
    const page = Number(new URL(route.request().url()).searchParams.get('page'))
    asked.push(String(page))
    await route.fulfill({ json: { items: [], total: 450, page, size: 200 } })
  })
  await lab.reload()
  await expect(lab.getByText('Tổng: 450')).toBeVisible()
  await expect(lab.getByRole('button', { name: '3', exact: true })).toBeVisible() // 450 orders = 3 pages of 200
  await lab.getByRole('button', { name: '2', exact: true }).click()
  await expect.poll(() => asked.at(-1)).toBe('2')
  await lab.getByRole('textbox', { name: 'Tìm kiếm' }).fill('abc') // a new search starts again at page 1
  await expect.poll(() => asked.at(-1)).toBe('1')
})
