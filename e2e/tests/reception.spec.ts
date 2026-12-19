/** Reception desk: UC01–09, form validation, duplicates, search and encounter edits. */
import {
  choose, dayFromNow, dialog, expect, fill, row, signIn, test, textbox, typeDate, uniqueCccd, uniqueName, visit,
} from './support.ts'

test('login refuses a wrong password and says why', async ({ app }) => {
  app.expectError('401 INVALID_CREDENTIALS')
  const page = await app.page('anonymous')
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Tên đăng nhập' }).fill('letan')
  await page.getByLabel('Mật khẩu').first().fill('sai-mat-khau')
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page.getByText('Sai tên đăng nhập hoặc mật khẩu')).toBeVisible()
  await page.getByRole('textbox', { name: 'Tên đăng nhập' }).fill('')
  await page.getByLabel('Mật khẩu').first().fill('')
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page.getByText('Bắt buộc nhập')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Đăng xuất' })).toHaveCount(0)
})

test('patient form validates, rejects a duplicate CCCD, and search ignores accents', async ({ app }) => {
  const forename = `Thủy${uniqueName()}`
  const cccd = uniqueCccd()
  const page = await app.login('letan')
  const sent: string[] = []
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/patients') && sent.push(r.url()))

  await page.getByRole('button', { name: 'Thêm bệnh nhân' }).click()
  const form = dialog(page, 'Thêm bệnh nhân')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('CCCD gồm đúng 12 chữ số')).toBeVisible()
  await expect(form.getByText('Bắt buộc nhập')).toHaveCount(3) // surname, forename, date of birth
  await fill(form, 'CCCD', '123')
  await fill(form, 'Số điện thoại', '12ab')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('Số điện thoại gồm 8–15 chữ số')).toBeVisible()
  expect(sent, 'nothing is sent while the form is invalid').toEqual([])

  // a date of birth in the future is not accepted by the field
  const dob = textbox(form, 'Ngày sinh')
  await dob.fill(dayFromNow(30))
  await dob.press('Tab')
  await expect(dob).not.toHaveValue(dayFromNow(30))

  await fill(form, 'CCCD', cccd)
  await fill(form, 'Số điện thoại', '0987654321')
  await fill(form, 'Họ và tên đệm', 'Đỗ Thị')
  await fill(form, 'Tên', forename)
  await typeDate(form, 'Ngày sinh', '29/02/2000')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await dialog(page, /Đăng ký khám/).getByRole('button', { name: 'Hủy' }).click()

  // search: no accents, lower case, any order of the common parts
  const search = page.getByTestId('patient-search')
  await search.fill(`do thi ${forename.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}`)
  await expect(row(page, forename)).toContainText('29/02/2000')
  await search.fill(cccd)
  await expect(page.getByRole('row')).toHaveCount(2) // header + the patient
  const pid = (await row(page, forename).getByRole('cell').first().innerText()).trim()
  await search.fill(pid)
  await expect(row(page, forename)).toBeVisible()
  await search.fill('khong-co-benh-nhan-nay')
  await expect(page.getByText('Chưa có dữ liệu')).toBeVisible()

  // the same CCCD again
  app.expectError('409 CCCD_EXISTS')
  await page.getByRole('button', { name: 'Thêm bệnh nhân' }).click()
  await fill(form, 'CCCD', cccd)
  await fill(form, 'Họ và tên đệm', 'Lê Văn')
  await fill(form, 'Tên', 'Trùng')
  await typeDate(form, 'Ngày sinh', '01/01/1980')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('CCCD đã tồn tại trong hệ thống')).toBeVisible()
  await expect(form).toBeVisible()
})

test('registration, duplicate open encounter, expired insurance, and editing the encounter', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'REGISTERED', {
    insurance_number: 'HS4010000000099', insurance_expiry: '2020-01-01',
  })
  const page = await app.login('letan')
  await page.getByRole('link', { name: 'Bệnh nhân' }).click()
  await page.getByTestId('patient-search').fill(seeded.name)
  await row(page, seeded.fullName).getByRole('button', { name: 'Đăng ký khám' }).click()
  const register = dialog(page, /Đăng ký khám/)
  await register.getByRole('button', { name: 'Đăng ký khám' }).click()
  await expect(register.getByText('Bắt buộc nhập')).toHaveCount(2)

  // already waiting in this department
  app.expectError('409 OPEN_ENCOUNTER_EXISTS')
  await choose(page, textbox(register, 'Khoa'), 'Khoa Nội tổng quát')
  await fill(register, 'Lý do khám', 'Khám lại')
  await register.getByRole('button', { name: 'Đăng ký khám' }).click()
  await expect(page.getByText('Bệnh nhân đang có lượt khám chưa hoàn tất tại khoa này')).toBeVisible()

  // another department is fine, but the insurance card has expired
  app.expectError('409 INSURANCE_INVALID')
  await choose(page, textbox(register, 'Khoa'), 'Khoa Tim mạch')
  await register.getByRole('checkbox', { name: 'Dùng BHYT' }).check()
  await register.getByRole('button', { name: 'Đăng ký khám' }).click()
  await expect(page.getByText('Bệnh nhân không có thẻ BHYT còn hạn')).toBeVisible()
  await register.getByRole('checkbox', { name: 'Dùng BHYT' }).uncheck()
  await register.getByRole('checkbox', { name: 'Ưu tiên' }).check()
  await register.getByRole('button', { name: 'Đăng ký khám' }).click()
  await expect(register).toBeHidden()

  // reception queue: status tabs, search, edit (UC08, UC09)
  const mine = (department: string) => row(page, seeded.fullName).filter({ hasText: department })
  await page.getByRole('link', { name: 'Tiếp đón' }).click()
  const search = page.getByRole('textbox', { name: 'Tìm kiếm' })
  await search.fill(seeded.name)
  await expect(row(page, seeded.fullName)).toHaveCount(2)
  await expect(mine('Khoa Tim mạch')).toContainText('Ưu tiên')
  await page.getByRole('tab', { name: 'Chờ khám' }).click()
  await expect(page.getByText('Chưa có dữ liệu')).toBeVisible()
  await page.getByRole('tab', { name: 'Đã đăng ký' }).click()
  await expect(row(page, seeded.fullName)).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Mở hồ sơ' })).toHaveCount(0) // no clinical access
  await mine('Khoa Nội tổng quát').getByRole('button', { name: 'Sửa' }).click()
  const edit = dialog(page, /Sửa lượt khám/)
  await fill(edit, 'Lý do khám', '')
  await edit.getByRole('button', { name: 'Lưu' }).click()
  await expect(edit.getByText('Bắt buộc nhập')).toBeVisible()
  await fill(edit, 'Lý do khám', 'Đổi lý do: đau bụng')
  await fill(edit, 'Phòng', 'P.205')
  await edit.getByRole('button', { name: 'Lưu' }).click()
  await expect(edit).toBeHidden()
  await expect(mine('Khoa Nội tổng quát')).toContainText('Đổi lý do: đau bụng')

  // the patient page shows the encounters and nothing clinical
  await mine('Khoa Nội tổng quát').getByRole('button', { name: 'Xem' }).click()
  await expect(page).toHaveURL(/\/patients\/\d+/)
  await expect(page.getByRole('tab')).toHaveText(['Các lượt khám'])
  await expect(row(page, 'Đổi lý do: đau bụng')).toBeVisible()
  await row(page, 'Đổi lý do: đau bụng').getByRole('button', { name: 'Sửa' }).click()
  await fill(edit, 'Lý do khám', 'Đau bụng vùng thượng vị')
  await edit.getByRole('button', { name: 'Lưu' }).click()
  await expect(row(page, 'Đau bụng vùng thượng vị')).toBeVisible()
})

test('updating a patient, and two desks editing the same record', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'REGISTERED')
  const first = await app.login('letan')
  await first.goto(`/patients/${seeded.patient.id}`)
  const second = await app.page('letan-2')
  await signIn(second, 'letan')
  await second.goto(`/patients/${seeded.patient.id}`)

  await first.getByRole('button', { name: 'Sửa', exact: true }).first().click()
  const a = dialog(first, 'Sửa thông tin bệnh nhân')
  await expect(textbox(a, 'Ngày sinh')).toHaveValue('21/03/1988')
  await second.getByRole('button', { name: 'Sửa', exact: true }).first().click()
  const b = dialog(second, 'Sửa thông tin bệnh nhân')

  await fill(a, 'Địa chỉ', '45 Trần Hưng Đạo, Đà Nẵng')
  await fill(a, 'Số thẻ BHYT', 'DN4790000000777')
  await typeDate(a, 'Hạn thẻ BHYT', '31/12/2029')
  await a.getByRole('button', { name: 'Lưu' }).click()
  await expect(a).toBeHidden()
  await expect(first.getByText('45 Trần Hưng Đạo, Đà Nẵng')).toBeVisible()
  await expect(first.getByText('31/12/2029')).toBeVisible()
  await expect(first.getByText(/^21\/03\/1988 \(\d+\)$/)).toBeVisible()

  app.expectError('409 STALE_VERSION')
  await fill(b, 'Địa chỉ', 'Ghi đè')
  await b.getByRole('button', { name: 'Lưu' }).click()
  await expect(second.getByText('Dữ liệu đã được người khác thay đổi')).toBeVisible()
})

test('a visit can be registered from the reception screen, for a known or a new patient', async ({ app, baseURL }) => {
  const known = await visit(baseURL!, 'REGISTERED') // has a visit today in Khoa Nội already
  const reception = await app.login('letan')
  await reception.getByRole('link', { name: 'Tiếp đón' }).click()

  const register = async (department: RegExp) => {
    const form = dialog(reception, /^Đăng ký khám/)
    await choose(reception, textbox(form, 'Khoa'), department)
    await fill(form, 'Lý do khám', 'Khám định kỳ')
    await form.getByRole('button', { name: 'Đăng ký khám' }).click()
    await expect(form).toBeHidden()
  }

  // known patient: found by name, registered in another department
  await reception.getByRole('button', { name: 'Tiếp đón mới' }).click()
  const picker = dialog(reception, 'Tiếp đón mới')
  await picker.getByRole('textbox', { name: 'Tìm bệnh nhân đã có' }).fill(known.name)
  await expect(picker.getByTestId('pick-patient')).toHaveCount(1)
  await picker.getByRole('button', { name: 'Đăng ký khám' }).click()
  await register(/Tim mạch/)

  // new patient: added and registered in one go
  const forename = uniqueName()
  await reception.getByRole('button', { name: 'Tiếp đón mới' }).click()
  await picker.getByRole('button', { name: 'Thêm bệnh nhân' }).click()
  const form = dialog(reception, 'Thêm bệnh nhân')
  await fill(form, 'CCCD', uniqueCccd())
  await fill(form, 'Họ và tên đệm', 'Lý Văn')
  await fill(form, 'Tên', forename)
  await typeDate(form, 'Ngày sinh', '02/09/1979')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await register(/Nội/)

  // both are on the list without leaving the screen
  await reception.getByRole('textbox', { name: 'Tìm kiếm' }).fill(forename)
  await expect(reception.locator('tbody tr')).toHaveCount(1)
  await expect(reception.locator('tbody tr')).toContainText('Đã đăng ký')
  await reception.getByRole('textbox', { name: 'Tìm kiếm' }).fill(known.name)
  await expect(reception.locator('tbody tr')).toHaveCount(2)
})

test('a long list of visits is paged instead of being cut off', async ({ app }) => {
  const reception = await app.login('letan')
  const asked: string[] = []
  // the server is replaced by an answer for 450 visits, so that the test does not have to create them
  await reception.route((url) => url.pathname === '/api/encounters', async (route) => {
    const page = Number(new URL(route.request().url()).searchParams.get('page'))
    asked.push(String(page))
    await route.fulfill({ json: { items: [], total: 450, page, size: 200 } })
  })
  await reception.getByRole('link', { name: 'Tiếp đón' }).click()
  await expect(reception.getByText('Tổng: 450')).toBeVisible()
  await expect(reception.getByRole('button', { name: '3', exact: true })).toBeVisible() // 450 visits = 3 pages of 200
  await expect(reception.getByRole('button', { name: '4', exact: true })).toHaveCount(0)
  await reception.getByRole('button', { name: '2', exact: true }).click()
  await expect.poll(() => asked.at(-1)).toBe('2')
  await reception.getByRole('textbox', { name: 'Tìm kiếm' }).fill('abc') // a new search starts again at page 1
  await expect.poll(() => asked.at(-1)).toBe('1')
})
